import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  calendarDayOfMonth,
  deriveDueReading,
  dueCellPresentation,
  ordinalDay,
} from './dueStatus.ts'

type Summary = {
  propertyId: string
  labelName: string
  nextDueDate: string | null
}

function reminder(overrides: Partial<Summary> = {}): Summary {
  return {
    propertyId: 'property-one',
    labelName: 'Rent',
    nextDueDate: '2026-06-15',
    ...overrides,
  }
}

test('a property with a future pending reminder shows its nearest due day and label', () => {
  assert.deepEqual(
    deriveDueReading([reminder()], 'property-one', '2026-06-01'),
    {
      kind: 'due',
      dueDate: '2026-06-15',
      dayOfMonth: 15,
      labelName: 'Rent',
      overdueCount: 0,
    },
  )
})

test('a pending reminder due before local today marks the property delayed', () => {
  assert.deepEqual(
    deriveDueReading(
      [reminder({ nextDueDate: '2026-05-15' })],
      'property-one',
      '2026-06-01',
    ),
    {
      kind: 'delayed',
      dueDate: '2026-05-15',
      dayOfMonth: 15,
      labelName: 'Rent',
      overdueCount: 1,
    },
  )
})

test('a pending reminder due today is not delayed', () => {
  assert.deepEqual(
    deriveDueReading(
      [reminder({ nextDueDate: '2026-06-15' })],
      'property-one',
      '2026-06-15',
    ),
    {
      kind: 'due',
      dueDate: '2026-06-15',
      dayOfMonth: 15,
      labelName: 'Rent',
      overdueCount: 0,
    },
  )
})

test('multiple reminders show only the earliest pending due and a past-due count', () => {
  const reminders = [
    reminder({
      labelName: 'Realty Tax',
      nextDueDate: '2026-06-20',
    }),
    reminder({ labelName: 'Rent', nextDueDate: '2026-06-05' }),
    reminder({ labelName: 'Water', nextDueDate: '2026-07-01' }),
  ]

  assert.deepEqual(deriveDueReading(reminders, 'property-one', '2026-06-01'), {
    kind: 'due',
    dueDate: '2026-06-05',
    dayOfMonth: 5,
    labelName: 'Rent',
    overdueCount: 0,
  })
})

test('two past-due reminders mark the property delayed with a count of two', () => {
  const reminders = [
    reminder({ labelName: 'Rent', nextDueDate: '2026-05-05' }),
    reminder({ labelName: 'Realty Tax', nextDueDate: '2026-05-20' }),
    reminder({ labelName: 'Water', nextDueDate: '2026-06-20' }),
  ]

  assert.deepEqual(deriveDueReading(reminders, 'property-one', '2026-06-01'), {
    kind: 'delayed',
    dueDate: '2026-05-05',
    dayOfMonth: 5,
    labelName: 'Rent',
    overdueCount: 2,
  })
})

test('a property with no reminders has the no-reminders empty reason', () => {
  assert.deepEqual(deriveDueReading([], 'property-one', '2026-06-01'), {
    kind: 'empty',
    reason: 'no-reminders',
  })
})

test('reminders with null nextDueDate have the nothing-pending empty reason', () => {
  assert.deepEqual(
    deriveDueReading(
      [
        reminder({ labelName: 'Rent', nextDueDate: null }),
        reminder({ labelName: 'Water', nextDueDate: null }),
      ],
      'property-one',
      '2026-06-01',
    ),
    { kind: 'empty', reason: 'nothing-pending' },
  )

  assert.deepEqual(
    deriveDueReading(
      [
        reminder({ labelName: 'Rent', nextDueDate: null }),
        reminder({ labelName: 'Water', nextDueDate: '2026-06-20' }),
      ],
      'property-one',
      '2026-06-01',
    ),
    {
      kind: 'due',
      dueDate: '2026-06-20',
      dayOfMonth: 20,
      labelName: 'Water',
      overdueCount: 0,
    },
  )
})

test('another property reminder is excluded from the reading', () => {
  const reminders = [
    reminder({
      propertyId: 'property-two',
      labelName: 'Rent',
      nextDueDate: '2026-05-01',
    }),
    reminder({
      propertyId: 'property-one',
      labelName: 'Water',
      nextDueDate: '2026-06-20',
    }),
  ]

  assert.deepEqual(deriveDueReading(reminders, 'property-one', '2026-06-01'), {
    kind: 'due',
    dueDate: '2026-06-20',
    dayOfMonth: 20,
    labelName: 'Water',
    overdueCount: 0,
  })

  assert.deepEqual(
    deriveDueReading(reminders, 'property-three', '2026-06-01'),
    {
      kind: 'empty',
      reason: 'no-reminders',
    },
  )
})

