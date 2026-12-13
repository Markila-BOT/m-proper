// web/src/lib/api/payment-labels.ts
/**
 * The payment label contract: validation, the owner-scoped queries, the wire
 * shape, and the 409 message that names the reminders holding a label.
 *
 * The owner always comes from the verified identity, never the body. Every
 * statement carries the owner predicate, because the connection is the database
 * owner and RLS is not what scopes these rows (ADR-0008).
 */
import { and, asc, eq, sql } from 'drizzle-orm'

import type { PaymentLabel } from '../domain.ts'
import {
  paymentLabels as paymentLabelsTable,
  paymentReminders as paymentRemindersTable,
  properties as propertiesTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'

export const PAYMENT_LABEL_NAME_REQUIRED_MESSAGE =
  'Payment label name is required'
export const INVALID_CATEGORY_MESSAGE =
  'Invalid category. It must be a string or null'
export const EMPTY_LABEL_UPDATE_MESSAGE =
  'Invalid update. Provide at least one of name or category'

/** A validated create, with the owner already derived from the identity. */
export interface NewPaymentLabel {
  ownerId: string
  name: string
  category: string | null
}

/** The columns a PATCH may move. */
export interface PaymentLabelChanges {
  name?: string
  category?: string | null
}

export type LabelCreateValidation =
  | { ok: true; value: NewPaymentLabel }
  | { ok: false; status: 400; message: string }

export type LabelUpdateValidation =
  | { ok: true; value: PaymentLabelChanges }
  | { ok: false; status: 400; message: string }

interface Owner {
  userId: string
}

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

/** An absent, null, or blank category reads as unmapped. */
function optionalCategory(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null
  }

  if (typeof value !== 'string') {
    return undefined
  }

  return requiredText(value)
}

/**
 * Validates a create body. Any owner the client sends is never read: only
 * `owner.userId` reaches the row.
 */
export function validateCreatePaymentLabel(
  body: unknown,
  owner: Owner,
): LabelCreateValidation {
  if (!isRecord(body)) {
    return invalid(PAYMENT_LABEL_NAME_REQUIRED_MESSAGE)
  }

  const name = requiredText(body.name)

  if (name === null) {
    return invalid(PAYMENT_LABEL_NAME_REQUIRED_MESSAGE)
  }

  const category = optionalCategory(body.category)

  if (category === undefined) {
    return invalid(INVALID_CATEGORY_MESSAGE)
  }

  return { ok: true, value: { ownerId: owner.userId, name, category } }
}

/**
 * Validates a PATCH body. A rename and/or a category change, at least one; the
 * category may be cleared to null, which reads as unmapped.
 */
export function validateUpdatePaymentLabel(
  body: unknown,
): LabelUpdateValidation {
  if (!isRecord(body)) {
    return invalid(EMPTY_LABEL_UPDATE_MESSAGE)
  }

  const changes: PaymentLabelChanges = {}

  if (body.name !== undefined) {
    const name = requiredText(body.name)

    if (name === null) {
      return invalid(PAYMENT_LABEL_NAME_REQUIRED_MESSAGE)
    }

    changes.name = name
  }

  if (body.category !== undefined) {
    const category = optionalCategory(body.category)

    if (category === undefined) {
      return invalid(INVALID_CATEGORY_MESSAGE)
    }

    changes.category = category
  }

  if (Object.keys(changes).length === 0) {
    return invalid(EMPTY_LABEL_UPDATE_MESSAGE)
  }

  return { ok: true, value: changes }
}

/** The columns every response and every query shares; owner is absent. */
export const PAYMENT_LABEL_COLUMNS = {
  id: paymentLabelsTable.id,
  name: paymentLabelsTable.name,
  category: paymentLabelsTable.category,
  createdAt: paymentLabelsTable.createdAt,
  updatedAt: paymentLabelsTable.updatedAt,
} as const

export interface PaymentLabelRow {
  id: string
  name: string
  category: string | null
  createdAt: Date
  updatedAt: Date
}

