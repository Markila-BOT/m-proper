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

function plural(count: number, singular: string, pluralWord = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralWord}`
}

export type PropertyDeleteLesseesKnowledge =
  | { kind: 'counted'; lessees: readonly { fullName: string }[] }
  | { kind: 'loading' }
  | { kind: 'unknown' }

/**
 * The lessees a delete cascade takes, named from the loaded query. While the
 * query is loading or unreadable the copy must not claim the scope is empty.
 */
export function propertyDeleteLesseesCopy(
  knowledge: PropertyDeleteLesseesKnowledge,
): string {
  switch (knowledge.kind) {
    case 'loading':
      return 'Its lessees are still loading.'
    case 'unknown':
      return 'Could not check its lessees; any it has will be deleted with it.'
    case 'counted': {
      const count = knowledge.lessees.length

      if (count === 0) {
        return 'No lessees are recorded against it.'
      }

      const names = knowledge.lessees
        .map((lessee) => lessee.fullName)
        .join(', ')

      return `Its ${plural(count, 'lessee')} will be deleted with it. ${
        count === 1 ? 'Lessee' : 'Lessees'
      }: ${names}.`
    }
  }
}

/**
 * The units and accounts the property delete cascade takes. The counts come
 * from the loaded property list; both losses are named before confirming.
 */
export function propertyDeleteUnitsAndAccountsCopy(property: {
  units: readonly unknown[]
  accounts: readonly unknown[]
}): string {
  const unitCount = property.units.length
  const accountCount = property.accounts.length

  if (unitCount === 0 && accountCount === 0) {
    return 'It has no units or accounts recorded.'
  }

  const parts: string[] = []

  if (unitCount > 0) parts.push(plural(unitCount, 'unit'))
  if (accountCount > 0) parts.push(plural(accountCount, 'account'))

  return `Its ${parts.join(' and ')} will be deleted with it.`
}

/**
 * A unit delete confirmation names the accounts and lessees attached to that
 * unit and what confirming will remove with it.
 */
export function propertyUnitDeleteCopy(
  unit: { name: string },
  accounts: readonly { label: string }[],
  lessees: PropertyDeleteLesseesKnowledge = { kind: 'counted', lessees: [] },
): string {
  let copy: string

  if (accounts.length === 0) {
    copy = `Unit "${unit.name}" has no accounts attached.`
  } else {
    const labels = accounts.map((account) => account.label).join(', ')

    copy =
      accounts.length === 1
        ? `Deleting "${unit.name}" will also delete its account: ${labels}.`
        : `Deleting "${unit.name}" will also delete its ${accounts.length} accounts: ${labels}.`
  }

  switch (lessees.kind) {
    case 'loading':
      return `${copy} Its lessees are still loading.`
    case 'unknown':
      return `${copy} Could not check its lessees; any attached will be deleted with it.`
    case 'counted': {
      if (lessees.lessees.length === 0) return copy

      const names = lessees.lessees.map((lessee) => lessee.fullName).join(', ')

      return `${copy} Deleting "${unit.name}" will also delete its ${plural(
        lessees.lessees.length,
        'lessee',
      )}: ${names}.`
    }
  }
}
