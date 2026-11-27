import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ledgerSurface } from './ledgerStatus.ts'

// The ledger's surface has five distinguishable states: a load still in
// flight, a failed fetch, a bookmark holding rows the view hid, a book with
// nothing in it, and rows on the page. The order matters: a failure must
// never fall through to the blank page, and a filter that hides every row is
// not an empty book.

test('a load with no rows yet is the loading state', () => {
  assert.equal(
    ledgerSurface({
      isLoading: true,
      hasError: false,
      displayedCount: 0,
      bookCount: 0,
    }),
    'loading',
  )
})

test('a failed fetch is the unreachable state', () => {
  assert.equal(
    ledgerSurface({
      isLoading: false,
      hasError: true,
      displayedCount: 0,
      bookCount: 0,
    }),
    'unreachable',
  )
})

test('a failed fetch is never the empty state', () => {
  assert.equal(
    ledgerSurface({
      isLoading: true,
      hasError: true,
      displayedCount: 0,
      bookCount: 0,
    }),
    'unreachable',
  )
})

test('a book with rows and no displayed row is the no-matches state', () => {
  assert.equal(
    ledgerSurface({
      isLoading: false,
      hasError: false,
      displayedCount: 0,
      bookCount: 3,
    }),
    'no-matches',
  )
})

test('a book with nothing in it is the empty state', () => {
  assert.equal(
    ledgerSurface({
      isLoading: false,
      hasError: false,
      displayedCount: 0,
      bookCount: 0,
    }),
    'empty',
  )
})

test('a ledger with displayed rows is ready', () => {
  assert.equal(
    ledgerSurface({
      isLoading: false,
      hasError: false,
      displayedCount: 2,
      bookCount: 3,
    }),
    'ready',
  )
})