/** The wire label; `usageCount` defaults to zero for a single create/update. */
export function toPaymentLabel(
  row: PaymentLabelRow,
  usageCount = 0,
): PaymentLabel {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    usageCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/**
 * The count comes from a left join on `label_id`. The reminder's composite
 * foreign key pins a reminder to the label's owner, so the join cannot pick up
 * another landlord's row, and a label with no reminder still lists with zero.
 */
export function listOwnedPaymentLabelsQuery(db: AppDatabase, ownerId: string) {
  return db
    .select({
      ...PAYMENT_LABEL_COLUMNS,
      usageCount: sql<number>`count(${paymentRemindersTable.id})::int`,
    })
    .from(paymentLabelsTable)
    .leftJoin(
      paymentRemindersTable,
      eq(paymentRemindersTable.labelId, paymentLabelsTable.id),
    )
    .where(eq(paymentLabelsTable.ownerId, ownerId))
    .groupBy(paymentLabelsTable.id)
    .orderBy(asc(paymentLabelsTable.name), asc(paymentLabelsTable.id))
}

export function findOwnedPaymentLabelQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .select(PAYMENT_LABEL_COLUMNS)
    .from(paymentLabelsTable)
    .where(
      and(
        eq(paymentLabelsTable.id, id),
        eq(paymentLabelsTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

export function insertOwnedPaymentLabelQuery(
  db: AppDatabase,
  label: NewPaymentLabel,
) {
  return db
    .insert(paymentLabelsTable)
    .values({
      ownerId: label.ownerId,
      name: label.name,
      category: label.category,
    })
    .returning(PAYMENT_LABEL_COLUMNS)
}

export function updateOwnedPaymentLabelQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
  changes: PaymentLabelChanges,
) {
  const set: Partial<typeof paymentLabelsTable.$inferInsert> = { ...changes }

  set.updatedAt = new Date()

  return db
    .update(paymentLabelsTable)
    .set(set)
    .where(
      and(
        eq(paymentLabelsTable.id, id),
        eq(paymentLabelsTable.ownerId, ownerId),
      ),
    )
    .returning(PAYMENT_LABEL_COLUMNS)
}

export function deleteOwnedPaymentLabelQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .delete(paymentLabelsTable)
    .where(
      and(
        eq(paymentLabelsTable.id, id),
        eq(paymentLabelsTable.ownerId, ownerId),
      ),
    )
    .returning({ id: paymentLabelsTable.id })
}

/** One reminder that would block the label's deletion. */
export interface LabelHolderRow {
  reminderId: string
  propertyName: string
  startDate: string
}

/**
 * The reminders holding a label, named by their property and start date. The
 * property join is composite, so a stray property row cannot supply a name.
 */
export function labelHoldersQuery(
  db: AppDatabase,
  labelId: string,
  ownerId: string,
) {
  return db
    .select({
      reminderId: paymentRemindersTable.id,
      propertyName: propertiesTable.name,
      startDate: paymentRemindersTable.startDate,
    })
    .from(paymentRemindersTable)
    .innerJoin(
      propertiesTable,
      and(
        eq(propertiesTable.id, paymentRemindersTable.propertyId),
        eq(propertiesTable.ownerId, paymentRemindersTable.ownerId),
      ),
    )
    .where(
      and(
        eq(paymentRemindersTable.labelId, labelId),
        eq(paymentRemindersTable.ownerId, ownerId),
      ),
    )
    .orderBy(
      asc(paymentRemindersTable.startDate),
      asc(paymentRemindersTable.id),
    )
}

/** The 409 message: it names every reminder that still holds the label. */
export function paymentLabelInUseMessage(
  name: string,
  holders: readonly LabelHolderRow[],
): string {
  const named = holders
    .map((holder) => `"${holder.propertyName}" (${holder.startDate})`)
    .join(', ')

  return (
    `Payment label "${name}" is still used by ${holders.length} ` +
    `reminder${holders.length === 1 ? '' : 's'}: ${named}`
  )
}
