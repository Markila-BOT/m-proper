// web/src/lib/api/payment-reminders.ts
/**
 * The payment reminder contract: validation, occurrence generation, the
 * owner-scoped queries, and the wire shape.
 *
 * The owner always comes from the verified identity, never the body. Every
 * statement carries the owner predicate, because the connection is the database
 * owner and RLS is not what scopes these rows (ADR-0008).
 *
 * Dates are local calendar strings (the Local-Date Rule): generation and
 * regeneration do their arithmetic on `YYYY-MM-DD` parts, never on a `Date`'s
 * instant, so a timezone cannot move a due date.
 */
import { and, asc, eq, sql } from 'drizzle-orm'

import { parsePropertyId } from './properties.ts'
import { OCCURRENCE_STATUS, REMINDER_FREQUENCY } from '../domain.ts'
import type { PaymentReminder, ReminderFrequency } from '../domain.ts'
import {
  paymentLabels as paymentLabelsTable,
  paymentOccurrences as paymentOccurrencesTable,
  paymentReminders as paymentRemindersTable,
  properties as propertiesTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'

export const INVALID_BODY_MESSAGE = 'Invalid request body'
export const PROPERTY_ID_REQUIRED_MESSAGE = 'Property ID is required'
export const LABEL_ID_REQUIRED_MESSAGE = 'Payment label ID is required'
export const INVALID_FREQUENCY_MESSAGE =
  'Invalid frequency. Must be one of: "monthly", "quarterly", "annual", "one_off"'
export const INVALID_START_DATE_MESSAGE =
  'Invalid start date. It must be a real calendar date in YYYY-MM-DD format'
export const INVALID_END_DATE_MESSAGE =
  'Invalid end date. It must be a real calendar date in YYYY-MM-DD format'
export const END_DATE_BEFORE_START_MESSAGE =
  'Invalid end date. It must be on or after the start date'
export const INVALID_DUE_DAY_MESSAGE =
  'Invalid due day. It must be a whole number from 1 to 31'
export const INVALID_DEFAULT_AMOUNT_MESSAGE =
  'Invalid default amount. It must be zero or greater with at most two decimal places'
export const INVALID_NOTES_MESSAGE =
  'Invalid notes. It must be a string or null'
export const INVALID_TODAY_MESSAGE =
  'Invalid today. It must be a real calendar date in YYYY-MM-DD format'
export const EMPTY_REMINDER_UPDATE_MESSAGE =
  'Invalid update. Provide at least one of frequency, startDate, endDate, dueDay, defaultAmount, or notes'

/** A validated create, with the owner already derived from the identity. */
export interface NewPaymentReminder {
  ownerId: string
  propertyId: string
  labelId: string
  frequency: ReminderFrequency
  startDate: string
  endDate: string | null
  dueDay: number
  defaultAmount: number
  notes: string | null
  /** The request's local date: the server's date when the body omits it. */
  today: string
}

/** The columns a PATCH may move; `today` steers regeneration only. */
export interface PaymentReminderChanges {
  frequency?: ReminderFrequency
  startDate?: string
  endDate?: string | null
  dueDay?: number
  defaultAmount?: number
  notes?: string | null
}

export type ReminderCreateValidation =
  | { ok: true; value: NewPaymentReminder }
  | { ok: false; status: 400 | 404; message: string }

export type ReminderUpdateValidation =
  | { ok: true; value: PaymentReminderChanges & { today: string } }
  | { ok: false; status: 400 | 404; message: string }

interface Owner {
  userId: string
}

const VALID_FREQUENCIES: ReadonlySet<string> = new Set(
  Object.values(REMINDER_FREQUENCY),
)

const STEP_MONTHS: Record<ReminderFrequency, number> = {
  [REMINDER_FREQUENCY.MONTHLY]: 1,
  [REMINDER_FREQUENCY.QUARTERLY]: 3,
  [REMINDER_FREQUENCY.ANNUAL]: 12,
  [REMINDER_FREQUENCY.ONE_OFF]: 0,
}

/** The occurrence horizon design decision 1 records. */
export const HORIZON_YEARS = 10

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

function isRecord(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
}

function requiredText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()

  return trimmed === '' ? null : trimmed
}

