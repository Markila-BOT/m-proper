import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '../../../db/schema.ts'
import {
  deleteOwnedPaymentLabelQuery,
  findOwnedPaymentLabelQuery,
  insertOwnedPaymentLabelQuery,
  labelHoldersQuery,
  listOwnedPaymentLabelsQuery,
  paymentLabelInUseMessage,
  toPaymentLabel,
  updateOwnedPaymentLabelQuery,
  validateCreatePaymentLabel,
  validateUpdatePaymentLabel,
} from './payment-labels.ts'
import type { PaymentLabelRow } from './payment-labels.ts'

// Label validation: a trimmed, non-empty name on create; an optional category
// that is a trimmed string or null; an update carries at least one field. The
// owner only ever comes from the verified identity.

const OWNER = { userId: '0f8fad5b-d9cb-469f-a165-70867728950e' }
const LABEL_ID = '8a1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'

function validBody(overrides: Record<string, unknown> = {}) {
  return { name: 'Realty Tax', category: 'Property Taxes', ...overrides }
}

function assertRejected(
  result:
    | ReturnType<typeof validateCreatePaymentLabel>
    | ReturnType<typeof validateUpdatePaymentLabel>,
  pattern: RegExp,
) {
  assert.equal(result.ok, false)
  assert.ok(!result.ok)
  assert.equal(result.status, 400)
  assert.match(result.message, pattern)
}

test('accepts a valid create and derives the owner from the identity', () => {
  const result = validateCreatePaymentLabel(validBody(), OWNER)

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    name: 'Realty Tax',
    category: 'Property Taxes',
    ownerId: OWNER.userId,
  })
})

test('trims the name and category', () => {
  const result = validateCreatePaymentLabel(
    { name: '  Realty Tax  ', category: '\tProperty Taxes\n' },
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.name, 'Realty Tax')
  assert.equal(result.value.category, 'Property Taxes')
})

for (const body of [
  {},
  { name: '' },
  { name: '   ' },
  { name: 42 },
  null,
  [],
]) {
  test(`rejects a create without a usable name: ${JSON.stringify(body)}`, () => {
    assertRejected(validateCreatePaymentLabel(body, OWNER), /name is required/i)
  })
}

for (const category of [undefined, null, '']) {
  test(`reads the category ${JSON.stringify(category)} as unmapped`, () => {
    const body: Record<string, unknown> = validBody()
    if (category === undefined) {
      delete body.category
    } else {
      body.category = category
    }

    const result = validateCreatePaymentLabel(body, OWNER)

    assert.ok(result.ok)
    assert.equal(result.value.category, null)
  })
}

for (const category of [42, {}, []]) {
  test(`rejects the category ${JSON.stringify(category)}`, () => {
    assertRejected(
      validateCreatePaymentLabel(validBody({ category }), OWNER),
      /Invalid category/,
    )
  })
}

