import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '../../../db/schema.ts'
import {
  createdOrExisting,
  deleteOwnedTransactionQuery,
  findOwnedTransactionQuery,
  insertOwnedTransactionQuery,
  listOwnedTransactionsQuery,
  ownedPropertyExistsQuery,
  parseTransactionId,
  toTransaction,
  transactionDeletedOrNotFound,
  validateCreateTransaction,
} from './transactions.ts'
import type { TransactionRow } from './transactions.ts'

// Validation of the ledger create body: the owned property, a real calendar
// date, trimmed text, the closed type enum, a positive two-decimal amount, and
// an optional client id that is honoured only when it is a UUID. The owner only
// ever comes from the verified identity.

const OWNER = { userId: '0f8fad5b-d9cb-469f-a165-70867728950e' }
const OTHER_OWNER = '3b7d4f7c-5a1e-4d76-9a1f-2c9b8e6a4d10'
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const TRANSACTION_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    propertyId: PROPERTY_ID,
    date: '2026-03-01',
    description: 'March rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    ...overrides,
  }
}

function assertRejected(
  result: ReturnType<typeof validateCreateTransaction>,
  status: 400 | 404,
  pattern: RegExp,
) {
  assert.equal(result.ok, false)
  assert.ok(!result.ok)
  assert.equal(result.status, status)
  assert.match(result.message, pattern)
}

test('accepts a valid body and derives the owner from the identity', () => {
  const result = validateCreateTransaction(validBody(), OWNER)

  assert.equal(result.ok, true)
  assert.ok(result.ok)
  assert.equal(result.value.ownerId, OWNER.userId)
  assert.equal(result.value.propertyId, PROPERTY_ID)
  assert.equal(result.value.date, '2026-03-01')
  assert.equal(result.value.description, 'March rent')
  assert.equal(result.value.category, 'Rent')
  assert.equal(result.value.type, 'income')
  assert.equal(result.value.amount, 1450.5)
})

