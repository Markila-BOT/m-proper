// web/src/lib/api/payment-occurrences.ts
/**
 * The occurrence contract: validation of a PATCH, the owner-scoped queries, and
 * the wire shape.
 *
 * An occurrence's expected amount is its own, so a later period may cost more
 * than an earlier one. The ledger link is an id, not a foreign key: the ledger
 * is not in Postgres.
 */
import { and, asc, eq, inArray } from 'drizzle-orm'

import {
  isCalendarDate,
  isNonNegativeAmount,
  localToday,
  INVALID_TODAY_MESSAGE,
} from './payment-reminders.ts'
import { OCCURRENCE_STATUS } from '../domain.ts'
import type { OccurrenceStatus, PaymentOccurrence } from '../domain.ts'
import { paymentOccurrences as paymentOccurrencesTable } from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'

export const INVALID_EXPECTED_AMOUNT_MESSAGE =
  'Invalid expected amount. It must be zero or greater with at most two decimal places'
export const INVALID_STATUS_MESSAGE =
  'Invalid status. Must be one of: "pending", "paid", "skipped"'
export const INVALID_PAID_DATE_MESSAGE =
  'Invalid paid date. It must be a real calendar date in YYYY-MM-DD format'
export const INVALID_PAID_AMOUNT_MESSAGE =
  'Invalid paid amount. It must be zero or greater with at most two decimal places'
export const INVALID_LEDGER_LINK_MESSAGE =
  'Invalid linked transaction ID. It must be a string or null'
export const EMPTY_OCCURRENCE_UPDATE_MESSAGE =
  'Invalid update. Provide at least one occurrence field'

/** The columns a PATCH may move; `today` steers the paid-date default only. */
export interface PaymentOccurrenceChanges {
  expectedAmount?: number
  status?: OccurrenceStatus
  paidDate?: string | null
  paidAmount?: number | null
  linkedTransactionId?: string | null
}

export type OccurrenceUpdateValidation =
  | { ok: true; value: PaymentOccurrenceChanges & { today: string } }
  | { ok: false; status: 400; message: string }

const VALID_STATUSES: ReadonlySet<string> = new Set(
  Object.values(OCCURRENCE_STATUS),
)

function invalid(message: string): { ok: false; status: 400; message: string } {
  return { ok: false, status: 400, message }
}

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

/** The body's `today` when present, the argument otherwise; null when invalid. */
function resolveToday(value: unknown, fallback: string): string | null {
  if (value === undefined || value === null) {
    return fallback
  }

  const text = requiredText(value)

  return text !== null && isCalendarDate(text) ? text : null
}

/**
 * Validates a PATCH body. Every field is optional, but at least one occurrence
 * field must be present; `today` rides along without counting as a change.
 */
export function validateUpdateOccurrence(
  body: unknown,
  today: string = localToday(),
): OccurrenceUpdateValidation {
  if (!isRecord(body)) {
    return invalid(EMPTY_OCCURRENCE_UPDATE_MESSAGE)
  }

  const changes: PaymentOccurrenceChanges = {}

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !VALID_STATUSES.has(body.status)) {
      return invalid(INVALID_STATUS_MESSAGE)
    }

    changes.status = body.status as OccurrenceStatus
  }

  if (body.expectedAmount !== undefined) {
    if (!isNonNegativeAmount(body.expectedAmount)) {
      return invalid(INVALID_EXPECTED_AMOUNT_MESSAGE)
    }

    changes.expectedAmount = body.expectedAmount
  }

  if (body.paidDate !== undefined) {
    if (body.paidDate === null) {
      changes.paidDate = null
    } else {
      const paidDate = requiredText(body.paidDate)

      if (paidDate === null || !isCalendarDate(paidDate)) {
        return invalid(INVALID_PAID_DATE_MESSAGE)
      }

      changes.paidDate = paidDate
    }
  }

  if (body.paidAmount !== undefined) {
    if (body.paidAmount === null) {
      changes.paidAmount = null
    } else {
      if (!isNonNegativeAmount(body.paidAmount)) {
        return invalid(INVALID_PAID_AMOUNT_MESSAGE)
      }

      changes.paidAmount = body.paidAmount
    }
  }

  if (body.linkedTransactionId !== undefined) {
    const value = body.linkedTransactionId

    if (value === null) {
      changes.linkedTransactionId = null
    } else if (typeof value !== 'string') {
      return invalid(INVALID_LEDGER_LINK_MESSAGE)
    } else {
      // A blank link is the same reading as no link.
      changes.linkedTransactionId = requiredText(value)
    }
  }

  if (Object.keys(changes).length === 0) {
    return invalid(EMPTY_OCCURRENCE_UPDATE_MESSAGE)
  }

  const resolvedToday = resolveToday(body.today, today)

  if (resolvedToday === null) {
    return invalid(INVALID_TODAY_MESSAGE)
  }

  return { ok: true, value: { ...changes, today: resolvedToday } }
}

