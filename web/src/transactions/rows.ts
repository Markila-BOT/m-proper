// web/src/transactions/rows.ts
// The seam between the API's wire row and the ledger's row: the wire names
// the property as `propertyId`, the UI names the same id as `property` and
// carries nothing else. Everything else — the calendar date under the
// Local-Date Rule, the two-decimal peso number, the type — crosses unchanged,
// so the views, totals, running balance, and CSV keep their existing maths.
import type {
  CreateTransactionRequest,
  Transaction as ApiTransaction,
} from '#/lib/domain'
import type { Transaction } from '../types/transactions'

/** A line the form is about to record; the id is the server's or minted here. */
export type NewLedgerRow = Omit<Transaction, 'id'>

/**
 * One fetched row as the ledger holds it. `createdAt` is the API's bookkeeping
 * and never reaches the ledger row.
 */
export function toLedgerRow(row: ApiTransaction): Transaction {
  return {
    id: row.id,
    date: row.date,
    description: row.description,
    category: row.category,
    amount: row.amount,
    type: row.type,
    property: row.propertyId,
  }
}

/** The complete fetched owner set, in the API's order (the views sort). */
export function toLedgerRows(rows: ApiTransaction[]): Transaction[] {
  return rows.map(toLedgerRow)
}

/**
 * The POST body for a new line. The id travels with it: a retry repeats the
 * same request, and the owner-scoped create answers with the existing row
 * instead of adding a twin.
 */
export function toCreateRequest(
  row: NewLedgerRow,
  id: string,
): CreateTransactionRequest {
  return {
    id,
    propertyId: row.property,
    date: row.date,
    description: row.description,
    category: row.category,
    type: row.type,
    amount: row.amount,
  }
}

/**
 * The undo's body: the deleted line under its ORIGINAL id, so the row comes
 * back as the very line that left rather than a re-recorded twin.
 */
export function toRestoreRequest(row: Transaction): CreateTransactionRequest {
  return toCreateRequest(row, row.id)
}

/** The id a new line is recorded under, minted once per submission. */
export function newLedgerId(): string {
  return globalThis.crypto.randomUUID()
}
