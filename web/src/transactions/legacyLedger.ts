// web/src/transactions/legacyLedger.ts
// The one-time reader for the retired browser ledger. This is the only code
// in the server-backed app allowed to touch the old `landlord-transactions`
// key: it detects the payload on the ledger's first load, says whether it can
// be read, and clears it only after an export or an explicit confirmation.
// Nothing is imported — the old entries never enter the server ledger.
import type { Transaction } from '../types/transactions'

/** The retired local ledger's storage key. Read only by this module. */
export const LEGACY_LEDGER_KEY = 'landlord-transactions'

/**
 * What the old key holds: no key at all, a key with nothing in it, entries
 * the reader trusts, or a payload it cannot read. `malformed` covers both
 * unparseable JSON and a single bad row — a half-read ledger would be a lie,
 * so one bad entry makes the whole payload unreadable.
 */
export type LegacyLedgerRead =
  | { kind: 'absent' }
  | { kind: 'empty' }
  | { kind: 'readable'; entries: Transaction[] }
  | { kind: 'malformed' }

export function readLegacyLedger(
  raw: string | null | undefined,
): LegacyLedgerRead {
  if (raw === null || raw === undefined) return { kind: 'absent' }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { kind: 'malformed' }
  }

  if (!Array.isArray(parsed)) return { kind: 'malformed' }
  if (parsed.length === 0) return { kind: 'empty' }
  if (!parsed.every(isLegacyEntry)) return { kind: 'malformed' }

  return { kind: 'readable', entries: parsed }
}

/**
 * The old row shape as the local ledger wrote it: a calendar date string, the
 * property id under `property`, a positive number amount, and a known type.
 */
function isLegacyEntry(value: unknown): value is Transaction {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return (
    typeof entry.id === 'string' &&
    typeof entry.date === 'string' &&
    typeof entry.description === 'string' &&
    typeof entry.category === 'string' &&
    typeof entry.amount === 'number' &&
    Number.isFinite(entry.amount) &&
    (entry.type === 'income' || entry.type === 'expense') &&
    typeof entry.property === 'string'
  )
}

/**
 * The only two honest reasons to clear the old key: an export the landlord
 * completed, or an explicit confirmation to continue without one. Anything
 * else — a dismissed confirmation included — leaves the entries untouched.
 */
export type LegacyDiscardBasis = 'exported' | 'confirmed'

export function canDiscardLegacyLedger(
  basis: LegacyDiscardBasis | null,
): boolean {
  return basis === 'exported' || basis === 'confirmed'
}
