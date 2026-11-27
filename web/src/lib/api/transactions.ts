// web/src/lib/api/transactions.ts
/**
 * The ledger contract: validation, the owner-scoped queries, and the wire
 * shape.
 *
 * The owner always comes from the verified identity, never the body. Every
 * statement carries the owner predicate, because the connection is the
 * database owner and RLS is not what scopes these rows (ADR-0008).
 */
import { randomUUID } from 'node:crypto'

import { and, asc, eq } from 'drizzle-orm'

import { parsePropertyId } from './properties.ts'
import { TRANSACTION_TYPE } from '../domain.ts'
import type { Transaction, TransactionType } from '../domain.ts'
import {
  properties as propertiesTable,
  transactions as transactionsTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'

export const PROPERTY_ID_REQUIRED_MESSAGE = 'Property ID is required'
export const INVALID_DATE_MESSAGE =
  'Invalid date. It must be a real calendar date in YYYY-MM-DD format'
export const DESCRIPTION_REQUIRED_MESSAGE = 'Description is required'
export const CATEGORY_REQUIRED_MESSAGE = 'Category is required'
export const INVALID_TRANSACTION_TYPE_MESSAGE =
  'Invalid transaction type. Must be one of: "income", "expense"'
export const INVALID_AMOUNT_MESSAGE =
  'Invalid amount. It must be a positive number with at most two decimal places'
export const INVALID_BODY_MESSAGE = 'Invalid request body'

/** A validated create, with the owner already derived from the identity. */
export interface NewTransaction {
  id: string
  propertyId: string
  date: string
  description: string
  category: string
  type: TransactionType
  amount: number
  ownerId: string
}

export type CreateValidation =
  | { ok: true; value: NewTransaction }
  | { ok: false; status: 400 | 404; message: string }

interface Owner {
  userId: string
}

const VALID_TYPES: ReadonlySet<string> = new Set(
  Object.values(TRANSACTION_TYPE),
)

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

function invalid(message: string, status: 400 | 404 = 400): CreateValidation {
  return { ok: false, status, message }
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

/**
 * A real calendar day, not just matching digits: `2026-02-30` and a non-leap
 * `2025-02-29` roll over and are refused.
 */
function isCalendarDate(value: string): boolean {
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
 * A positive peso amount whose decimal scale fits `numeric(12,2)`. The check is
 * on the decimal text, not `amount * 100`, so `1.005` is refused rather than
 * rounded.
 */
function isValidAmount(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return false
  }

  const text = String(value)

  if (text.includes('e') || text.includes('E')) {
    return false
  }

  const dot = text.indexOf('.')

  return dot === -1 || text.length - dot - 1 <= 2
}

/**
 * Parses the ledger id the way the properties route parses an id: a hyphenated
 * or hyphenless UUID is accepted and normalised, anything else is `null`.
 */
export function parseTransactionId(value: string): string | null {
  return parsePropertyId(value)
}

/**
 * Validates a create body. Any owner the client sends is simply never read:
 * only `owner.userId` reaches the row. A client id is honoured only when it is
 * a UUID; otherwise the server assigns one.
 */
export function validateCreateTransaction(
  body: unknown,
  owner: Owner,
): CreateValidation {
  if (!isRecord(body)) {
    return invalid(INVALID_BODY_MESSAGE)
  }

  if (typeof body.propertyId !== 'string' || body.propertyId.trim() === '') {
    return invalid(PROPERTY_ID_REQUIRED_MESSAGE)
  }

  const propertyId = parsePropertyId(body.propertyId)

  if (propertyId === null) {
    // It cannot name a property, so it matches the unknown/not-owned answer
    // instead of reaching Postgres as a uuid cast error.
    return invalid(`Property ${body.propertyId.trim()} not found`, 404)
  }

  if (typeof body.date !== 'string' || !isCalendarDate(body.date)) {
    return invalid(INVALID_DATE_MESSAGE)
  }

  const description = requiredText(body.description)

  if (description === null) {
    return invalid(DESCRIPTION_REQUIRED_MESSAGE)
  }

  const category = requiredText(body.category)

  if (category === null) {
    return invalid(CATEGORY_REQUIRED_MESSAGE)
  }

  const type = requiredText(body.type)

  if (type === null || !VALID_TYPES.has(type)) {
    return invalid(INVALID_TRANSACTION_TYPE_MESSAGE)
  }

  if (!isValidAmount(body.amount)) {
    return invalid(INVALID_AMOUNT_MESSAGE)
  }

  const clientId =
    typeof body.id === 'string' ? parseTransactionId(body.id) : null

  return {
    ok: true,
    value: {
      id: clientId ?? randomUUID(),
      propertyId,
      date: body.date,
      description,
      category,
      type: type as TransactionType,
      amount: body.amount,
      ownerId: owner.userId,
    },
  }
}

/** The columns every response and every query shares; owner is absent. */
export interface TransactionRow {
  id: string
  propertyId: string
  date: string
  description: string
  category: string
  type: string
  amount: string
  createdAt: Date
}

/**
 * The database stores the amount as a two-decimal numeric string and the date
 * as a calendar string; the wire keeps the date verbatim and the amount as a
 * JSON number with at most two decimals.
 */
export function toTransaction(row: TransactionRow): Transaction {
  return {
    id: row.id,
    propertyId: row.propertyId,
    date: row.date,
    description: row.description,
    category: row.category,
    type: row.type as TransactionType,
    amount: Number(Number(row.amount).toFixed(2)),
    createdAt: row.createdAt.toISOString(),
  }
}

export type CreateMapping =
  | { ok: true; status: 201 | 200; row: TransactionRow }
  | { ok: false; status: 500 }

/**
 * The one place an insert-with-conflict becomes a result: a returned row is a
 * new 201, no row is an owner-scoped duplicate answering 200 with its original
 * row, and no row at all is an operator error.
 */
export function createdOrExisting(
  inserted: TransactionRow | null,
  existing: TransactionRow | null,
): CreateMapping {
  if (inserted !== null) {
    return { ok: true, status: 201, row: inserted }
  }

  if (existing !== null) {
    return { ok: true, status: 200, row: existing }
  }

  return { ok: false, status: 500 }
}

export type DeleteMapping =
  { ok: true } | { ok: false; status: 404; message: string }

/**
 * The one place an affected-row count becomes a result. Zero matched rows is
 * the same 404 for a foreign row and an unknown id, so existence never leaks.
 */
export function transactionDeletedOrNotFound(
  rowsAffected: number,
  id: string,
): DeleteMapping {
  if (rowsAffected === 0) {
    return { ok: false, status: 404, message: `Transaction ${id} not found` }
  }

  return { ok: true }
}

/** The columns every response and every query shares; owner is absent. */
export const TRANSACTION_COLUMNS = {
  id: transactionsTable.id,
  propertyId: transactionsTable.propertyId,
  date: transactionsTable.date,
  description: transactionsTable.description,
  category: transactionsTable.category,
  type: transactionsTable.type,
  amount: transactionsTable.amount,
  createdAt: transactionsTable.createdAt,
} as const

export function listOwnedTransactionsQuery(db: AppDatabase, ownerId: string) {
  return db
    .select(TRANSACTION_COLUMNS)
    .from(transactionsTable)
    .where(eq(transactionsTable.ownerId, ownerId))
    .orderBy(asc(transactionsTable.date), asc(transactionsTable.id))
}

/**
 * Writes the row and lets the composite `(owner_id, id)` key answer a repeat:
 * a conflict returns no row, which the route resolves to the existing row.
 */
export function insertOwnedTransactionQuery(
  db: AppDatabase,
  transaction: NewTransaction,
) {
  return db
    .insert(transactionsTable)
    .values({
      ownerId: transaction.ownerId,
      propertyId: transaction.propertyId,
      id: transaction.id,
      date: transaction.date,
      description: transaction.description,
      category: transaction.category,
      type: transaction.type,
      amount: transaction.amount.toFixed(2),
    })
    .onConflictDoNothing({
      target: [transactionsTable.ownerId, transactionsTable.id],
    })
    .returning(TRANSACTION_COLUMNS)
}

export function findOwnedTransactionQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .select(TRANSACTION_COLUMNS)
    .from(transactionsTable)
    .where(
      and(eq(transactionsTable.id, id), eq(transactionsTable.ownerId, ownerId)),
    )
    .limit(1)
}

/**
 * The property must be the caller's before a transaction may name it; an
 * unknown property and another owner's property both return no row, so both
 * become the identical 404.
 */
export function ownedPropertyExistsQuery(
  db: AppDatabase,
  propertyId: string,
  ownerId: string,
) {
  return db
    .select({ id: propertiesTable.id })
    .from(propertiesTable)
    .where(
      and(
        eq(propertiesTable.id, propertyId),
        eq(propertiesTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

export function deleteOwnedTransactionQuery(
  db: AppDatabase,
  id: string,
  ownerId: string,
) {
  return db
    .delete(transactionsTable)
    .where(
      and(eq(transactionsTable.id, id), eq(transactionsTable.ownerId, ownerId)),
    )
    .returning({ id: transactionsTable.id })
}