/**
 * A real calendar day, not just matching digits: `2026-02-30` and a non-leap
 * `2025-02-29` roll over and are refused.
 */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }

  const match = DATE_PATTERN.exec(value)

  if (match === null) {
    return false
  }

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(0)

  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/**
 * A non-negative peso amount whose decimal scale fits `numeric(12,2)`. The check
 * is on the decimal text, not `amount * 100`, so `1.005` is refused rather than
 * rounded.
 */
export function isNonNegativeAmount(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return false
  }

  const text = String(value)

  if (text.includes('e') || text.includes('E')) {
    return false
  }

  const dot = text.indexOf('.')

  return dot === -1 || text.length - dot - 1 <= 2
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** The browser's or server's local calendar date, never a UTC shift. */
export function localToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function formatDate(year: number, month: number, day: number): string {
  return `${year}-${pad(month)}-${pad(day)}`
}

function addYears(value: string, years: number): string {
  const [year, month, day] = value.split('-').map(Number)
  const targetYear = year + years

  return formatDate(
    targetYear,
    month,
    Math.min(day, daysInMonth(targetYear, month)),
  )
}

/** The recurrence a generation run reads. */
export interface RecurrenceRule {
  frequency: ReminderFrequency
  startDate: string
  endDate: string | null
  dueDay: number
  today: string
}

/**
 * The last date generation may produce: the end date when one exists, else the
 * occurrence horizon of `today + 10 years`.
 */
export function horizonEnd(rule: {
  today: string
  endDate: string | null
}): string {
  return rule.endDate ?? addYears(rule.today, HORIZON_YEARS)
}

/**
 * The due dates one reminder generates (design decision 1).
 *
 * The first occurrence is the first date on or after the start date whose day
 * matches the due day, clamped to the month's last day. Monthly advances one
 * month, quarterly three from the start month, annual twelve in the start
 * month, and a one-off has its single occurrence at the start date. Generation
 * stops at the end date, or at the horizon for an open-ended reminder.
 */
export function nextOccurrenceDates(rule: RecurrenceRule): string[] {
  const limit = horizonEnd(rule)

  if (rule.frequency === REMINDER_FREQUENCY.ONE_OFF) {
    return rule.startDate <= limit ? [rule.startDate] : []
  }

  const step = STEP_MONTHS[rule.frequency]
  const [startYear, startMonth] = rule.startDate.split('-').map(Number)
  const dates: string[] = []

  for (let period = 0; ; period += 1) {
    const monthIndex = startMonth - 1 + period * step
    const year = startYear + Math.floor(monthIndex / 12)
    const month = (monthIndex % 12) + 1
    const day = Math.min(rule.dueDay, daysInMonth(year, month))
    const candidate = formatDate(year, month, day)

    if (candidate > limit) {
      break
    }

    // A due day earlier than the start day skips the start month.
    if (candidate >= rule.startDate) {
      dates.push(candidate)
    }
  }

  return dates
}

/** The minimum an occurrence must expose to be regenerated. */
export interface ExistingOccurrence {
  id: string
  dueDate: string
  status: string
}

export interface RegenerationPlan {
  /** Unpaid occurrences due today or later; the new rule replaces them. */
  deleteIds: string[]
  /** The new rule's dates from today on that no preserved row holds. */
  insertDates: string[]
}

/**
 * Editing a reminder preserves paid history (design decision 2): paid and
 * skipped rows and past unpaid (overdue) rows stay, unpaid rows due today or
 * later are replaced, and no due date is inserted twice.
 */
export function planRegeneration(
  existing: readonly ExistingOccurrence[],
  generated: readonly string[],
  today: string,
): RegenerationPlan {
  const preserved = new Set<string>()
  const deleteIds: string[] = []

  for (const occurrence of existing) {
    const history = occurrence.status !== OCCURRENCE_STATUS.PENDING

    if (history || occurrence.dueDate < today) {
      preserved.add(occurrence.dueDate)
    } else {
      deleteIds.push(occurrence.id)
    }
  }

  const insertDates: string[] = []
  const seen = new Set<string>()

  for (const dueDate of [...generated].sort()) {
    if (dueDate < today || preserved.has(dueDate) || seen.has(dueDate)) {
      continue
    }

    seen.add(dueDate)
    insertDates.push(dueDate)
  }

  return { deleteIds, insertDates }
}

function invalid(
  message: string,
  status: 400 | 404 = 400,
): { ok: false; status: 400 | 404; message: string } {
  return { ok: false, status, message }
}