test('ignores every owner shape in the body', () => {
  const result = validateCreatePaymentLabel(
    validBody({ ownerId: 'other', owner_id: 'other', owner: 'other' }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.ownerId, OWNER.userId)
})

// Updates are partial but never empty.

test('accepts an update with only a name', () => {
  const result = validateUpdatePaymentLabel({ name: ' Realty Tax ' })

  assert.ok(result.ok)
  assert.deepEqual(result.value, { name: 'Realty Tax' })
})

test('accepts an update with only a category, including clearing it', () => {
  const mapped = validateUpdatePaymentLabel({ category: 'Property Taxes' })
  const cleared = validateUpdatePaymentLabel({ category: null })

  assert.ok(mapped.ok)
  assert.deepEqual(mapped.value, { category: 'Property Taxes' })
  assert.ok(cleared.ok)
  assert.deepEqual(cleared.value, { category: null })
})

test('reads a blank update category as unmapped', () => {
  const result = validateUpdatePaymentLabel({ category: '   ' })

  assert.ok(result.ok)
  assert.deepEqual(result.value, { category: null })
})

for (const body of [{}, { today: '2026-12-13' }, null, []]) {
  test(`rejects an empty update: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateUpdatePaymentLabel(body),
      /at least one of name or category/i,
    )
  })
}

for (const name of ['', '   ', 42]) {
  test(`rejects the update name ${JSON.stringify(name)}`, () => {
    assertRejected(validateUpdatePaymentLabel({ name }), /name is required/i)
  })
}

test('rejects an invalid update category', () => {
  assertRejected(
    validateUpdatePaymentLabel({ category: 42 }),
    /Invalid category/,
  )
})

// The wire shape: no owner in either convention.

function row(overrides: Partial<PaymentLabelRow> = {}): PaymentLabelRow {
  return {
    id: LABEL_ID,
    name: 'Realty Tax',
    category: 'Property Taxes',
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    updatedAt: new Date('2026-11-26T10:00:00.000Z'),
    ...overrides,
  }
}

test('maps a row to the wire label', () => {
  assert.deepEqual(toPaymentLabel(row()), {
    id: LABEL_ID,
    name: 'Realty Tax',
    category: 'Property Taxes',
    usageCount: 0,
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T10:00:00.000Z',
  })
})

test('keeps an unmapped category null and its usage count', () => {
  const wire = toPaymentLabel(row({ category: null }), 3)

  assert.equal(wire.category, null)
  assert.equal(wire.usageCount, 3)
})

test('serialises no owner field', () => {
  const wire = toPaymentLabel(row()) as unknown as Record<string, unknown>

  assert.equal(Object.hasOwn(wire, 'ownerId'), false)
  assert.equal(Object.hasOwn(wire, 'owner_id'), false)
  assert.equal(Object.hasOwn(wire, 'owner'), false)
})

// The 409 message names the reminders holding the label.

test('names the holding reminders in the 409 message', () => {
  const message = paymentLabelInUseMessage('Realty Tax', [
    { reminderId: 'r1', propertyName: 'Accrue House', startDate: '2026-02-15' },
    {
      reminderId: 'r2',
      propertyName: 'Riverside Duplex',
      startDate: '2027-01-10',
    },
  ])

  assert.match(message, /"Realty Tax"/)
  assert.match(message, /"Accrue House" \(2026-02-15\)/)
  assert.match(message, /"Riverside Duplex" \(2027-01-10\)/)
})

// The SQL the queries end up as. The owner predicate stays in every statement:
// the connection is the table owner, so RLS is not the control (ADR-0008).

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

test('the list query scopes to the owner and counts its reminders', () => {
  const { sql, params } = listOwnedPaymentLabelsQuery(db, OWNER.userId).toSQL()
  const one = oneLine(sql)

  assert.match(one, /count\("payment_reminders"\."id"\)::int/)
  assert.match(one, /from "payment_labels"/)
  assert.match(one, /where "payment_labels"\."owner_id" = \$1/)
  assert.match(one, /order by "payment_labels"\."name" asc/)
  assert.deepEqual(params, [OWNER.userId])
})

test('the list query selects no owner column', () => {
  const { sql } = listOwnedPaymentLabelsQuery(db, OWNER.userId).toSQL()
  const selectList = sql.slice(
    sql.indexOf('select ') + 7,
    sql.indexOf(' from '),
  )

  assert.doesNotMatch(selectList, /"payment_labels"\."owner_id"/)
})

test('the insert query writes the verified owner and the values', () => {
  const { sql, params } = insertOwnedPaymentLabelQuery(db, {
    name: 'Realty Tax',
    category: 'Property Taxes',
    ownerId: OWNER.userId,
  }).toSQL()

  assert.match(
    oneLine(sql),
    /^insert into "payment_labels" \("id", "owner_id", "name", "category", "created_at", "updated_at"\) values \(default, \$1, \$2, \$3, default, default\)/,
  )
  assert.deepEqual(params, [OWNER.userId, 'Realty Tax', 'Property Taxes'])
})

test('the update query matches the id and the owner together', () => {
  const { sql, params } = updateOwnedPaymentLabelQuery(
    db,
    LABEL_ID,
    OWNER.userId,
    { name: 'Realty Tax 2027' },
  ).toSQL()

  assert.match(oneLine(sql), /^update "payment_labels" set "name" = \$1/)
  assert.match(
    oneLine(sql),
    /"payment_labels"\."id" = \$3 and "payment_labels"\."owner_id" = \$4/,
  )
  assert.equal(typeof params[1], 'string')
  assert.deepEqual(
    [params[0], params[2], params[3]],
    ['Realty Tax 2027', LABEL_ID, OWNER.userId],
  )
})

test('the find query matches the id and the owner together', () => {
  const { sql, params } = findOwnedPaymentLabelQuery(
    db,
    LABEL_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(
    oneLine(sql),
    /"payment_labels"\."id" = \$1 and "payment_labels"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [LABEL_ID, OWNER.userId, 1])
})

test('the delete query matches the id and the owner together', () => {
  const { sql, params } = deleteOwnedPaymentLabelQuery(
    db,
    LABEL_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(oneLine(sql), /^delete from "payment_labels"/)
  assert.match(
    oneLine(sql),
    /"payment_labels"\."id" = \$1 and "payment_labels"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [LABEL_ID, OWNER.userId])
})

test('the holders query joins the owner properties and scopes the label', () => {
  const { sql, params } = labelHoldersQuery(db, LABEL_ID, OWNER.userId).toSQL()
  const one = oneLine(sql)

  assert.match(one, /from "payment_reminders"/)
  assert.match(one, /inner join "properties"/)
  assert.match(
    one,
    /"payment_reminders"\."label_id" = \$1 and "payment_reminders"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [LABEL_ID, OWNER.userId])
})
