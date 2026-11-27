// web/src/transactions/failures.ts
// The failure states of the three ledger writes, in the app's own voice. A
// failed write is never silent and never vanishes as a toast: the caller
// prints these names inline, next to the work they concern — the form for a
// create, the row for a delete, the undo snapshot for a restore.
//
// The restore has one case of its own. Re-creating the deleted entry names
// its property, and if that property was deleted meanwhile the database's
// cascade took the entry with it; the create answers 404 and no retry can
// bring the line back. That case says so instead of offering hope.
import { ApiError } from '../lib/api-client.ts'

const TRY_AGAIN = 'try again.'

function isUnreachable(error: unknown): boolean {
  // A 503 is the server saying the database is away; a TypeError is fetch
  // never reaching the app at all. Both are the connection, not the request.
  if (error instanceof ApiError) return error.status === 503
  return error instanceof TypeError
}

export function createFailureNotice(error: unknown): string {
  if (isUnreachable(error)) {
    return `The line was not recorded — the ledger server is unreachable. Your entry is still here; ${TRY_AGAIN}`
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'The line was not recorded — its property is no longer in the book. Your entry is still here; choose another property.'
  }
  return `The line was not recorded — the server refused it. Your entry is still here; check it and ${TRY_AGAIN}`
}

export function deleteFailureNotice(error: unknown): string {
  if (isUnreachable(error)) {
    return `The entry was not deleted — the ledger server is unreachable. It is still in the book; ${TRY_AGAIN}`
  }
  return `The entry was not deleted — the server refused it. It is still in the book; ${TRY_AGAIN}`
}

export type RestoreFailureReason =
  'property-deleted' | 'unreachable' | 'rejected'

/**
 * Why the undo's create failed. A 404 means the snapshot's property is gone —
 * the cascade already removed the row, so the entry is unrecoverable.
 */
export function restoreFailureReason(error: unknown): RestoreFailureReason {
  if (error instanceof ApiError && error.status === 404) {
    return 'property-deleted'
  }
  if (isUnreachable(error)) return 'unreachable'
  return 'rejected'
}

export function restoreFailureNotice(error: unknown): string {
  switch (restoreFailureReason(error)) {
    case 'property-deleted':
      return 'The entry cannot come back — its property was deleted, and the ledger entries went with it.'
    case 'unreachable':
      return `The entry was not restored — the ledger server is unreachable. It is still here; ${TRY_AGAIN}`
    default:
      return `The entry was not restored — the server refused it. It is still here; ${TRY_AGAIN}`
  }
}
