import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '../../../db/schema.ts'
import {
  findOwnedOccurrenceQuery,
  listOwnedOccurrencesQuery,
  planOccurrenceUpdate,
  toPaymentOccurrence,
  updateOwnedOccurrenceQuery,
  validateUpdateOccurrence,
} from './payment-occurrences.ts'
import type { PaymentOccurrenceRow } from './payment-occurrences.ts'

// Occurrence validation: the expected amount, the closed status enum, the paid
// date, the paid amount, and the ledger link are each optional, but an update
// must carry at least one. The request's `today` rides along for the defaults.

const OWNER = { userId: '0f8fad5b-d9cb-469f-a165-70867728950e' }
const OCCURRENCE_ID = 'd4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f70'
const REMINDER_ID = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
const TODAY = '2026-12-13'

function assertRejected(
  result: ReturnType<typeof validateUpdateOccurrence>,
  pattern: RegExp,
) {
  assert.equal(result.ok, false)
  assert.ok(!result.ok)
  assert.equal(result.status, 400)
  assert.match(result.message, pattern)
}

test('accepts a paid transition with an actual amount and date', () => {
  const result = validateUpdateOccurrence(
    {
      status: 'paid',
      paidDate: '2026-03-16',
      paidAmount: 4725,
    },
    TODAY,
  )

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    status: 'paid',
    paidDate: '2026-03-16',
    paidAmount: 4725,
    today: TODAY,
  })
})

test('accepts a per-occurrence expected amount', () => {
  const result = validateUpdateOccurrence({ expectedAmount: 5200 }, TODAY)

  assert.ok(result.ok)
  assert.deepEqual(result.value, { expectedAmount: 5200, today: TODAY })
})

for (const status of ['pending', 'paid', 'skipped']) {
  test(`accepts the ${status} status`, () => {
    const result = validateUpdateOccurrence({ status }, TODAY)

    assert.ok(result.ok)
    assert.equal(result.value.status, status)
  })
}

for (const status of ['overdue', 'PAID', '', 42, null]) {
  test(`rejects the status ${JSON.stringify(status)}`, () => {
    assertRejected(
      validateUpdateOccurrence({ status }, TODAY),
      /Invalid status/,
    )
  })
}

for (const expectedAmount of [0, 0.01, 4500, 5200.55]) {
  test(`accepts the expected amount ${expectedAmount}`, () => {
    assert.ok(validateUpdateOccurrence({ expectedAmount }, TODAY).ok)
  })
}

for (const expectedAmount of [-1, 1.005, '4500', Number.NaN, null]) {
  test(`rejects the expected amount ${String(expectedAmount)}`, () => {
    assertRejected(
      validateUpdateOccurrence({ expectedAmount }, TODAY),
      /Invalid expected amount/,
    )
  })
}

for (const paidAmount of [0, 4725.5]) {
  test(`accepts the paid amount ${paidAmount}`, () => {
    assert.ok(validateUpdateOccurrence({ paidAmount }, TODAY).ok)
  })
}

for (const paidAmount of [-1, 1.005, '4725']) {
  test(`rejects the paid amount ${String(paidAmount)}`, () => {
    assertRejected(
      validateUpdateOccurrence({ paidAmount }, TODAY),
      /Invalid paid amount/,
    )
  })
}

test('accepts clearing the paid amount and date', () => {
  const result = validateUpdateOccurrence(
    { paidAmount: null, paidDate: null },
    TODAY,
  )

  assert.ok(result.ok)
  assert.equal(result.value.paidAmount, null)
  assert.equal(result.value.paidDate, null)
})

for (const paidDate of ['2026-02-30', '2026-13-01', '16/03/2026', 42]) {
  test(`rejects the paid date ${JSON.stringify(paidDate)}`, () => {
    assertRejected(
      validateUpdateOccurrence({ paidDate }, TODAY),
      /Invalid paid date/,
    )
  })
}

test('keeps a ledger link trimmed and reads a blank one as none', () => {
  const linked = validateUpdateOccurrence(
    { linkedTransactionId: '  c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f  ' },
    TODAY,
  )
  const blank = validateUpdateOccurrence({ linkedTransactionId: '   ' }, TODAY)

  assert.ok(linked.ok)
  assert.equal(
    linked.value.linkedTransactionId,
    'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f',
  )
  assert.ok(blank.ok)
  assert.equal(blank.value.linkedTransactionId, null)
})

