import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '../../../db/schema.ts'
import {
  deleteOwnedPaymentReminderQuery,
  findOwnedPaymentReminderQuery,
  horizonEnd,
  insertOccurrencesQuery,
  insertOwnedPaymentReminderQuery,
  listOwnedPaymentRemindersQuery,
  nextOccurrenceDates,
  planRegeneration,
  toPaymentReminder,
  updateOwnedPaymentReminderQuery,
  validateCreatePaymentReminder,
  validateUpdatePaymentReminder,
} from './payment-reminders.ts'
import type { PaymentReminderRow } from './payment-reminders.ts'

// Reminder validation: the owned property and label, the closed recurrence
// enum, real calendar dates with end >= start, a due day 1-31, a non-negative
// two-decimal default amount, optional notes, and the request's `today` (the
// web sends its local date; the argument is the server-date default).

const OWNER = { userId: '0f8fad5b-d9cb-469f-a165-70867728950e' }
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const LABEL_ID = '8a1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const REMINDER_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
const TODAY = '2026-12-13'

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    propertyId: PROPERTY_ID,
    labelId: LABEL_ID,
    frequency: 'quarterly',
    startDate: '2026-02-15',
    dueDay: 15,
    defaultAmount: 4500,
    ...overrides,
  }
}

function assertRejected(
  result:
    | ReturnType<typeof validateCreatePaymentReminder>
    | ReturnType<typeof validateUpdatePaymentReminder>,
  status: 400 | 404,
  pattern: RegExp,
) {
  assert.equal(result.ok, false)
  assert.ok(!result.ok)
  assert.equal(result.status, status)
  assert.match(result.message, pattern)
}

test('accepts a valid create and derives the owner and today', () => {
  const result = validateCreatePaymentReminder(validBody(), OWNER, TODAY)

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    labelId: LABEL_ID,
    frequency: 'quarterly',
    startDate: '2026-02-15',
    endDate: null,
    dueDay: 15,
    defaultAmount: 4500,
    notes: null,
    today: TODAY,
  })
})

test('prefers the request today over the server-date argument', () => {
  const result = validateCreatePaymentReminder(
    validBody({ today: '2027-01-05' }),
    OWNER,
    TODAY,
  )

  assert.ok(result.ok)
  assert.equal(result.value.today, '2027-01-05')
})

test('rejects an invalid request today', () => {
  assertRejected(
    validateCreatePaymentReminder(
      validBody({ today: '2027-02-30' }),
      OWNER,
      TODAY,
    ),
    400,
    /Invalid today/,
  )
})

test('trims notes and keeps them null when absent or blank', () => {
  const withNotes = validateCreatePaymentReminder(
    validBody({ notes: '  Paid by bank transfer  ' }),
    OWNER,
    TODAY,
  )
  const blank = validateCreatePaymentReminder(
    validBody({ notes: '   ' }),
    OWNER,
    TODAY,
  )

  assert.ok(withNotes.ok)
  assert.equal(withNotes.value.notes, 'Paid by bank transfer')
  assert.ok(blank.ok)
  assert.equal(blank.value.notes, null)
})

test('reads an absent end date as null', () => {
  const result = validateCreatePaymentReminder(validBody(), OWNER, TODAY)

  assert.ok(result.ok)
  assert.equal(result.value.endDate, null)
})

for (const frequency of ['monthly', 'quarterly', 'annual', 'one_off']) {
  test(`accepts the ${frequency} frequency`, () => {
    const result = validateCreatePaymentReminder(
      validBody({ frequency }),
      OWNER,
      TODAY,
    )

    assert.ok(result.ok)
    assert.equal(result.value.frequency, frequency)
  })
}

for (const frequency of ['weekly', 'QUARTERLY', '', 42, null]) {
  test(`rejects the frequency ${JSON.stringify(frequency)}`, () => {
    assertRejected(
      validateCreatePaymentReminder(validBody({ frequency }), OWNER, TODAY),
      400,
      /Invalid frequency/,
    )
  })
}

// The property and label references are UUIDs parsed before any query; an
// unparsable one cannot name a row, so it takes the unknown/not-owned 404.