test('same-date reminders tie-break deterministically by label regardless of input order', () => {
  const rent = reminder({ labelName: 'Rent', nextDueDate: '2026-06-15' })
  const tax = reminder({
    labelName: 'Realty Tax',
    nextDueDate: '2026-06-15',
  })

  const forward = deriveDueReading([rent, tax], 'property-one', '2026-06-01')
  const reversed = deriveDueReading([tax, rent], 'property-one', '2026-06-01')

  assert.deepEqual(forward, reversed)
  assert.equal(forward.kind, 'due')
  assert.equal(forward.labelName, 'Realty Tax')
})

test('day of month and overdue comparison use the stored calendar date in any timezone', () => {
  const original = process.env.TZ
  try {
    for (const zone of ['Pacific/Honolulu', 'Pacific/Kiritimati']) {
      process.env.TZ = zone
      assert.equal(calendarDayOfMonth('2026-06-01'), 1)
      assert.deepEqual(
        deriveDueReading(
          [reminder({ nextDueDate: '2026-06-01' })],
          'property-one',
          '2026-06-01',
        ),
        {
          kind: 'due',
          dueDate: '2026-06-01',
          dayOfMonth: 1,
          labelName: 'Rent',
          overdueCount: 0,
        },
      )
      assert.deepEqual(
        deriveDueReading(
          [reminder({ nextDueDate: '2026-05-31' })],
          'property-one',
          '2026-06-01',
        ),
        {
          kind: 'delayed',
          dueDate: '2026-05-31',
          dayOfMonth: 31,
          labelName: 'Rent',
          overdueCount: 1,
        },
      )
    }
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
})

test('ordinal day suffixes handle teens and tens correctly', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31, 101, 111, 112, 113].map(
      ordinalDay,
    ),
    [
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '31st',
      '101st',
      '111th',
      '112th',
      '113th',
    ],
  )
})

test('a due cell reads the day, label and formatted next date accessibly', () => {
  assert.deepEqual(
    dueCellPresentation({
      status: 'ready',
      reading: {
        kind: 'due',
        dueDate: '2026-06-15',
        dayOfMonth: 15,
        labelName: 'Rent',
        overdueCount: 0,
      },
    }),
    {
      kind: 'due',
      primary: '15th',
      secondary: 'Rent · Jun 15, 2026',
      accessibleLabel: 'Rent due on the 15th, next due Jun 15, 2026',
      title: 'Rent due on the 15th, next due Jun 15, 2026',
    },
  )
})

test('a delayed cell names the delay, day, label and missed count accessibly', () => {
  assert.deepEqual(
    dueCellPresentation({
      status: 'ready',
      reading: {
        kind: 'delayed',
        dueDate: '2026-06-05',
        dayOfMonth: 5,
        labelName: 'Rent',
        overdueCount: 2,
      },
    }),
    {
      kind: 'delayed',
      primary: '5th · Delayed',
      secondary: 'Rent · 2 missed',
      accessibleLabel:
        'Delayed: Rent due on the 5th, 2 payment reminders past due, oldest due Jun 5, 2026',
      title:
        'Delayed: Rent due on the 5th, 2 payment reminders past due, oldest due Jun 5, 2026',
    },
  )

  const singular = dueCellPresentation({
    status: 'ready',
    reading: {
      kind: 'delayed',
      dueDate: '2026-06-05',
      dayOfMonth: 5,
      labelName: 'Rent',
      overdueCount: 1,
    },
  })
  assert.equal(singular.secondary, 'Rent · 1 missed')
  assert.equal(
    singular.accessibleLabel,
    'Delayed: Rent due on the 5th, 1 payment reminder past due, oldest due Jun 5, 2026',
  )
})

test('empty cells distinguish no reminders from nothing pending, with an em dash', () => {
  assert.deepEqual(
    dueCellPresentation({
      status: 'ready',
      reading: { kind: 'empty', reason: 'no-reminders' },
    }),
    {
      kind: 'empty',
      primary: '—',
      secondary: null,
      accessibleLabel: 'No payment reminders',
      title: 'No payment reminders',
    },
  )
  assert.deepEqual(
    dueCellPresentation({
      status: 'ready',
      reading: { kind: 'empty', reason: 'nothing-pending' },
    }),
    {
      kind: 'empty',
      primary: '—',
      secondary: null,
      accessibleLabel: 'No pending payment due',
      title: 'No pending payment due',
    },
  )
})

test('loading and unavailable cells never read as empty', () => {
  assert.deepEqual(dueCellPresentation({ status: 'loading' }), {
    kind: 'loading',
    primary: 'Loading due dates…',
    secondary: null,
    accessibleLabel: 'Loading due dates…',
    title: 'Loading due dates…',
  })

  assert.deepEqual(
    dueCellPresentation({
      status: 'unavailable',
      reason: 'Payment reminders could not be loaded.',
    }),
    {
      kind: 'unavailable',
      primary: 'Due dates unavailable',
      secondary: 'Payment reminders could not be loaded.',
      accessibleLabel:
        'Due dates unavailable: Payment reminders could not be loaded.',
      title: 'Due dates unavailable: Payment reminders could not be loaded.',
    },
  )
  assert.equal(
    dueCellPresentation({ status: 'unavailable' }).secondary,
    'Payment reminders could not be loaded.',
  )
})
