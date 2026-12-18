import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  PROPERTY_DELETE_REMINDERS_COPY,
  propertyDeleteLedgerCopy,
  propertyDeleteLesseesCopy,
  propertyDeleteUnitsAndAccountsCopy,
  propertyUnitDeleteCopy,
} from './propertyDeletion.ts'

// Deleting a property takes its ledger entries with it (the database
// cascade). The confirmation must name that loss before the operator
// confirms — and a property with nothing recorded must say so rather than
// promise a loss that does not exist.

test('a property with no entries says there are none to delete', () => {
  assert.equal(
    propertyDeleteLedgerCopy({ kind: 'counted', count: 0 }),
    'No ledger entries are recorded against it.',
  )
})

test('a property with one entry names that entry', () => {
  assert.equal(
    propertyDeleteLedgerCopy({ kind: 'counted', count: 1 }),
    'Its 1 ledger entry will be deleted with it.',
  )
})

test('a property with many entries names the count', () => {
  assert.equal(
    propertyDeleteLedgerCopy({ kind: 'counted', count: 2 }),
    'Its 2 ledger entries will be deleted with it.',
  )
})

// The count comes from the loaded ledger. While it is still loading, or when
// it could not be read, the confirmation must not claim zero entries.

test('an unloaded ledger does not claim there are no entries', () => {
  assert.equal(
    propertyDeleteLedgerCopy({ kind: 'loading' }),
    'Its ledger entries are still loading.',
  )
})

test('an unreadable ledger does not claim there are no entries', () => {
  assert.equal(
    propertyDeleteLedgerCopy({ kind: 'unknown' }),
    'Could not check its ledger entries; any it has will be deleted with it.',
  )
})

// The cascade also takes the property's payment reminders and the history
// recorded against them. That loss is named whatever the ledger count says.

test('the confirmation names the payment reminders and history the cascade takes', () => {
  assert.match(PROPERTY_DELETE_REMINDERS_COPY, /payment reminders/i)
  assert.match(PROPERTY_DELETE_REMINDERS_COPY, /history/i)
})

// The cascade also removes the property's units and accounts. The property
// delete confirmation names that loss using the counts already in the list.

test('a property with units and accounts names both losses', () => {
  assert.equal(
    propertyDeleteUnitsAndAccountsCopy({
      units: [{ name: 'Unit 1' }, { name: 'Unit 2' }],
      accounts: [
        { label: 'Water' },
        { label: 'Electricity' },
        { label: 'Tax' },
      ],
    }),
    'Its 2 units and 3 accounts will be deleted with it.',
  )
})

test('a property with one unit and one account uses singular wording', () => {
  assert.equal(
    propertyDeleteUnitsAndAccountsCopy({
      units: [{ name: 'Unit 1' }],
      accounts: [{ label: 'Water' }],
    }),
    'Its 1 unit and 1 account will be deleted with it.',
  )
})

test('a property with only accounts names the accounts', () => {
  assert.equal(
    propertyDeleteUnitsAndAccountsCopy({
      units: [],
      accounts: [{ label: 'Property Tax' }],
    }),
    'Its 1 account will be deleted with it.',
  )
})

test('a property with only units names the units', () => {
  assert.equal(
    propertyDeleteUnitsAndAccountsCopy({
      units: [{ name: 'Unit 1' }],
      accounts: [],
    }),
    'Its 1 unit will be deleted with it.',
  )
})

test('a property with neither says so honestly', () => {
  assert.equal(
    propertyDeleteUnitsAndAccountsCopy({ units: [], accounts: [] }),
    'It has no units or accounts recorded.',
  )
})

// The property delete confirmation also names the lessees the cascade takes,
// and never claims there are none while the lessees fetch is loading or failed.

test('a property with no lessees says there are none to delete', () => {
  assert.equal(
    propertyDeleteLesseesCopy({ kind: 'counted', lessees: [] }),
    'No lessees are recorded against it.',
  )
})

test('a property with one lessee names the count and the lessee', () => {
  assert.equal(
    propertyDeleteLesseesCopy({
      kind: 'counted',
      lessees: [{ fullName: 'Ada Reyes' }],
    }),
    'Its 1 lessee will be deleted with it. Lessee: Ada Reyes.',
  )
})

test('a property with many lessees names the count and their names', () => {
  assert.equal(
    propertyDeleteLesseesCopy({
      kind: 'counted',
      lessees: [{ fullName: 'Ada Reyes' }, { fullName: 'Ben Cruz' }],
    }),
    'Its 2 lessees will be deleted with it. Lessees: Ada Reyes, Ben Cruz.',
  )
})

test('an unloaded lessees fetch does not claim there are no lessees', () => {
  assert.equal(
    propertyDeleteLesseesCopy({ kind: 'loading' }),
    'Its lessees are still loading.',
  )
})

test('an unreadable lessees fetch does not claim there are no lessees', () => {
  assert.equal(
    propertyDeleteLesseesCopy({ kind: 'unknown' }),
    'Could not check its lessees; any it has will be deleted with it.',
  )
})

// A unit delete confirmation names the accounts and lessees attached to it.

const noLessees = { kind: 'counted', lessees: [] } as const

test('a unit with no accounts says none are attached', () => {
  assert.equal(
    propertyUnitDeleteCopy({ name: 'Unit 1' }, [], noLessees),
    'Unit "Unit 1" has no accounts attached.',
  )
})

test('a unit with one account names it', () => {
  assert.equal(
    propertyUnitDeleteCopy({ name: 'Unit 1' }, [{ label: 'Water' }], noLessees),
    'Deleting "Unit 1" will also delete its account: Water.',
  )
})

test('a unit with many accounts names them', () => {
  assert.equal(
    propertyUnitDeleteCopy(
      { name: 'Unit 1' },
      [{ label: 'Water' }, { label: 'Electricity' }],
      noLessees,
    ),
    'Deleting "Unit 1" will also delete its 2 accounts: Water, Electricity.',
  )
})

test('a unit delete confirmation names the lessees attached to it', () => {
  assert.equal(
    propertyUnitDeleteCopy({ name: 'Unit 1' }, [], {
      kind: 'counted',
      lessees: [{ fullName: 'Ada Reyes' }],
    }),
    'Unit "Unit 1" has no accounts attached. Deleting "Unit 1" will also delete its 1 lessee: Ada Reyes.',
  )
  assert.equal(
    propertyUnitDeleteCopy({ name: 'Unit 1' }, [{ label: 'Water' }], {
      kind: 'counted',
      lessees: [{ fullName: 'Ada Reyes' }, { fullName: 'Ben Cruz' }],
    }),
    'Deleting "Unit 1" will also delete its account: Water. Deleting "Unit 1" will also delete its 2 lessees: Ada Reyes, Ben Cruz.',
  )
})

test('a unit delete confirmation is honest while lessees are loading or unreadable', () => {
  assert.equal(
    propertyUnitDeleteCopy({ name: 'Unit 1' }, [], { kind: 'loading' }),
    'Unit "Unit 1" has no accounts attached. Its lessees are still loading.',
  )
  assert.equal(
    propertyUnitDeleteCopy({ name: 'Unit 1' }, [], { kind: 'unknown' }),
    'Unit "Unit 1" has no accounts attached. Could not check its lessees; any attached will be deleted with it.',
  )
})