for (const linkedTransactionId of [42, {}, []]) {
  test(`rejects the ledger link ${JSON.stringify(linkedTransactionId)}`, () => {
    assertRejected(
      validateUpdateOccurrence({ linkedTransactionId }, TODAY),
      /Invalid linked transaction ID/,
    )
  })
}

test('prefers the request today over the server-date argument', () => {
  const result = validateUpdateOccurrence(
    { status: 'paid', today: '2027-01-05' },
    TODAY,
  )

  assert.ok(result.ok)
  assert.equal(result.value.today, '2027-01-05')
})

test('rejects an invalid request today', () => {
  assertRejected(
    validateUpdateOccurrence({ status: 'paid', today: '2027-02-30' }, TODAY),
    /Invalid today/,
  )
})

for (const body of [{}, { today: TODAY }, null, []]) {
  test(`rejects an empty update: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateUpdateOccurrence(body, TODAY),
      /at least one occurrence field/i,
    )
  })
}

test('rejects an unknown status before any other field', () => {
  assertRejected(
    validateUpdateOccurrence({ status: 'settled', expectedAmount: -1 }, TODAY),
    /Invalid status/,
  )
})

// The wire shape: no owner in either convention, amounts as JSON numbers.

function row(
  overrides: Partial<PaymentOccurrenceRow> = {},
): PaymentOccurrenceRow {
  return {
    id: OCCURRENCE_ID,
    reminderId: REMINDER_ID,
    dueDate: '2026-03-15',
    expectedAmount: '4500.00',
    status: 'pending',
    paidDate: null,
    paidAmount: null,
    linkedTransactionId: null,
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    updatedAt: new Date('2026-11-26T10:00:00.000Z'),
    ...overrides,
  }
}

// The transition rules: paid is durable, a payment takes the expected amount
// as its default, and the paid fields belong to a paid occurrence only.

function planned(
  overrides: Partial<PaymentOccurrenceRow>,
  changes: Parameters<typeof planOccurrenceUpdate>[1],
) {
  const result = planOccurrenceUpdate(row(overrides), changes)

  assert.ok(result.ok)

  return result.changes
}

function refused(
  overrides: Partial<PaymentOccurrenceRow>,
  changes: Parameters<typeof planOccurrenceUpdate>[1],
  pattern: RegExp,
) {
  const result = planOccurrenceUpdate(row(overrides), changes)

  assert.ok(!result.ok)
  assert.equal(result.status, 400)
  assert.match(result.message, pattern)
}

function paidRow(overrides: Partial<PaymentOccurrenceRow> = {}) {
  return {
    status: 'paid',
    paidDate: '2026-03-16',
    paidAmount: '4725.00',
    ...overrides,
  }
}

test('defaults a new payment to the stored expected amount', () => {
  const changes = planned({}, { status: 'paid', paidDate: '2026-03-16' })

  assert.equal(changes.status, 'paid')
  assert.equal(changes.paidAmount, 4500)
  assert.equal(changes.paidDate, '2026-03-16')
})

test('defaults a new payment to the expected amount in the same body', () => {
  const changes = planned(
    {},
    { status: 'paid', paidDate: '2026-03-16', expectedAmount: 5200 },
  )

  assert.equal(changes.paidAmount, 5200)
})

test('keeps an explicit paid amount', () => {
  const changes = planned(
    {},
    { status: 'paid', paidDate: '2026-03-16', paidAmount: 4725 },
  )

  assert.equal(changes.paidAmount, 4725)
})

test('rejects returning a paid occurrence to pending', () => {
  refused(paidRow(), { status: 'pending' }, /paid/i)
})

test('rejects returning a paid occurrence to skipped', () => {
  refused(paidRow(), { status: 'skipped' }, /paid/i)
})

test('requires a paid date when marking an occurrence paid', () => {
  refused({}, { status: 'paid' }, /paid date/i)
  refused({}, { status: 'paid', paidDate: null }, /paid date/i)
})

test('clears the paid fields when a pending occurrence is skipped', () => {
  const changes = planned({}, { status: 'skipped' })

  assert.equal(changes.status, 'skipped')
  assert.equal(changes.paidDate, null)
  assert.equal(changes.paidAmount, null)
  assert.equal(changes.linkedTransactionId, null)
})

test('clears the paid fields and ledger link when a skipped occurrence returns to pending', () => {
  const changes = planned(
    {
      status: 'skipped',
      linkedTransactionId: 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f',
    },
    { status: 'pending' },
  )

  assert.equal(changes.status, 'pending')
  assert.equal(changes.paidDate, null)
  assert.equal(changes.paidAmount, null)
  assert.equal(changes.linkedTransactionId, null)
})

test('rejects paid fields on an occurrence that is not paid', () => {
  refused({}, { paidAmount: 4725 }, /paid/i)
  refused(
    {},
    { linkedTransactionId: 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f' },
    /paid/i,
  )
})

test('corrects the paid amount and ledger link of a paid occurrence', () => {
  const changes = planned(paidRow(), {
    paidAmount: 4800,
    linkedTransactionId: 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f',
  })

  assert.equal(changes.paidAmount, 4800)
  assert.equal(
    changes.linkedTransactionId,
    'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f',
  )
})

test('edits the expected amount of a paid occurrence without touching the payment', () => {
  const changes = planned(paidRow(), { expectedAmount: 5200 })

  assert.equal(changes.expectedAmount, 5200)
  assert.equal(changes.paidAmount, undefined)
})

test('maps a pending row to the wire occurrence', () => {
  assert.deepEqual(toPaymentOccurrence(row()), {
    id: OCCURRENCE_ID,
    reminderId: REMINDER_ID,
    dueDate: '2026-03-15',
    expectedAmount: 4500,
    status: 'pending',
    paidDate: null,
    paidAmount: null,
    linkedTransactionId: null,
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T10:00:00.000Z',
  })
})

test('maps a paid row with its actual amount and ledger link', () => {
  const wire = toPaymentOccurrence(
    row({
      status: 'paid',
      paidDate: '2026-03-16',
      paidAmount: '4725.50',
      linkedTransactionId: 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f',
    }),
  )

  assert.equal(wire.status, 'paid')
  assert.equal(wire.paidDate, '2026-03-16')
  assert.equal(wire.paidAmount, 4725.5)
  assert.equal(wire.linkedTransactionId, 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f')
})

test('serialises no owner field', () => {
  const wire = toPaymentOccurrence(row()) as unknown as Record<string, unknown>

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

test('the history query scopes to the owner and orders by due date', () => {
  const { sql, params } = listOwnedOccurrencesQuery(
    db,
    REMINDER_ID,
    OWNER.userId,
  ).toSQL()
  const one = oneLine(sql)

  assert.match(one, /from "payment_occurrences"/)
  assert.match(
    one,
    /"payment_occurrences"\."reminder_id" = \$1 and "payment_occurrences"\."owner_id" = \$2/,
  )
  assert.match(one, /order by "payment_occurrences"\."due_date" asc/)
  assert.deepEqual(params, [REMINDER_ID, OWNER.userId])
})

test('the find query matches the id and the owner together', () => {
  const { sql, params } = findOwnedOccurrenceQuery(
    db,
    OCCURRENCE_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(
    oneLine(sql),
    /"payment_occurrences"\."id" = \$1 and "payment_occurrences"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [OCCURRENCE_ID, OWNER.userId, 1])
})

test('the update matches the id and the owner and stamps the edit', () => {
  const { sql, params } = updateOwnedOccurrenceQuery(
    db,
    OCCURRENCE_ID,
    OWNER.userId,
    {
      status: 'paid',
      paidDate: '2026-03-16',
      paidAmount: 4725.5,
    },
  ).toSQL()

  assert.match(
    oneLine(sql),
    /^update "payment_occurrences" set "status" = \$1, "paid_date" = \$2, "paid_amount" = \$3/,
  )
  assert.match(
    oneLine(sql),
    /"payment_occurrences"\."id" = \$5 and "payment_occurrences"\."owner_id" = \$6/,
  )
  assert.deepEqual(params.slice(0, 3), ['paid', '2026-03-16', '4725.50'])
  assert.equal(typeof params[3], 'string')
  assert.match(String(params[3]), /^\d{4}-\d{2}-\d{2}T/)
  assert.deepEqual(params.slice(4), [OCCURRENCE_ID, OWNER.userId])
})