/** The body's `today` when present, the argument otherwise; null when invalid. */
function resolveToday(value: unknown, fallback: string): string | null {
  if (value === undefined || value === null) {
    return fallback
  }

  const text = requiredText(value)

  return text !== null && isCalendarDate(text) ? text : null
}

function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null
  }

  if (typeof value !== 'string') {
    return undefined
  }

  return requiredText(value)
}

function optionalEndDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') {
    return null
  }

  if (typeof value !== 'string') {
    return undefined
  }

  const trimmed = value.trim()

  return isCalendarDate(trimmed) ? trimmed : undefined
}

function validFrequency(value: unknown): value is ReminderFrequency {
  return typeof value === 'string' && VALID_FREQUENCIES.has(value)
}

function validDueDay(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 31
  )
}

/**
 * Validates a create body. Any owner the client sends is never read: only
 * `owner.userId` reaches the row. `today` defaults to the argument, so the route
 * can supply the server's local date.
 */
export function validateCreatePaymentReminder(
  body: unknown,
  owner: Owner,
  today: string = localToday(),
): ReminderCreateValidation {
  if (!isRecord(body)) {
    return invalid(INVALID_BODY_MESSAGE)
  }

  if (typeof body.propertyId !== 'string' || body.propertyId.trim() === '') {
    return invalid(PROPERTY_ID_REQUIRED_MESSAGE)
  }

  const propertyId = parsePropertyId(body.propertyId)

  if (propertyId === null) {
    return invalid(`Property ${body.propertyId.trim()} not found`, 404)
  }

  if (typeof body.labelId !== 'string' || body.labelId.trim() === '') {
    return invalid(LABEL_ID_REQUIRED_MESSAGE)
  }

  const labelId = parsePropertyId(body.labelId)

  if (labelId === null) {
    return invalid(`Payment label ${body.labelId.trim()} not found`, 404)
  }

  if (!validFrequency(body.frequency)) {
    return invalid(INVALID_FREQUENCY_MESSAGE)
  }

  const frequency = body.frequency

  if (typeof body.startDate !== 'string' || !isCalendarDate(body.startDate)) {
    return invalid(INVALID_START_DATE_MESSAGE)
  }

  const startDate = body.startDate

  const endDate = optionalEndDate(body.endDate)

  if (endDate === undefined) {
    return invalid(INVALID_END_DATE_MESSAGE)
  }

  if (endDate !== null && endDate < startDate) {
    return invalid(END_DATE_BEFORE_START_MESSAGE)
  }

  if (!validDueDay(body.dueDay)) {
    return invalid(INVALID_DUE_DAY_MESSAGE)
  }

  if (!isNonNegativeAmount(body.defaultAmount)) {
    return invalid(INVALID_DEFAULT_AMOUNT_MESSAGE)
  }

  const notes = optionalText(body.notes)

  if (notes === undefined) {
    return invalid(INVALID_NOTES_MESSAGE)
  }

  const resolvedToday = resolveToday(body.today, today)

  if (resolvedToday === null) {
    return invalid(INVALID_TODAY_MESSAGE)
  }

  return {
    ok: true,
    value: {
      ownerId: owner.userId,
      propertyId,
      labelId,
      frequency,
      startDate,
      endDate,
      dueDay: body.dueDay,
      defaultAmount: body.defaultAmount,
      notes,
      today: resolvedToday,
    },
  }
}

/**
 * Validates a PATCH body. Only the recurrence fields move; the property and the
 * label never do, so any other key is ignored rather than applied.
 */