test('trims the description and category', () => {
  const result = validateCreateTransaction(
    validBody({ description: '  March rent  ', category: '\tRent\n' }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.description, 'March rent')
  assert.equal(result.value.category, 'Rent')
})

test('accepts an expense', () => {
  const result = validateCreateTransaction(
    validBody({ type: 'expense' }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.type, 'expense')
})

// The owned property is required. A missing field is a 400; a value that is not
// a UUID cannot name any property, so it takes the same 404 as unknown.

test('rejects a body without a propertyId', () => {
  const body = validBody()
  delete (body as Record<string, unknown>).propertyId

  assertRejected(
    validateCreateTransaction(body, OWNER),
    400,
    /Property ID is required/,
  )
})

for (const propertyId of ['', '   ', 42, null]) {
  test(`rejects the propertyId ${JSON.stringify(propertyId)}`, () => {
    assertRejected(
      validateCreateTransaction(validBody({ propertyId }), OWNER),
      400,
      /Property ID is required/,
    )
  })
}

test('rejects an unparsable propertyId as not found', () => {
  assertRejected(
    validateCreateTransaction(validBody({ propertyId: 'not-a-uuid' }), OWNER),
    404,
    /Property not-a-uuid not found/,
  )
})

// Calendar dates: the format is exact and the day must exist.

for (const date of ['2026-02-28', '2024-02-29', '2026-03-01', '2026-12-31']) {
  test(`accepts the calendar date ${date}`, () => {
    assert.ok(validateCreateTransaction(validBody({ date }), OWNER).ok)
  })
}

for (const date of [
  '2026-02-30',
  '2025-02-29',
  '2026-13-01',
  '2026-00-10',
  '2026-04-31',
  '2026-3-1',
  '01/03/2026',
  '2026-03-01T00:00:00Z',
  '',
  '   ',
  20260301,
  null,
]) {
  test(`rejects the date ${JSON.stringify(date)}`, () => {
    assertRejected(
      validateCreateTransaction(validBody({ date }), OWNER),
      400,
      /Invalid date/,
    )
  })
}

// Text fields must be non-empty after trimming.

for (const field of ['description', 'category'] as const) {
  test(`rejects a body missing ${field}`, () => {
    const body = validBody()
    delete (body as Record<string, unknown>)[field]

    assertRejected(
      validateCreateTransaction(body, OWNER),
      400,
      new RegExp(`${field} is required`, 'i'),
    )
  })

  test(`rejects a blank ${field}`, () => {
    assertRejected(
      validateCreateTransaction(validBody({ [field]: '   ' }), OWNER),
      400,
      new RegExp(`${field} is required`, 'i'),
    )
  })

  test(`rejects a non-string ${field}`, () => {
    assertRejected(
      validateCreateTransaction(validBody({ [field]: 42 }), OWNER),
      400,
      new RegExp(`${field} is required`, 'i'),
    )
  })
}

// The type is the closed ledger enum.

test('rejects a type outside income and expense', () => {
  assertRejected(
    validateCreateTransaction(validBody({ type: 'transfer' }), OWNER),
    400,
    /Invalid transaction type/,
  )
})

for (const type of ['Income', 'INCOME', '', 42, null]) {
  test(`rejects the type ${JSON.stringify(type)}`, () => {
    assertRejected(
      validateCreateTransaction(validBody({ type }), OWNER),
      400,
      /Invalid transaction type/,
    )
  })
}

// The amount is positive pesos with at most two decimals.

for (const amount of [0.01, 1, 1450.5, 1450.55, 0.1]) {
  test(`accepts the amount ${amount}`, () => {
    assert.ok(validateCreateTransaction(validBody({ amount }), OWNER).ok)
  })
}

for (const amount of [
  0,
  -1,
  -0.01,
  1450.505,
  0.001,
  1.005,
  '1450.50',
  Number.NaN,
  Number.POSITIVE_INFINITY,
  null,
  undefined,
]) {
  test(`rejects the amount ${String(amount)}`, () => {
    assertRejected(
      validateCreateTransaction(validBody({ amount }), OWNER),
      400,
      /Invalid amount/,
    )
  })
}

// The client id is honoured only when it is a UUID; otherwise the server
// assigns one. A repeated valid id is how restore works.

test('honours a canonical client id and normalises its case', () => {
  const result = validateCreateTransaction(
    validBody({ id: TRANSACTION_ID.toUpperCase() }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.id, TRANSACTION_ID)
})

test('honours a hyphenless client id', () => {
  const result = validateCreateTransaction(
    validBody({ id: TRANSACTION_ID.replaceAll('-', '') }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.id, TRANSACTION_ID)
})

test('assigns a UUID when the client omits an id', () => {
  const result = validateCreateTransaction(validBody(), OWNER)

  assert.ok(result.ok)
  assert.match(
    result.value.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  )
  assert.notEqual(result.value.id, TRANSACTION_ID)
})

for (const id of ['not-a-uuid', '', '   ', 42, null]) {
  test(`assigns a UUID instead of the client id ${JSON.stringify(id)}`, () => {
    const result = validateCreateTransaction(validBody({ id }), OWNER)

    assert.ok(result.ok)
    assert.match(
      result.value.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )
    assert.notEqual(result.value.id, String(id))
  })
}

test('ignores every owner shape in the body', () => {
  const result = validateCreateTransaction(
    validBody({
      ownerId: OTHER_OWNER,
      owner_id: OTHER_OWNER,
      owner: OTHER_OWNER,
    }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.ownerId, OWNER.userId)
  assert.notEqual(result.value.ownerId, OTHER_OWNER)
})

test('rejects a non-object body', () => {
  assertRejected(
    validateCreateTransaction(null, OWNER),
    400,
    /Invalid request body/,
  )
})

test('rejects an array body', () => {
  assertRejected(
    validateCreateTransaction([], OWNER),
    400,
    /Invalid request body/,
  )
})

// The wire shape: the ledger row and nothing else. The owner must never
// serialise, the date stays a calendar string, and the amount is a JSON number.

function row(overrides: Partial<TransactionRow> = {}) {
  return {
    id: TRANSACTION_ID,
    propertyId: PROPERTY_ID,
    date: '2026-03-01',
    description: 'March rent',
    category: 'Rent',
    type: 'income',
    amount: '1450.50',
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    ...overrides,
  }
}

test('maps a row to the wire transaction', () => {
  assert.deepEqual(toTransaction(row()), {
    id: TRANSACTION_ID,
    propertyId: PROPERTY_ID,
    date: '2026-03-01',
    description: 'March rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    createdAt: '2026-11-26T10:00:00.000Z',
  })
})

test('serialises no owner field', () => {
  const wire = toTransaction(row()) as unknown as Record<string, unknown>

  assert.equal(Object.hasOwn(wire, 'ownerId'), false)
  assert.equal(Object.hasOwn(wire, 'owner_id'), false)
  assert.equal(Object.hasOwn(wire, 'owner'), false)
})

test('leaves the date as the same calendar day', () => {
  assert.equal(toTransaction(row({ date: '2026-03-01' })).date, '2026-03-01')
})

test('returns the amount as a number', () => {
  assert.equal(
    typeof toTransaction(row({ amount: '1450.50' })).amount,
    'number',
  )
})

test('keeps the amount at two decimals', () => {
  assert.equal(toTransaction(row({ amount: '10.10' })).amount, 10.1)
})

// The idempotent create mapping: an insert is 201, a conflict that found its
// owner-scoped row is 200, and a conflict without that row is an operator error.

test('maps an inserted row to 201', () => {
  assert.deepEqual(createdOrExisting(row(), null), {
    ok: true,
    status: 201,
    row: row(),
  })
})

test('maps an existing row to 200', () => {
  assert.deepEqual(createdOrExisting(null, row()), {
    ok: true,
    status: 200,
    row: row(),
  })
})

test('refuses a conflict with neither row', () => {
  assert.deepEqual(createdOrExisting(null, null), { ok: false, status: 500 })
})

// The 404 rule: a foreign row and an unknown id both affect zero rows, so both
// take the identical mapping. The owner is not part of the message.

test('maps zero affected rows to the 404 result', () => {
  assert.deepEqual(transactionDeletedOrNotFound(0, TRANSACTION_ID), {
    ok: false,
    status: 404,
    message: `Transaction ${TRANSACTION_ID} not found`,
  })
})

test('maps one affected row to success', () => {
  assert.deepEqual(transactionDeletedOrNotFound(1, TRANSACTION_ID), {
    ok: true,
  })
})

// The ledger id is parsed before the query; an unparsable one is a 400 and
// never reaches Postgres.

test('parses a canonical ledger id', () => {
  assert.equal(parseTransactionId(TRANSACTION_ID.toUpperCase()), TRANSACTION_ID)
})

test('parses a hyphenless ledger id', () => {
  assert.equal(
    parseTransactionId(TRANSACTION_ID.replaceAll('-', '')),
    TRANSACTION_ID,
  )
})

test('refuses an unparsable ledger id', () => {
  assert.equal(parseTransactionId('not-a-uuid'), null)
})

test('refuses an empty ledger id', () => {
  assert.equal(parseTransactionId('   '), null)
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

test('the list query scopes to the owner and orders by date then id', () => {
  const { sql, params } = listOwnedTransactionsQuery(db, OWNER.userId).toSQL()

  assert.match(oneLine(sql), /where "transactions"\."owner_id" = \$1/)
  assert.match(
    oneLine(sql),
    /order by "transactions"\."date" asc, "transactions"\."id" asc$/,
  )
  assert.deepEqual(params, [OWNER.userId])
})

test('the list query selects no owner column', () => {
  const { sql } = listOwnedTransactionsQuery(db, OWNER.userId).toSQL()
  const selectList = sql.slice(0, sql.indexOf(' from '))

  assert.doesNotMatch(selectList, /owner_id/)
  assert.match(
    selectList,
    /"id", "property_id", "date", "description", "category", "type", "amount", "created_at"/,
  )
})

test('the insert query writes the verified owner and the id', () => {
  const { sql, params } = insertOwnedTransactionQuery(db, {
    id: TRANSACTION_ID,
    propertyId: PROPERTY_ID,
    date: '2026-03-01',
    description: 'March rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    ownerId: OWNER.userId,
  }).toSQL()
  const one = oneLine(sql)

  assert.match(
    one,
    /^insert into "transactions" \("owner_id", "property_id", "id", "date", "description", "category", "type", "amount", "created_at"\)/,
  )
  assert.match(
    one,
    /values \(\$1, \$2, \$3, \$4, \$5, \$6, \$7, \$8, default\)/,
  )
  assert.match(one, /on conflict \("owner_id","id"\) do nothing/)
  assert.deepEqual(params, [
    OWNER.userId,
    PROPERTY_ID,
    TRANSACTION_ID,
    '2026-03-01',
    'March rent',
    'Rent',
    'income',
    '1450.50',
  ])
})

test('the insert returns the wire columns and no owner', () => {
  const { sql } = insertOwnedTransactionQuery(db, {
    id: TRANSACTION_ID,
    propertyId: PROPERTY_ID,
    date: '2026-03-01',
    description: 'March rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    ownerId: OWNER.userId,
  }).toSQL()
  const returning = sql.slice(sql.indexOf(' returning ') + ' returning '.length)

  assert.doesNotMatch(returning, /owner_id/)
  assert.match(
    returning,
    /"id", "property_id", "date", "description", "category", "type", "amount", "created_at"/,
  )
})

test('the find query matches the id and the owner together', () => {
  const { sql, params } = findOwnedTransactionQuery(
    db,
    TRANSACTION_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(
    oneLine(sql),
    /"transactions"\."id" = \$1 and "transactions"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [TRANSACTION_ID, OWNER.userId, 1])
})

test('the owned property query matches the id and the owner together', () => {
  const { sql, params } = ownedPropertyExistsQuery(
    db,
    PROPERTY_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(oneLine(sql), /^select "id" from "properties"/)
  assert.match(
    oneLine(sql),
    /"properties"\."id" = \$1 and "properties"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [PROPERTY_ID, OWNER.userId, 1])
})

test('the delete query matches the id and the owner together', () => {
  const { sql, params } = deleteOwnedTransactionQuery(
    db,
    TRANSACTION_ID,
    OWNER.userId,
  ).toSQL()

  assert.match(oneLine(sql), /^delete from "transactions"/)
  assert.match(
    oneLine(sql),
    /"transactions"\."id" = \$1 and "transactions"\."owner_id" = \$2/,
  )
  assert.deepEqual(params, [TRANSACTION_ID, OWNER.userId])
})
