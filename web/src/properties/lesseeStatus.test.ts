import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PropertyLessee } from '../lib/domain.ts'
import {
  leasePeriodLabel,
  lesseeDetailLines,
  lesseeStatus,
  lesseesForScope,
  splitLesseesByStatus,
} from './lesseeStatus.ts'

function lessee(overrides: Partial<PropertyLessee> = {}): PropertyLessee {
  return {
    id: 'lessee-one',
    propertyId: 'property-one',
    unitId: null,
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '+63 917 555 0100',
    previousAddress: '12 Old Road',
    leaseStart: '2026-01-01',
    leaseEnd: null,
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
    ...overrides,
  }
}

// Current/future/past is derived from the stored calendar strings against the
// browser's local today; no UTC instant ever enters the comparison.

test('a lease starting today is current', () => {
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-03-15', leaseEnd: null }),
      '2026-03-15',
    ),
    'current',
  )
})

test('a lease ending today is current', () => {
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-01-01', leaseEnd: '2026-03-15' }),
      '2026-03-15',
    ),
    'current',
  )
})

test('an open-ended lease that started before today stays current', () => {
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-01-01', leaseEnd: null }),
      '2026-03-15',
    ),
    'current',
  )
})

test('a lease one day before today is current and one day after today is future', () => {
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-03-14', leaseEnd: null }),
      '2026-03-15',
    ),
    'current',
  )
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-03-16', leaseEnd: null }),
      '2026-03-15',
    ),
    'future',
  )
})

test('a lease ending one day before today is past and one day after is current', () => {
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-01-01', leaseEnd: '2026-03-14' }),
      '2026-03-15',
    ),
    'past',
  )
  assert.equal(
    lesseeStatus(
      lessee({ leaseStart: '2026-01-01', leaseEnd: '2026-03-16' }),
      '2026-03-15',
    ),
    'current',
  )
})

test('splits multiple lessees into current-first and lease history at the boundaries', () => {
  const current = lessee({ id: 'current', leaseStart: '2026-03-15' })
  const currentEndingToday = lessee({
    id: 'ending-today',
    leaseStart: '2026-01-01',
    leaseEnd: '2026-03-15',
  })
  const past = lessee({
    id: 'past',
    leaseStart: '2025-01-01',
    leaseEnd: '2026-03-14',
  })
  const future = lessee({ id: 'future', leaseStart: '2026-03-16' })

  assert.deepEqual(
    splitLesseesByStatus(
      [past, current, future, currentEndingToday],
      '2026-03-15',
    ),
    {
      current: [current, currentEndingToday],
      history: [past, future],
    },
  )
})

test('derives the same status whichever local timezone the browser reports', () => {
  const original = process.env.TZ
  try {
    for (const zone of ['Pacific/Honolulu', 'Pacific/Kiritimati']) {
      process.env.TZ = zone
      assert.equal(
        lesseeStatus(
          lessee({ leaseStart: '2026-03-01', leaseEnd: '2026-03-01' }),
          '2026-03-01',
        ),
        'current',
      )
      assert.equal(
        lesseeStatus(
          lessee({ leaseStart: '2026-03-02', leaseEnd: null }),
          '2026-03-01',
        ),
        'future',
      )
      assert.equal(
        lesseeStatus(
          lessee({ leaseStart: '2026-02-28', leaseEnd: '2026-02-28' }),
          '2026-03-01',
        ),
        'past',
      )
    }
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
})

test('filters lessees to one property and unit scope', () => {
  const propertyLevel = lessee({ id: 'property-level' })
  const unitOne = lessee({ id: 'unit-one', unitId: 'unit-1' })
  const unitTwo = lessee({ id: 'unit-two', unitId: 'unit-2' })
  const otherProperty = lessee({
    id: 'other-property',
    propertyId: 'property-two',
  })
  const all = [propertyLevel, unitOne, unitTwo, otherProperty]

  assert.deepEqual(
    lesseesForScope(all, 'property-one', null).map((row) => row.id),
    ['property-level'],
  )
  assert.deepEqual(
    lesseesForScope(all, 'property-one', 'unit-1').map((row) => row.id),
    ['unit-one'],
  )
  assert.deepEqual(
    lesseesForScope(all, 'property-two', null).map((row) => row.id),
    ['other-property'],
  )
})

test('formats a lease period with its open end named honestly', () => {
  assert.equal(
    leasePeriodLabel({ leaseStart: '2026-01-01', leaseEnd: null }),
    '2026-01-01 – open-ended',
  )
  assert.equal(
    leasePeriodLabel({ leaseStart: '2026-01-01', leaseEnd: '2026-12-31' }),
    '2026-01-01 – 2026-12-31',
  )
})

test('omits blank optional contact and previous-address details from display lines', () => {
  assert.deepEqual(lesseeDetailLines(lessee()), [
    { label: 'ID type', value: 'Passport' },
    { label: 'ID number', value: 'P1234567A' },
    { label: 'Contact number', value: '+63 917 555 0100' },
    { label: 'Previous address', value: '12 Old Road' },
    { label: 'Lease period', value: '2026-01-01 – open-ended' },
  ])

  assert.deepEqual(
    lesseeDetailLines(
      lessee({
        contactNumber: null,
        previousAddress: '   ',
        leaseStart: '2026-01-01',
        leaseEnd: '2026-12-31',
      }),
    ),
    [
      { label: 'ID type', value: 'Passport' },
      { label: 'ID number', value: 'P1234567A' },
      { label: 'Lease period', value: '2026-01-01 – 2026-12-31' },
    ],
  )
})