/** The occurrence columns every response and every query shares. */
export const OCCURRENCE_COLUMNS = {
  id: paymentOccurrencesTable.id,
  reminderId: paymentOccurrencesTable.reminderId,
  dueDate: paymentOccurrencesTable.dueDate,
  expectedAmount: paymentOccurrencesTable.expectedAmount,
  status: paymentOccurrencesTable.status,
  paidDate: paymentOccurrencesTable.paidDate,
  paidAmount: paymentOccurrencesTable.paidAmount,
  linkedTransactionId: paymentOccurrencesTable.linkedTransactionId,
  createdAt: paymentOccurrencesTable.createdAt,
  updatedAt: paymentOccurrencesTable.updatedAt,
} as const

export interface PaymentOccurrenceRow {
  id: string
  reminderId: string
  dueDate: string
  expectedAmount: string
  status: string
  paidDate: string | null
  paidAmount: string | null
  linkedTransactionId: string | null
  createdAt: Date
  updatedAt: Date
}

/** The wire occurrence: amounts as JSON numbers, the owner absent. */
export function toPaymentOccurrence(
  row: PaymentOccurrenceRow,
): PaymentOccurrence {
  return {
    id: row.id,
    reminderId: row.reminderId,
    dueDate: row.dueDate,
    expectedAmount: Number(Number(row.expectedAmount).toFixed(2)),
    status: row.status as OccurrenceStatus,
    paidDate: row.paidDate,
    paidAmount:
      row.paidAmount === null
        ? null
        : Number(Number(row.paidAmount).toFixed(2)),
    linkedTransactionId: row.linkedTransactionId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** The history of one reminder, oldest due date first. */
export function listOwnedOccurrencesQuery(
  db: AppDatabase,
  reminderId: string,
  ownerId: string,
) {
  return db
    .select(OCCURRENCE_COLUMNS)
    .from(paymentOccurrencesTable)
    .where(
      and(
        eq(paymentOccurrencesTable.reminderId, reminderId),
        eq(paymentOccurrencesTable.ownerId, ownerId),
      ),
    )
    .orderBy(
      asc(paymentOccurrencesTable.dueDate),
      asc(paymentOccurrencesTable.id),
    )
}

export function findOwnedOccurrenceQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .select(OCCURRENCE_COLUMNS)
    .from(paymentOccurrencesTable)
    .where(
      and(
        eq(paymentOccurrencesTable.id, id),
        eq(paymentOccurrencesTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

/**
 * Deletes the owner's occurrences by id. Regeneration replaces only unpaid
 * rows due today or later, so paid history never reaches this statement, and
 * the owner predicate keeps a supplied id from another landlord's row inert.
 */
export function deleteOccurrencesQuery(
  db: AppDatabase,
  ids: readonly string[],
  ownerId: string,
) {
  return db
    .delete(paymentOccurrencesTable)
    .where(
      and(
        inArray(paymentOccurrencesTable.id, [...ids]),
        eq(paymentOccurrencesTable.ownerId, ownerId),
      ),
    )
    .returning({ id: paymentOccurrencesTable.id })
}

export function updateOwnedOccurrenceQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
  changes: PaymentOccurrenceChanges,
) {
  const set: Partial<typeof paymentOccurrencesTable.$inferInsert> = {}

  if (changes.expectedAmount !== undefined) {
    set.expectedAmount = changes.expectedAmount.toFixed(2)
  }

  if (changes.status !== undefined) {
    set.status = changes.status
  }

  if (changes.paidDate !== undefined) {
    set.paidDate = changes.paidDate
  }

  if (changes.paidAmount !== undefined) {
    set.paidAmount =
      changes.paidAmount === null ? null : changes.paidAmount.toFixed(2)
  }

  if (changes.linkedTransactionId !== undefined) {
    set.linkedTransactionId = changes.linkedTransactionId
  }

  set.updatedAt = new Date()

  return db
    .update(paymentOccurrencesTable)
    .set(set)
    .where(
      and(
        eq(paymentOccurrencesTable.id, id),
        eq(paymentOccurrencesTable.ownerId, ownerId),
      ),
    )
    .returning(OCCURRENCE_COLUMNS)
}