for (const propertyId of [undefined, '', '   ', 42]) {
  test(`rejects the propertyId ${JSON.stringify(propertyId)}`, () => {
    const body: Record<string, unknown> = validBody()
    if (propertyId === undefined) {
      delete body.propertyId
    } else {
      body.propertyId = propertyId
    }

    assertRejected(
      validateCreatePaymentReminder(body, OWNER, TODAY),
      400,
      /Property ID is required/,
    )
  })
}

test('rejects an unparsable propertyId as not found', () => {
  assertRejected(
    validateCreatePaymentReminder(
      validBody({ propertyId: 'not-a-uuid' }),
      OWNER,
      TODAY,
    ),
    404,
    /Property not-a-uuid not found/,
  )
})

for (const labelId of [undefined, '', '   ', 42]) {
  test(`rejects the labelId ${JSON.stringify(labelId)}`, () => {
    const body: Record<string, unknown> = validBody()
    if (labelId === undefined) {
      delete body.labelId
    } else {
      body.labelId = labelId
    }

    assertRejected(
      validateCreatePaymentReminder(body, OWNER, TODAY),
      400,
      /Payment label ID is required/,
    )
  })
}

test('rejects an unparsable labelId as not found', () => {
  assertRejected(
    validateCreatePaymentReminder(
      validBody({ labelId: 'not-a-uuid' }),
      OWNER,
      TODAY,
    ),
    404,
    /Payment label not-a-uuid not found/,
  )
})

// Calendar dates.

for (const startDate of [
  '2026-02-30',
  '2025-02-29',
  '2026-13-01',
  '15/02/2026',
]) {
  test(`rejects the start date ${startDate}`, () => {
    assertRejected(
      validateCreatePaymentReminder(validBody({ startDate }), OWNER, TODAY),
      400,
      /Invalid start date/,
    )
  })
}

test('accepts an end date on the start date', () => {
  const result = validateCreatePaymentReminder(
    validBody({ endDate: '2026-02-15' }),
    OWNER,
    TODAY,
  )

  assert.ok(result.ok)
  assert.equal(result.value.endDate, '2026-02-15')
})

test('rejects an end date before the start date', () => {
  assertRejected(
    validateCreatePaymentReminder(
      validBody({ endDate: '2026-02-14' }),
      OWNER,
      TODAY,
    ),
    400,
    /end date.*on or after the start date/i,
  )
})

test('rejects an invalid end date', () => {
  assertRejected(
    validateCreatePaymentReminder(
      validBody({ endDate: '2026-04-31' }),
      OWNER,
      TODAY,
    ),
    400,
    /Invalid end date/,
  )
})

// The due day is a whole number from 1 to 31.

for (const dueDay of [1, 15, 31]) {
  test(`accepts the due day ${dueDay}`, () => {
    assert.ok(
      validateCreatePaymentReminder(validBody({ dueDay }), OWNER, TODAY).ok,
    )
  })
}

for (const dueDay of [0, 32, -1, 1.5, '15', null]) {
  test(`rejects the due day ${JSON.stringify(dueDay)}`, () => {
    assertRejected(
      validateCreatePaymentReminder(validBody({ dueDay }), OWNER, TODAY),
      400,
      /Invalid due day/,
    )
  })
}

// The default amount is non-negative pesos with at most two decimals.

for (const defaultAmount of [0, 0.01, 4500, 5200.55]) {
  test(`accepts the default amount ${defaultAmount}`, () => {
    assert.ok(
      validateCreatePaymentReminder(validBody({ defaultAmount }), OWNER, TODAY)
        .ok,
    )
  })
}

for (const defaultAmount of [-1, -0.01, 1.005, '4500', Number.NaN, null]) {
  test(`rejects the default amount ${String(defaultAmount)}`, () => {
    assertRejected(
      validateCreatePaymentReminder(validBody({ defaultAmount }), OWNER, TODAY),
      400,
      /Invalid default amount/,
    )
  })
}

test('rejects a non-object body', () => {
  assertRejected(
    validateCreatePaymentReminder(null, OWNER, TODAY),
    400,
    /Invalid request body/,
  )
})

// Updates: recurrence fields only, at least one real change.

test('accepts an update carrying recurrence fields', () => {
  const result = validateUpdatePaymentReminder(
    {
      frequency: 'annual',
      startDate: '2027-01-31',
      endDate: null,
      dueDay: 31,
      defaultAmount: 5200,
      notes: '  Raised for 2027  ',
    },
    TODAY,
  )

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    frequency: 'annual',
    startDate: '2027-01-31',
    endDate: null,
    dueDay: 31,
    defaultAmount: 5200,
    notes: 'Raised for 2027',
    today: TODAY,
  })
})

