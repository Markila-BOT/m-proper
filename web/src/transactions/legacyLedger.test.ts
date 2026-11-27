import assert from 'node:assert/strict'
import { test } from 'node:test'

import { canDiscardLegacyLedger, readLegacyLedger } from './legacyLedger.ts'

// The old browser ledger is read exactly once, on the ledger's first
// server-backed load. Four truths are possible: no key at all, a key holding
// nothing, a key holding readable entries, and a key holding something the
// reader cannot trust. The last must never be half-read: one bad row makes
// the whole payload unreadable.

const legacyEntry = {
  id: 'legacy-entry-one',
  date: '2026-03-01',
  description: 'March rent',
  category: 'Rent',
  amount: 1450.5,
  type: 'income',
  property: 'property-one',
} as const

test('an absent key reads as absent', () => {
  assert.deepEqual(readLegacyLedger(null), { kind: 'absent' })
})

test('a key holding no entries reads as empty', () => {
  assert.deepEqual(readLegacyLedger('[]'), { kind: 'empty' })
})

test('a readable payload yields its entries', () => {
  const secondEntry = { ...legacyEntry, id: 'legacy-entry-two' }

  assert.deepEqual(
    readLegacyLedger(JSON.stringify([legacyEntry, secondEntry])),
    {
      kind: 'readable',
      entries: [legacyEntry, secondEntry],
    },
  )
})

test('unparseable JSON reads as malformed', () => {
  assert.deepEqual(readLegacyLedger('{"not": "an array"'), {
    kind: 'malformed',
  })
})

test('a payload that is not an array reads as malformed', () => {
  assert.deepEqual(readLegacyLedger('{"entries": []}'), { kind: 'malformed' })
})

test('one unreadable row makes the whole payload malformed', () => {
  const brokenEntry = { ...legacyEntry, amount: 'not a number' }

  assert.deepEqual(
    readLegacyLedger(JSON.stringify([legacyEntry, brokenEntry])),
    {
      kind: 'malformed',
    },
  )
})

// The old key may only be cleared for the two honest reasons: an export the
// landlord completed, or an explicit confirmation to continue without one.
// Everything else — a cancel included — leaves the entries alone.

test('nothing is discarded without an export or a confirmation', () => {
  assert.equal(canDiscardLegacyLedger(null), false)
})

test('a completed export allows the discard', () => {
  assert.equal(canDiscardLegacyLedger('exported'), true)
})

test('an explicit confirmation allows the discard', () => {
  assert.equal(canDiscardLegacyLedger('confirmed'), true)
})
