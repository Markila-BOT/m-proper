import assert from 'node:assert/strict'
import { test } from 'node:test'

import { ApiError } from '../lib/api-client.ts'
import {
  createFailureNotice,
  deleteFailureNotice,
  restoreFailureNotice,
  restoreFailureReason,
} from './failures.ts'

// Every failed ledger action is named in the app's own voice: the unreachable
// server is one failure, the server refusing the write another, and a restore
// whose property was deleted is its own case — the cascade took the entry
// with it, so no retry can bring it back.

const unreachable = () => new TypeError('Failed to fetch')

test('a restore waits on a missing property as the property-deleted case', () => {
  assert.equal(
    restoreFailureReason(new ApiError('Property not found', 404)),
    'property-deleted',
  )
})

test('a restore cut off from the server is unreachable', () => {
  assert.equal(restoreFailureReason(unreachable()), 'unreachable')
  assert.equal(
    restoreFailureReason(new ApiError('Database unavailable', 503)),
    'unreachable',
  )
})

test('a restore the server refuses is a plain rejection', () => {
  assert.equal(
    restoreFailureReason(new ApiError('Invalid request', 400)),
    'rejected',
  )
})

test('a restore failure after the property was deleted names that case', () => {
  const notice = restoreFailureNotice(new ApiError('Property not found', 404))

  assert.match(notice, /property/i)
  assert.match(notice, /deleted/i)
})

test('a restore failure with the server unreachable names the recovery', () => {
  const notice = restoreFailureNotice(unreachable())

  assert.match(notice, /unreachable/i)
  assert.match(notice, /try again/i)
})

test('a failed create says the line was not recorded but kept', () => {
  const notice = createFailureNotice(unreachable())

  assert.match(notice, /not recorded/i)
  assert.match(notice, /still here/i)
  assert.match(notice, /try again/i)
})

test('a failed delete says the entry is still in the book', () => {
  const notice = deleteFailureNotice(new ApiError('Internal server error', 500))

  assert.match(notice, /not deleted/i)
  assert.match(notice, /still in the book/i)
})
