import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  FREQUENCY_LABELS,
  historyWindowEnd,
  ledgerReading,
  lastPaymentSeed,
  occurrenceReading,
  visibleHistory,
} from './occurrences.ts'
import type { Transaction } from '../types/transactions.ts'

// The history reads each occurrence as one word, and the word is the
// browser's local day's verdict — never a server flag and never a UTC day.

const pending = (dueDate: string) => ({ status: 'pending' as const, dueDate })

test('a paid occurrence reads Paid, whatever the day', () => {
  assert.equal(
    occurrenceReading({ status: 'paid', dueDate: '2020-01-15' }, '2026-01-01'),
    'Paid',
  )
})

test('a skipped occurrence reads Skipped', () => {
  assert.equal(
    occurrenceReading(
      { status: 'skipped', dueDate: '2020-01-15' },
      '2026-01-01',
    ),
    'Skipped',
  )
})

test('a pending occurrence due before today reads Overdue', () => {
  assert.equal(
    occurrenceReading(pending('2025-11-15'), '2026-01-01'),
    'Overdue',
  )
})

test('a pending occurrence due today still reads Pending', () => {
  assert.equal(
    occurrenceReading(pending('2026-01-01'), '2026-01-01'),
    'Pending',
  )
})

test('a pending occurrence due after today reads Pending', () => {
  assert.equal(
    occurrenceReading(pending('2026-02-15'), '2026-01-01'),
    'Pending',
  )
})

// The horizon materializes ten years of pending rows; the table prints every
// paid/skipped row and the pending ones only through a twelve-month window.

test('the history window ends twelve months after today', () => {
  assert.equal(historyWindowEnd('2026-01-31'), '2027-01-31')
  assert.equal(historyWindowEnd('2026-12-13'), '2027-12-13')
})

test('the history hides pending rows beyond the window but keeps paid rows', () => {
  const rows = visibleHistory(
    [
      { status: 'pending' as const, dueDate: '2025-11-15' },
      { status: 'paid' as const, dueDate: '2020-01-15' },
      { status: 'pending' as const, dueDate: '2028-01-15' },
      { status: 'skipped' as const, dueDate: '2035-01-15' },
    ],
    '2026-12-13',
  )

  assert.deepEqual(
    rows.map((row) => row.dueDate),
    ['2025-11-15', '2020-01-15', '2035-01-15'],
  )
})

test('the frequency labels are the four words the picker offers', () => {
  assert.deepEqual(FREQUENCY_LABELS, {
    monthly: 'Monthly',
    quarterly: 'Quarterly',
    annual: 'Annual',
    one_off: 'One-off',
  })
})

// The ledger reading is a cross-store fact: an occurrence keeps its link when
// the entry is deleted, and the history must say so rather than imply the two
// stores reconcile.

const ledger = new Set(['tx-1'])

test('an occurrence with no link prints no ledger reading', () => {
  assert.equal(ledgerReading({ linkedTransactionId: null }, ledger), null)
})

test('an occurrence whose link is in the ledger says so', () => {
  assert.equal(
    ledgerReading({ linkedTransactionId: 'tx-1' }, ledger),
    'In the ledger',
  )
})

test('an occurrence whose link is gone from the ledger is named honestly', () => {
  const reading = ledgerReading({ linkedTransactionId: 'tx-gone' }, ledger)
  assert.ok(reading)
  assert.match(reading, /not in the ledger/)
})

// The last-payment seed is local-ledger convenience (design decision 6): it
// needs a mapped category and prefers the latest expense whose description
// names the label.

const expense = (overrides: Partial<Transaction>): Transaction => ({
  id: 'tx',
  property: 'property-1',
  date: '2025-01-01',
  description: '',
  category: 'Property Taxes',
  type: 'expense',
  amount: 100,
  ...overrides,
})

test('the seed prefers the latest payment whose description names the label', () => {
  const seed = lastPaymentSeed(
    [
      expense({
        id: 'older-named',
        date: '2025-11-20',
        description: 'Realty Tax receipt',
      }),
      expense({
        id: 'newer-unnamed',
        date: '2025-12-01',
        description: 'County bill',
      }),
      expense({
        id: 'older-unnamed',
        date: '2025-10-01',
        description: 'County bill',
      }),
    ],
    {
      propertyId: 'property-1',
      category: 'Property Taxes',
      labelName: 'Realty Tax',
    },
  )
  assert.equal(seed?.id, 'older-named')
})

test('the seed falls back to the latest same-property payment in the category', () => {
  const seed = lastPaymentSeed(
    [
      expense({
        id: 'september',
        date: '2025-09-01',
        description: 'County bill',
      }),
      expense({
        id: 'october',
        date: '2025-10-01',
        description: 'County bill',
      }),
    ],
    {
      propertyId: 'property-1',
      category: 'Property Taxes',
      labelName: 'Realty Tax',
    },
  )
  assert.equal(seed?.id, 'october')
})

test('the seed ignores another property, another category, and income', () => {
  const seed = lastPaymentSeed(
    [
      expense({
        id: 'other-property',
        property: 'property-2',
        description: 'Realty Tax',
      }),
      expense({
        id: 'other-category',
        category: 'Utilities',
        description: 'Realty Tax',
      }),
      expense({ id: 'income', type: 'income', description: 'Realty Tax' }),
    ],
    {
      propertyId: 'property-1',
      category: 'Property Taxes',
      labelName: 'Realty Tax',
    },
  )
  assert.equal(seed, null)
})

test('an unmapped label offers no seed', () => {
  const seed = lastPaymentSeed([expense({ description: 'Realty Tax' })], {
    propertyId: 'property-1',
    category: null,
    labelName: 'Realty Tax',
  })
  assert.equal(seed, null)
})

test('an unchosen property offers no seed', () => {
  const seed = lastPaymentSeed([expense({ description: 'Realty Tax' })], {
    propertyId: '',
    category: 'Property Taxes',
    labelName: 'Realty Tax',
  })
  assert.equal(seed, null)
})
