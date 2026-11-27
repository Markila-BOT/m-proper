import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  newLedgerId,
  toCreateRequest,
  toLedgerRow,
  toLedgerRows,
  toRestoreRequest,
} from './rows.ts'

// The ledger UI's row names the property as `property`, the API names it as
// `propertyId`; every other field crosses unchanged and the amount stays the
// two-decimal peso number the API sends.
const wireRow = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  propertyId: 'property-one',
  date: '2026-03-01',
  description: 'Rent',
  category: 'Rent',
  type: 'income',
  amount: 1450.5,
  createdAt: '2026-03-01T00:00:00.000Z',
} as const

test('maps the wire row onto the ledger row by property id', () => {
  assert.deepEqual(toLedgerRow(wireRow), {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    date: '2026-03-01',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    property: 'property-one',
  })
})

test('maps every fetched row', () => {
  const secondRow = { ...wireRow, id: 'second-row', propertyId: 'property-two' }

  const rows = toLedgerRows([wireRow, secondRow])

  assert.deepEqual(
    rows.map((row) => [row.id, row.property]),
    [
      ['0f8fad5b-d9cb-469f-a165-70867728950e', 'property-one'],
      ['second-row', 'property-two'],
    ],
  )
})

// The undo re-creates the deleted line under its ORIGINAL id, so the row comes
// back as the very line that left — the owner-scoped create is idempotent on
// that id.
test('restores a row under its original id and fields', () => {
  const deletedRow = {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    date: '2026-03-01',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    property: 'property-one',
  } as const

  assert.deepEqual(toRestoreRequest(deletedRow), {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    propertyId: 'property-one',
    date: '2026-03-01',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
  })
})

// A new line's id is minted once, before the request goes out, and travels in
// the body: a retried submission sends the same id and the API answers with
// the existing row instead of adding a twin.
test('carries the id a new line was minted with', () => {
  const newLine = {
    date: '2026-03-01',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    property: 'property-one',
  } as const

  const request = toCreateRequest(newLine, 'minted-id')

  assert.deepEqual(request, {
    id: 'minted-id',
    propertyId: 'property-one',
    date: '2026-03-01',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
  })
  assert.deepEqual(toCreateRequest(newLine, 'minted-id'), request)
})

test('mints a UUID for a new line', () => {
  assert.match(
    newLedgerId(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  )
})
