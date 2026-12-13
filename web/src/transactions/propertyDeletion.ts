// web/src/transactions/propertyDeletion.ts
// What the property-delete confirmation says about the ledger. Deleting a
// property takes its entries with it through the database cascade, so the
// confirmation names that loss before the operator confirms. The count comes
// from the loaded ledger; while it is loading, or when it could not be read,
// the copy must not claim the property has no entries.

// The cascade also removes the property's payment reminders and the paid
// history recorded against them (ADR-0006). The sentence stands whatever the
// ledger holds, because the reminders loss does not depend on the count.
export const PROPERTY_DELETE_REMINDERS_COPY =
  'Its payment reminders and their payment history will be deleted with it.'

export type PropertyDeleteLedgerKnowledge =
  { kind: 'counted'; count: number } | { kind: 'loading' } | { kind: 'unknown' }

export function propertyDeleteLedgerCopy(
  knowledge: PropertyDeleteLedgerKnowledge,
): string {
  switch (knowledge.kind) {
    case 'loading':
      return 'Its ledger entries are still loading.'
    case 'unknown':
      return 'Could not check its ledger entries; any it has will be deleted with it.'
    case 'counted':
      if (knowledge.count <= 0) {
        return 'No ledger entries are recorded against it.'
      }
      return `Its ${knowledge.count} ledger ${
        knowledge.count === 1 ? 'entry' : 'entries'
      } will be deleted with it.`
  }
}