export function validateUpdatePaymentReminder(
  body: unknown,
  today: string = localToday(),
): ReminderUpdateValidation {
  if (!isRecord(body)) {
    return invalid(INVALID_BODY_MESSAGE)
  }

  const changes: PaymentReminderChanges = {}

  if (body.frequency !== undefined) {
    if (!validFrequency(body.frequency)) {
      return invalid(INVALID_FREQUENCY_MESSAGE)
    }

    changes.frequency = body.frequency
  }

  if (body.startDate !== undefined) {
    if (typeof body.startDate !== 'string' || !isCalendarDate(body.startDate)) {
      return invalid(INVALID_START_DATE_MESSAGE)
    }

    changes.startDate = body.startDate
  }

  if (body.endDate !== undefined) {
    const endDate = optionalEndDate(body.endDate)

    if (endDate === undefined) {
      return invalid(INVALID_END_DATE_MESSAGE)
    }

    changes.endDate = endDate
  }

  if (
    changes.startDate !== undefined &&
    changes.endDate !== undefined &&
    changes.endDate !== null &&
    changes.endDate < changes.startDate
  ) {
    return invalid(END_DATE_BEFORE_START_MESSAGE)
  }

  if (body.dueDay !== undefined) {
    if (!validDueDay(body.dueDay)) {
      return invalid(INVALID_DUE_DAY_MESSAGE)
    }

    changes.dueDay = body.dueDay
  }

  if (body.defaultAmount !== undefined) {
    if (!isNonNegativeAmount(body.defaultAmount)) {
      return invalid(INVALID_DEFAULT_AMOUNT_MESSAGE)
    }

    changes.defaultAmount = body.defaultAmount
  }

  if (body.notes !== undefined) {
    const notes = optionalText(body.notes)

    if (notes === undefined) {
      return invalid(INVALID_NOTES_MESSAGE)
    }

    changes.notes = notes
  }

  if (Object.keys(changes).length === 0) {
    return invalid(EMPTY_REMINDER_UPDATE_MESSAGE)
  }

  const resolvedToday = resolveToday(body.today, today)

  if (resolvedToday === null) {
    return invalid(INVALID_TODAY_MESSAGE)
  }

  return { ok: true, value: { ...changes, today: resolvedToday } }
}

/** The reminder columns every response and every query shares; owner is absent. */
export const PAYMENT_REMINDER_COLUMNS = {
  id: paymentRemindersTable.id,
  propertyId: paymentRemindersTable.propertyId,
  labelId: paymentRemindersTable.labelId,
  frequency: paymentRemindersTable.frequency,
  startDate: paymentRemindersTable.startDate,
  endDate: paymentRemindersTable.endDate,
  dueDay: paymentRemindersTable.dueDay,
  defaultAmount: paymentRemindersTable.defaultAmount,
  notes: paymentRemindersTable.notes,
  createdAt: paymentRemindersTable.createdAt,
  updatedAt: paymentRemindersTable.updatedAt,
} as const

export interface PaymentReminderBaseRow {
  id: string
  propertyId: string
  labelId: string
  frequency: string
  startDate: string
  endDate: string | null
  dueDay: number
  defaultAmount: string
  notes: string | null
  createdAt: Date
  updatedAt: Date
}

/** A summary row: the reminder, its names, and its next pending due date. */
export interface PaymentReminderRow extends PaymentReminderBaseRow {
  propertyName: string
  labelName: string
  nextDueDate: string | null
}

/** The next pending due date, computed per reminder in the database. */
const NEXT_DUE_DATE = sql<string | null>`(
  select min(${paymentOccurrencesTable.dueDate})
  from ${paymentOccurrencesTable}
  where ${paymentOccurrencesTable.reminderId} = ${paymentRemindersTable.id}
    and ${paymentOccurrencesTable.status} = 'pending'
)`

const REMINDER_SUMMARY_COLUMNS = {
  ...PAYMENT_REMINDER_COLUMNS,
  propertyName: propertiesTable.name,
  labelName: paymentLabelsTable.name,
  nextDueDate: NEXT_DUE_DATE,
} as const

/** The joined names keep a reminder from naming a foreign property or label. */
function ownedPropertyJoin() {
  return and(
    eq(propertiesTable.id, paymentRemindersTable.propertyId),
    eq(propertiesTable.ownerId, paymentRemindersTable.ownerId),
  )
}

function ownedLabelJoin() {
  return and(
    eq(paymentLabelsTable.id, paymentRemindersTable.labelId),
    eq(paymentLabelsTable.ownerId, paymentRemindersTable.ownerId),
  )
}

/**
 * The wire reminder: names, the rule, the next pending due, and the horizon the
 * generation currently reaches. The owner must never serialise.
 */