for (const body of [{}, { today: '2027-01-01' }, { propertyId: PROPERTY_ID }]) {
  test(`rejects an empty update: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateUpdatePaymentReminder(body, TODAY),
      400,
      /at least one of frequency, startDate, endDate, dueDay, defaultAmount, or notes/i,
    )
  })
}

test('rejects an update end date before its start date', () => {
  assertRejected(
    validateUpdatePaymentReminder(
      { startDate: '2026-03-10', endDate: '2026-03-09' },
      TODAY,
    ),
    400,
    /end date.*on or after the start date/i,
  )
})

test('rejects an update with an invalid due day', () => {
  assertRejected(
    validateUpdatePaymentReminder({ dueDay: 32 }, TODAY),
    400,
    /Invalid due day/,
  )
})

// Generation (design decision 1). Every date is a local calendar string.

test("a due day clamps to the month's last day", () => {
  const dates = nextOccurrenceDates({
    frequency: 'monthly',
    startDate: '2026-01-31',
    endDate: null,
    dueDay: 31,
    today: '2026-01-01',
  })

  assert.deepEqual(dates.slice(0, 3), [
    '2026-01-31',
    '2026-02-28',
    '2026-03-31',
  ])
})

test('a quarterly reminder steps three months from the start month', () => {
  const dates = nextOccurrenceDates({
    frequency: 'quarterly',
    startDate: '2026-02-15',
    endDate: null,
    dueDay: 15,
    today: '2026-01-01',
  })

  assert.deepEqual(dates.slice(0, 4), [
    '2026-02-15',
    '2026-05-15',
    '2026-08-15',
    '2026-11-15',
  ])
})

test('an annual reminder repeats in the start month', () => {
  const dates = nextOccurrenceDates({
    frequency: 'annual',
    startDate: '2026-03-10',
    endDate: '2031-03-10',
    dueDay: 10,
    today: '2026-01-01',
  })

  assert.deepEqual(dates, [
    '2026-03-10',
    '2027-03-10',
    '2028-03-10',
    '2029-03-10',
    '2030-03-10',
    '2031-03-10',
  ])
})

test('a one-off reminder has one occurrence at its start date', () => {
  const dates = nextOccurrenceDates({
    frequency: 'one_off',
    startDate: '2026-06-30',
    endDate: null,
    dueDay: 15,
    today: '2026-01-01',
  })

  assert.deepEqual(dates, ['2026-06-30'])
})

test('an open-ended reminder stops at its ten-year horizon', () => {
  const dates = nextOccurrenceDates({
    frequency: 'monthly',
    startDate: '2026-01-15',
    endDate: null,
    dueDay: 15,
    today: TODAY,
  })

  assert.equal(horizonEnd({ today: TODAY, endDate: null }), '2036-12-13')
  assert.equal(dates.at(-1), '2036-11-15')
  assert.ok(dates.every((date) => date <= '2036-12-13'))
})

test('an end date stops generation before the horizon', () => {
  const dates = nextOccurrenceDates({
    frequency: 'quarterly',
    startDate: '2026-02-15',
    endDate: '2026-11-30',
    dueDay: 15,
    today: '2026-01-01',
  })

  assert.deepEqual(dates, [
    '2026-02-15',
    '2026-05-15',
    '2026-08-15',
    '2026-11-15',
  ])
})

test('the first occurrence is on or after a start day later than the due day', () => {
  const dates = nextOccurrenceDates({
    frequency: 'monthly',
    startDate: '2026-02-20',
    endDate: '2026-04-30',
    dueDay: 15,
    today: '2026-01-01',
  })

  assert.deepEqual(dates, ['2026-03-15', '2026-04-15'])
})

test('a start date on the due day is the first occurrence', () => {
  const dates = nextOccurrenceDates({
    frequency: 'monthly',
    startDate: '2026-02-15',
    endDate: '2026-02-15',
    dueDay: 15,
    today: '2026-01-01',
  })

  assert.deepEqual(dates, ['2026-02-15'])
})

test('a one-off beyond the horizon generates nothing', () => {
  const dates = nextOccurrenceDates({
    frequency: 'one_off',
    startDate: '2040-01-01',
    endDate: null,
    dueDay: 1,
    today: TODAY,
  })

  assert.deepEqual(dates, [])
})

test('the horizon end is the end date when one exists', () => {
  assert.equal(
    horizonEnd({ today: TODAY, endDate: '2030-06-30' }),
    '2030-06-30',
  )
})

// Regeneration (design decision 2): keep paid/skipped and past unpaid, delete
// future unpaid, insert the new rule's dates from today on, never twice.

test('regeneration preserves history and replaces future unpaid dates', () => {
  const plan = planRegeneration(
    [
      { id: 'paid-past', dueDate: '2026-01-15', status: 'paid' },
      { id: 'skipped-past', dueDate: '2026-02-15', status: 'skipped' },
      { id: 'unpaid-past', dueDate: '2026-03-15', status: 'pending' },
      { id: 'unpaid-future', dueDate: '2026-12-15', status: 'pending' },
      { id: 'unpaid-later', dueDate: '2027-01-15', status: 'pending' },
    ],
    ['2026-11-15', '2026-12-15', '2027-01-15'],
    TODAY,
  )

  assert.deepEqual(plan.deleteIds, ['unpaid-future', 'unpaid-later'])
  assert.deepEqual(plan.insertDates, ['2026-12-15', '2027-01-15'])
})

test('regeneration keeps a paid occurrence even when the new rule lands on it', () => {
  const plan = planRegeneration(
    [{ id: 'paid-future', dueDate: '2027-01-15', status: 'paid' }],
    ['2026-12-15', '2027-01-15'],
    TODAY,
  )

  assert.deepEqual(plan.deleteIds, [])
  assert.deepEqual(plan.insertDates, ['2026-12-15'])
})

test('regeneration inserts only dates from today on and never twice', () => {
  const plan = planRegeneration(
    [],
    ['2026-12-01', '2026-12-13', '2026-12-13', '2027-01-15'],
    TODAY,
  )

  assert.deepEqual(plan.deleteIds, [])
  assert.deepEqual(plan.insertDates, ['2026-12-13', '2027-01-15'])
})

test('regeneration deletes an unpaid occurrence due today', () => {
  const plan = planRegeneration(
    [{ id: 'due-today', dueDate: TODAY, status: 'pending' }],
    [],
    TODAY,
  )

  assert.deepEqual(plan.deleteIds, ['due-today'])
  assert.deepEqual(plan.insertDates, [])
})

// The wire shape: no owner in either convention, amounts as JSON numbers.

function row(overrides: Partial<PaymentReminderRow> = {}): PaymentReminderRow {
  return {
    id: REMINDER_ID,
    propertyId: PROPERTY_ID,
    propertyName: 'Accrue House',
    labelId: LABEL_ID,
    labelName: 'Realty Tax',
    frequency: 'quarterly',
    startDate: '2026-02-15',
    endDate: null,
    dueDay: 15,
    defaultAmount: '4500.00',
    notes: null,
    nextDueDate: '2026-02-15',
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    updatedAt: new Date('2026-11-26T10:00:00.000Z'),
    ...overrides,
  }
}

test('maps a row to the wire reminder with its names and horizon', () => {
  assert.deepEqual(toPaymentReminder(row(), TODAY), {
    id: REMINDER_ID,
    propertyId: PROPERTY_ID,
    propertyName: 'Accrue House',
    labelId: LABEL_ID,
    labelName: 'Realty Tax',
    frequency: 'quarterly',
    startDate: '2026-02-15',
    endDate: null,
    dueDay: 15,
    defaultAmount: 4500,
    notes: null,
    nextDueDate: '2026-02-15',
    horizonEnd: '2036-12-13',
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T10:00:00.000Z',
  })
})

test('maps the end date to the horizon and keeps a null next due date', () => {
  const wire = toPaymentReminder(
    row({ endDate: '2030-06-30', nextDueDate: null }),
    TODAY,
  )

  assert.equal(wire.horizonEnd, '2030-06-30')
  assert.equal(wire.nextDueDate, null)
})

test('serialises no owner field', () => {
  const wire = toPaymentReminder(row(), TODAY) as unknown as Record<
    string,
    unknown
  >

  assert.equal(Object.hasOwn(wire, 'ownerId'), false)
  assert.equal(Object.hasOwn(wire, 'owner_id'), false)
  assert.equal(Object.hasOwn(wire, 'owner'), false)
})

// The SQL the queries end up as. The owner predicate stays in every statement.

const client = postgres('postgres://unused:unused@127.0.0.1:1/unused', {
  prepare: false,
  max: 1,
})
const db = drizzle(client, { schema })

after(async () => {
  await client.end({ timeout: 1 })
})

function oneLine(sql: string): string {
  return sql.replace(/\s+/g, ' ').trim()
}

test('the summary list scopes to the owner and joins the names', () => {
  const { sql, params } = listOwnedPaymentRemindersQuery(
    db,
    OWNER.userId,
  ).toSQL()
  const one = oneLine(sql)

  assert.match(one, /from "payment_reminders"/)
  assert.match(one, /inner join "properties"/)
  assert.match(one, /inner join "payment_labels"/)
  assert.match(one, /where "payment_reminders"\."owner_id" = \$1/)
  assert.match(
    one,
    /select .*count\(\*\)|select .*min\("payment_occurrences"\."due_date"\)/,
  )
  assert.deepEqual(params, [OWNER.userId])
})

test('the find query matches the id and the owner together', () => {
  const { sql, params } = findOwnedPaymentReminderQuery(
    db,
    REMINDER_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(
    oneLine(sql),
    /"payment_reminders"\."id" = \$1 and "payment_reminders"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [REMINDER_ID, OWNER.userId, 1])
})

test('the insert writes the owner, property, and label together', () => {
  const { sql, params } = insertOwnedPaymentReminderQuery(db, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    labelId: LABEL_ID,
    frequency: 'quarterly',
    startDate: '2026-02-15',
    endDate: null,
    dueDay: 15,
    defaultAmount: 4500,
    notes: null,
    today: TODAY,
  }).toSQL()

  assert.match(
    oneLine(sql),
    /^insert into "payment_reminders" \("id", "owner_id", "property_id", "label_id", "frequency", "start_date", "end_date", "due_day", "default_amount", "notes", "created_at", "updated_at"\) values \(default, \$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, \$9, default, default\)/,
  )
  assert.deepEqual(params, [
    OWNER.userId,
    PROPERTY_ID,
    LABEL_ID,
    'quarterly',
    '2026-02-15',
    null,
    15,
    '4500.00',
    null,
  ])
})

test('the update matches the id and the owner and stamps the edit', () => {
  const { sql, params } = updateOwnedPaymentReminderQuery(
    db,
    REMINDER_ID,
    OWNER.userId,
    { dueDay: 20 },
  ).toSQL()

  assert.match(oneLine(sql), /^update "payment_reminders" set "due_day" = \$1/)
  assert.match(
    oneLine(sql),
    /"payment_reminders"\."id" = \$3 and "payment_reminders"\."owner_id" = \$4/,
  )
  assert.equal(typeof params[1], 'string')
  assert.match(String(params[1]), /^\d{4}-\d{2}-\d{2}T/)
  assert.deepEqual(params.slice(2), [REMINDER_ID, OWNER.userId])
})

test('the delete matches the id and the owner together', () => {
  const { sql, params } = deleteOwnedPaymentReminderQuery(
    db,
    REMINDER_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(oneLine(sql), /^delete from "payment_reminders"/)
  assert.match(
    oneLine(sql),
    /"payment_reminders"\."id" = \$1 and "payment_reminders"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [REMINDER_ID, OWNER.userId])
})

test('the occurrence insert writes the composite values and skips duplicates', () => {
  const { sql, params } = insertOccurrencesQuery(db, [
    {
      ownerId: OWNER.userId,
      reminderId: REMINDER_ID,
      dueDate: '2026-02-15',
      expectedAmount: 4500,
    },
    {
      ownerId: OWNER.userId,
      reminderId: REMINDER_ID,
      dueDate: '2026-05-15',
      expectedAmount: 4500,
    },
  ]).toSQL()
  const one = oneLine(sql)

  assert.match(oneLine(sql), /^insert into "payment_occurrences"/)
  assert.match(one, /on conflict \("reminder_id","due_date"\) do nothing/)
  assert.deepEqual(params, [
    OWNER.userId,
    REMINDER_ID,
    '2026-02-15',
    '4500.00',
    'pending',
    OWNER.userId,
    REMINDER_ID,
    '2026-05-15',
    '4500.00',
    'pending',
  ])
})
