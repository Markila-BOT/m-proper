// web/src/reminders/occurrences.ts
// The Reminders surface's readings. Two facts are derived here rather than
// trusted from the wire, because neither can be a server flag:
//
//   - Overdue is the browser's own calendar day against the occurrence's due
//     date (the Local-Date Rule; never toISOString's UTC day);
//   - a ledger reading tells whether a paid occurrence's ledger link is
//     still among the entries the ledger returned — the truth after a delete,
//     which the occurrence's own paid state must not be revised for.
//
// The last-payment seed is the third reading (design decision 6): local-ledger
// convenience, offered only when the label maps to an expense category, and
// preferring the latest payment whose description names the label.
// The `.ts` suffix keeps the module runnable by the unit tests' own loader
// (node --experimental-strip-types); the app's bundler resolves it unchanged.
import {
  OCCURRENCE_STATUS,
  REMINDER_FREQUENCY,
  TRANSACTION_TYPE,
} from '../lib/domain.ts'
import type { OccurrenceStatus, TransactionType } from '../lib/domain.ts'

export const FREQUENCY_LABELS = {
  [REMINDER_FREQUENCY.MONTHLY]: 'Monthly',
  [REMINDER_FREQUENCY.QUARTERLY]: 'Quarterly',
  [REMINDER_FREQUENCY.ANNUAL]: 'Annual',
  [REMINDER_FREQUENCY.ONE_OFF]: 'One-off',
} as const

export type OccurrenceReading = 'Paid' | 'Skipped' | 'Pending' | 'Overdue'

/**
 * The one word a history row prints for its status. A pending occurrence
 * whose due date has passed reads Overdue: the day is the browser's own local
 * calendar date, compared as the stored 'YYYY-MM-DD' string it is.
 */
export function occurrenceReading(
  occurrence: { status: OccurrenceStatus; dueDate: string },
  today: string,
): OccurrenceReading {
  if (occurrence.status === OCCURRENCE_STATUS.PAID) return 'Paid'
  if (occurrence.status === OCCURRENCE_STATUS.SKIPPED) return 'Skipped'
  return occurrence.dueDate < today ? 'Overdue' : 'Pending'
}

export const NOT_IN_LEDGER = 'Linked entry not in the ledger'
export const IN_LEDGER = 'In the ledger'

/**
 * What the row says about the occurrence's ledger link: nothing when it has
 * none, whether the linked entry is among the ledger's own rows otherwise.
 * Deleting the ledger entry never unpicks the payment; this reading is how
 * the history says the two stores no longer agree.
 */
export function ledgerReading(
  occurrence: { linkedTransactionId: string | null },
  ledgerIds: ReadonlySet<string>,
): string | null {
  if (occurrence.linkedTransactionId === null) return null
  return ledgerIds.has(occurrence.linkedTransactionId)
    ? IN_LEDGER
    : NOT_IN_LEDGER
}

/**
 * The most recent matching payment the reminder form offers as a seed, or
 * null when the label maps to no category or the ledger holds no candidate.
 * Preference: the latest expense whose description contains the label name,
 * then the latest same-property/same-category expense.
 */
export function lastPaymentSeed(
  transactions: readonly SeedCandidate[],
  {
    propertyId,
    category,
    labelName,
  }: { propertyId: string; category: string | null; labelName: string },
): SeedCandidate | null {
  if (propertyId === '' || category === null || category === '') return null

  const candidates = transactions.filter(
    (transaction) =>
      transaction.type === TRANSACTION_TYPE.EXPENSE &&
      transaction.property === propertyId &&
      transaction.category === category,
  )
  if (candidates.length === 0) return null

  const needle = labelName.trim().toLowerCase()
  const named =
    needle === ''
      ? []
      : candidates.filter((transaction) =>
          transaction.description.toLowerCase().includes(needle),
        )

  return latestOf(named.length > 0 ? named : candidates)
}

function latestOf(
  transactions: readonly SeedCandidate[],
): SeedCandidate | null {
  let latest: SeedCandidate | null = null
  for (const transaction of transactions) {
    if (latest === null || transaction.date >= latest.date) latest = transaction
  }
  return latest
}

/**
 * The ledger row the seed reads: the view's own row, whose `property` is the
 * property id the API's wire row calls `propertyId`.
 */
export type SeedCandidate = {
  id: string
  property: string
  category: string
  description: string
  type: TransactionType
  amount: number
  date: string
}
