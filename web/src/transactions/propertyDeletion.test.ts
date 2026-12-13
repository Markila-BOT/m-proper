import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  PROPERTY_DELETE_REMINDERS_COPY,
  propertyDeleteLedgerCopy,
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