export function toPaymentReminder(
  row: PaymentReminderRow,
  today: string,
): PaymentReminder {
  return {
    id: row.id,
    propertyId: row.propertyId,
    propertyName: row.propertyName,
    labelId: row.labelId,
    labelName: row.labelName,
    frequency: row.frequency as ReminderFrequency,
    startDate: row.startDate,
    endDate: row.endDate,
    dueDay: row.dueDay,
    defaultAmount: Number(Number(row.defaultAmount).toFixed(2)),
    notes: row.notes,
    nextDueDate: row.nextDueDate,
    horizonEnd: horizonEnd({ today, endDate: row.endDate }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function listOwnedPaymentRemindersQuery(
  db: AppDatabase,
  ownerId: string,
) {
  return db
    .select(REMINDER_SUMMARY_COLUMNS)
    .from(paymentRemindersTable)
    .innerJoin(propertiesTable, ownedPropertyJoin())
    .innerJoin(paymentLabelsTable, ownedLabelJoin())
    .where(eq(paymentRemindersTable.ownerId, ownerId))
    .orderBy(
      asc(propertiesTable.name),
      asc(paymentRemindersTable.startDate),
      asc(paymentRemindersTable.id),
    )
}

export function findOwnedPaymentReminderQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .select(REMINDER_SUMMARY_COLUMNS)
    .from(paymentRemindersTable)
    .innerJoin(propertiesTable, ownedPropertyJoin())
    .innerJoin(paymentLabelsTable, ownedLabelJoin())
    .where(
      and(
        eq(paymentRemindersTable.id, id),
        eq(paymentRemindersTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

export function insertOwnedPaymentReminderQuery(
  db: AppDatabase,
  reminder: NewPaymentReminder,
) {
  return db
    .insert(paymentRemindersTable)
    .values({
      ownerId: reminder.ownerId,
      propertyId: reminder.propertyId,
      labelId: reminder.labelId,
      frequency: reminder.frequency,
      startDate: reminder.startDate,
      endDate: reminder.endDate,
      dueDay: reminder.dueDay,
      defaultAmount: reminder.defaultAmount.toFixed(2),
      notes: reminder.notes,
    })
    .returning(PAYMENT_REMINDER_COLUMNS)
}

export function updateOwnedPaymentReminderQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
  changes: PaymentReminderChanges,
) {
  const set: Partial<typeof paymentRemindersTable.$inferInsert> = {}

  if (changes.frequency !== undefined) {
    set.frequency = changes.frequency
  }

  if (changes.startDate !== undefined) {
    set.startDate = changes.startDate
  }

  if (changes.endDate !== undefined) {
    set.endDate = changes.endDate
  }

  if (changes.dueDay !== undefined) {
    set.dueDay = changes.dueDay
  }

  if (changes.defaultAmount !== undefined) {
    set.defaultAmount = changes.defaultAmount.toFixed(2)
  }

  if (changes.notes !== undefined) {
    set.notes = changes.notes
  }

  set.updatedAt = new Date()

  return db
    .update(paymentRemindersTable)
    .set(set)
    .where(
      and(
        eq(paymentRemindersTable.id, id),
        eq(paymentRemindersTable.ownerId, ownerId),
      ),
    )
    .returning(PAYMENT_REMINDER_COLUMNS)
}

/** Deleting a reminder cascades its occurrences in the database. */
export function deleteOwnedPaymentReminderQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .delete(paymentRemindersTable)
    .where(
      and(
        eq(paymentRemindersTable.id, id),
        eq(paymentRemindersTable.ownerId, ownerId),
      ),
    )
    .returning({ id: paymentRemindersTable.id })
}

/** One occurrence to materialize. */
export interface NewOccurrence {
  ownerId: string
  reminderId: string
  dueDate: string
  expectedAmount: number
}

/**
 * Inserts the generated due dates. `unique (reminder_id, due_date)` makes a
 * repeat a no-op, so a partial earlier generation does not fail the read that
 * extends the horizon.
 */
export function insertOccurrencesQuery(
  db: AppDatabase,
  occurrences: readonly NewOccurrence[],
) {
  return db
    .insert(paymentOccurrencesTable)
    .values(
      occurrences.map((occurrence) => ({
        ownerId: occurrence.ownerId,
        reminderId: occurrence.reminderId,
        dueDate: occurrence.dueDate,
        expectedAmount: occurrence.expectedAmount.toFixed(2),
        status: OCCURRENCE_STATUS.PENDING,
      })),
    )
    .onConflictDoNothing({
      target: [
        paymentOccurrencesTable.reminderId,
        paymentOccurrencesTable.dueDate,
      ],
    })
    .returning({
      id: paymentOccurrencesTable.id,
      dueDate: paymentOccurrencesTable.dueDate,
    })
}
