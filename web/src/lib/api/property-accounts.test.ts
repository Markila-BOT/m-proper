import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '../../../db/schema.ts'
import {
  deleteOwnedPropertyAccountQuery,
  deleteOwnedPropertyUnitQuery,
  findOwnedPropertyAccountQuery,
  findOwnedPropertyUnitQuery,
  insertOwnedPropertyAccountQuery,
  insertOwnedPropertyUnitQuery,
  listOwnedPropertyAccountsQuery,
  listOwnedPropertyUnitsQuery,
  toPropertyAccount,
  toPropertyUnit,
  updateOwnedPropertyAccountQuery,
  updateOwnedPropertyUnitQuery,
  validateCreatePropertyAccount,
  validateCreatePropertyUnit,
  validateUpdatePropertyAccount,
  validateUpdatePropertyUnit,
} from './property-accounts.ts'
import type {
  PropertyAccountRow,
  PropertyUnitRow,
} from './property-accounts.ts'

const OWNER = { userId: '0f8fad5b-d9cb-469f-a165-70867728950e' }
const OTHER_OWNER = '3b7d4f7c-5a1e-4d76-9a1f-2c9b8e6a4d10'
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const UNIT_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const ACCOUNT_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'

function assertRejected(
  result:
    | ReturnType<typeof validateCreatePropertyUnit>
    | ReturnType<typeof validateUpdatePropertyUnit>
    | ReturnType<typeof validateCreatePropertyAccount>
    | ReturnType<typeof validateUpdatePropertyAccount>,
  pattern: RegExp,
  status: 400 | 404 = 400,
) {
  assert.equal(result.ok, false)
  if (result.ok) return
  assert.equal(result.status, status)
  assert.match(result.message, pattern)
}

// Unit validation: a trimmed, non-empty name; the property id resolves to a
// UUID or answers 404; the owner comes only from the verified identity.

test('accepts a unit create and derives the owner from the identity', () => {
  const result = validateCreatePropertyUnit(
    { propertyId: PROPERTY_ID, name: '  Unit 1  ' },
    OWNER,
  )

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    propertyId: PROPERTY_ID,
    name: 'Unit 1',
    ownerId: OWNER.userId,
  })
})

test('normalises a hyphenless unit property id', () => {
  const result = validateCreatePropertyUnit(
    {
      propertyId: PROPERTY_ID.replaceAll('-', '').toUpperCase(),
      name: 'Unit 1',
    },
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.propertyId, PROPERTY_ID)
})

for (const body of [
  { propertyId: PROPERTY_ID, name: '' },
  { propertyId: PROPERTY_ID, name: '   ' },
  { propertyId: PROPERTY_ID, name: 42 },
  { propertyId: PROPERTY_ID },
]) {
  test(`rejects a unit create without a usable name: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateCreatePropertyUnit(body, OWNER),
      /unit name is required/i,
    )
  })
}

for (const body of [{}, null, []]) {
  test(`rejects a unit create body without a property id: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateCreatePropertyUnit(body, OWNER),
      /Property ID is required|unit name is required/i,
    )
  })
}

for (const propertyId of [undefined, '', '   ', 42]) {
  test(`rejects a unit create propertyId ${JSON.stringify(propertyId)}`, () => {
    assertRejected(
      validateCreatePropertyUnit({ propertyId, name: 'Unit 1' }, OWNER),
      /Property ID is required/,
    )
  })
}

test('answers 404 for an unparsable unit property id', () => {
  assertRejected(
    validateCreatePropertyUnit(
      { propertyId: 'not-a-uuid', name: 'Unit 1' },
      OWNER,
    ),
    /Property not-a-uuid not found/,
    404,
  )
})

test('ignores every owner shape in a unit create', () => {
  const result = validateCreatePropertyUnit(
    {
      propertyId: PROPERTY_ID,
      name: 'Unit 1',
      ownerId: OTHER_OWNER,
      owner_id: OTHER_OWNER,
      owner: OTHER_OWNER,
    },
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.ownerId, OWNER.userId)
})

test('accepts a unit update with a trimmed name', () => {
  const result = validateUpdatePropertyUnit({ name: '  Ground Floor  ' })

  assert.ok(result.ok)
  assert.deepEqual(result.value, { name: 'Ground Floor' })
})

for (const body of [
  {},
  { name: '' },
  { name: '   ' },
  { name: 42 },
  null,
  [],
]) {
  test(`rejects an unusable unit update: ${JSON.stringify(body)}`, () => {
    assertRejected(validateUpdatePropertyUnit(body), /unit name is required/i)
  })
}

// Account validation: required trimmed label, optional trimmed provider,
// account number, meter number, and notes with blanks as null.

function validAccountBody(overrides: Record<string, unknown> = {}) {
  return {
    propertyId: PROPERTY_ID,
    label: 'Electricity',
    provider: 'Meralco',
    accountNumber: '1234',
    meterNumber: 'M-1',
    notes: 'main meter',
    ...overrides,
  }
}

test('accepts an account create and derives the owner from the identity', () => {
  const result = validateCreatePropertyAccount(
    validAccountBody({ unitId: UNIT_ID.toUpperCase() }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    label: 'Electricity',
    provider: 'Meralco',
    accountNumber: '1234',
    meterNumber: 'M-1',
    notes: 'main meter',
  })
})

test('trims every account text field and turns blanks into null', () => {
  const result = validateCreatePropertyAccount(
    {
      propertyId: ` ${PROPERTY_ID} `,
      unitId: '  ',
      label: '  Water  ',
      provider: '  Maynilad  ',
      accountNumber: '  68544368  ',
      meterNumber: '   ',
      notes: '\t',
    },
    OWNER,
  )

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    unitId: null,
    label: 'Water',
    provider: 'Maynilad',
    accountNumber: '68544368',
    meterNumber: null,
    notes: null,
  })
})

for (const value of [undefined, null, '']) {
  test(`reads absent optional account fields as null: ${JSON.stringify(value)}`, () => {
    const body: Record<string, unknown> = {
      propertyId: PROPERTY_ID,
      label: 'Electricity',
    }
    if (value !== undefined) {
      body.provider = value
      body.accountNumber = value
      body.meterNumber = value
      body.notes = value
    }

    const result = validateCreatePropertyAccount(body, OWNER)

    assert.ok(result.ok)
    assert.equal(result.value.provider, null)
    assert.equal(result.value.accountNumber, null)
    assert.equal(result.value.meterNumber, null)
    assert.equal(result.value.notes, null)
  })
}

for (const field of [
  'provider',
  'accountNumber',
  'meterNumber',
  'notes',
] as const) {
  for (const value of [42, {}, []]) {
    test(`rejects account ${field} ${JSON.stringify(value)}`, () => {
      assertRejected(
        validateCreatePropertyAccount(
          validAccountBody({ [field]: value }),
          OWNER,
        ),
        new RegExp(`Invalid ${field}`),
      )
    })
  }
}

for (const body of [
  { propertyId: PROPERTY_ID },
  { propertyId: PROPERTY_ID, label: '' },
  { propertyId: PROPERTY_ID, label: '   ' },
  { propertyId: PROPERTY_ID, label: 42 },
]) {
  test(`rejects an account create without a usable label: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateCreatePropertyAccount(body, OWNER),
      /account label is required/i,
    )
  })
}

for (const body of [{}, null, []]) {
  test(`rejects an account create body without a property id: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateCreatePropertyAccount(body, OWNER),
      /Property ID is required|account label is required/i,
    )
  })
}

for (const propertyId of [undefined, '', '   ', 42]) {
  test(`rejects an account create propertyId ${JSON.stringify(propertyId)}`, () => {
    assertRejected(
      validateCreatePropertyAccount(validAccountBody({ propertyId }), OWNER),
      /Property ID is required/,
    )
  })
}

test('answers 404 for an unparsable account property id', () => {
  assertRejected(
    validateCreatePropertyAccount(
      validAccountBody({ propertyId: 'not-a-uuid' }),
      OWNER,
    ),
    /Property not-a-uuid not found/,
    404,
  )
})

test('answers 404 for an unparsable account unit id', () => {
  assertRejected(
    validateCreatePropertyAccount(
      validAccountBody({ unitId: 'not-a-unit' }),
      OWNER,
    ),
    /Property unit not-a-unit not found/,
    404,
  )
})

for (const unitId of [42, {}, []]) {
  test(`rejects an account unit id ${JSON.stringify(unitId)}`, () => {
    assertRejected(
      validateCreatePropertyAccount(validAccountBody({ unitId }), OWNER),
      /Invalid unitId/,
    )
  })
}

test('ignores every owner shape in an account create', () => {
  const result = validateCreatePropertyAccount(
    validAccountBody({
      ownerId: OTHER_OWNER,
      owner_id: OTHER_OWNER,
      owner: OTHER_OWNER,
    }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.ownerId, OWNER.userId)
})

test('accepts a partial account update, including clearing optionals', () => {
  const result = validateUpdatePropertyAccount({
    label: '  Fiber Internet  ',
    provider: '   ',
    accountNumber: ' 998877 ',
    unitId: null,
    ownerId: OTHER_OWNER,
  })

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    label: 'Fiber Internet',
    provider: null,
    accountNumber: '998877',
    unitId: null,
  })
})

test('accepts an account unit scope change to one unit id', () => {
  const result = validateUpdatePropertyAccount({ unitId: UNIT_ID })

  assert.ok(result.ok)
  assert.deepEqual(result.value, { unitId: UNIT_ID })
})

for (const body of [{}, { ownerId: OTHER_OWNER }, null, []]) {
  test(`rejects an empty account update: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateUpdatePropertyAccount(body),
      /at least one of label, provider, accountNumber, meterNumber, notes, or unitId/i,
    )
  })
}

for (const label of ['', '   ', 42]) {
  test(`rejects an account update label ${JSON.stringify(label)}`, () => {
    assertRejected(
      validateUpdatePropertyAccount({ label }),
      /account label is required/i,
    )
  })
}

for (const field of [
  'provider',
  'accountNumber',
  'meterNumber',
  'notes',
] as const) {
  test(`rejects an invalid account update ${field}`, () => {
    assertRejected(
      validateUpdatePropertyAccount({ [field]: 42 }),
      new RegExp(`Invalid ${field}`),
    )
  })
}

test('answers 404 for an unparsable update unit id', () => {
  assertRejected(
    validateUpdatePropertyAccount({ unitId: 'not-a-unit' }),
    /Property unit not-a-unit not found/,
    404,
  )
})

// Wire serialisers: ISO timestamps, camelCase, nullable optionals, no owner.

function unitRow(overrides: Partial<PropertyUnitRow> = {}): PropertyUnitRow {
  return {
    id: UNIT_ID,
    propertyId: PROPERTY_ID,
    name: 'Unit 1',
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    updatedAt: new Date('2026-11-26T11:00:00.000Z'),
    ...overrides,
  }
}

function accountRow(
  overrides: Partial<PropertyAccountRow> = {},
): PropertyAccountRow {
  return {
    id: ACCOUNT_ID,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    label: 'Water',
    provider: 'Maynilad',
    accountNumber: '68544368',
    meterNumber: null,
    notes: null,
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    updatedAt: new Date('2026-11-26T11:00:00.000Z'),
    ...overrides,
  }
}

test('maps a unit row to the wire unit', () => {
  assert.deepEqual(toPropertyUnit(unitRow()), {
    id: UNIT_ID,
    propertyId: PROPERTY_ID,
    name: 'Unit 1',
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T11:00:00.000Z',
  })
})

test('maps an account row to the wire account with nullable optionals', () => {
  assert.deepEqual(toPropertyAccount(accountRow()), {
    id: ACCOUNT_ID,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    label: 'Water',
    provider: 'Maynilad',
    accountNumber: '68544368',
    meterNumber: null,
    notes: null,
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T11:00:00.000Z',
  })
})

test('unit and account serialisers emit no owner field', () => {
  const unitWire = toPropertyUnit(unitRow()) as unknown as Record<
    string,
    unknown
  >
  const accountWire = toPropertyAccount(accountRow()) as unknown as Record<
    string,
    unknown
  >

  for (const wire of [unitWire, accountWire]) {
    assert.equal(Object.hasOwn(wire, 'ownerId'), false)
    assert.equal(Object.hasOwn(wire, 'owner_id'), false)
    assert.equal(Object.hasOwn(wire, 'owner'), false)
  }
})

// The SQL the owner-scoped queries end up as.

const client = postgres('postgres://unused:unused@127.0.0.1:1/unused', {
  prepare: false,
  max: 1,
})
const db = drizzle(client, { schema })

after(async () => {
  await client.end({ timeout: 1 })
})

test('the unit and account list queries scope to the owner and order by creation', () => {
  const unitsSql = listOwnedPropertyUnitsQuery(db, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()
  const accountsSql = listOwnedPropertyAccountsQuery(db, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()

  assert.match(unitsSql, /where "property_units"\."owner_id" = \$1/)
  assert.match(
    unitsSql,
    /order by "property_units"\."created_at" asc, "property_units"\."id" asc$/,
  )
  assert.match(accountsSql, /where "property_accounts"\."owner_id" = \$1/)
  assert.match(
    accountsSql,
    /order by "property_accounts"\."created_at" asc, "property_accounts"\."id" asc$/,
  )
})

test('the unit and account list queries select no owner column', () => {
  const unitSelect =
    listOwnedPropertyUnitsQuery(db, OWNER.userId)
      .toSQL()
      .sql.split(' from ')[0] ?? ''
  const accountSelect =
    listOwnedPropertyAccountsQuery(db, OWNER.userId)
      .toSQL()
      .sql.split(' from ')[0] ?? ''

  assert.doesNotMatch(unitSelect, /owner_id/)
  assert.doesNotMatch(accountSelect, /owner_id/)
  assert.match(
    unitSelect,
    /"id", "property_id", "name", "created_at", "updated_at"/,
  )
  assert.match(
    accountSelect,
    /"id", "property_id", "unit_id", "label", "provider", "account_number", "meter_number", "notes", "created_at", "updated_at"/,
  )
})

test('the unit and account find queries match id and owner together', () => {
  const unitSql = findOwnedPropertyUnitQuery(db, UNIT_ID, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()
  const accountSql = findOwnedPropertyAccountQuery(db, ACCOUNT_ID, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()

  assert.match(
    unitSql,
    /"property_units"\."id" = \$1 and "property_units"\."owner_id" = \$2/,
  )
  assert.match(
    accountSql,
    /"property_accounts"\."id" = \$1 and "property_accounts"\."owner_id" = \$2/,
  )
})

test('the unit insert writes the verified owner and supplied fields', () => {
  const { sql, params } = insertOwnedPropertyUnitQuery(db, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    name: 'Unit 1',
  }).toSQL()
  const oneLine = sql.replace(/\s+/g, ' ').trim()

  assert.match(
    oneLine,
    /insert into "property_units" \("id", "owner_id", "property_id", "name", "created_at", "updated_at"\)/,
  )
  assert.deepEqual(params.slice(0, 3), [OWNER.userId, PROPERTY_ID, 'Unit 1'])
  assert.doesNotMatch(oneLine.split(' returning ')[1] ?? '', /owner_id/)
})

test('the account insert writes the verified owner and nullable optionals', () => {
  const { sql, params } = insertOwnedPropertyAccountQuery(db, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    unitId: null,
    label: 'Electricity',
    provider: 'Meralco',
    accountNumber: null,
    meterNumber: null,
    notes: null,
  }).toSQL()
  const oneLine = sql.replace(/\s+/g, ' ').trim()

  assert.match(oneLine, /insert into "property_accounts"/)
  assert.deepEqual(params.slice(0, 2), [OWNER.userId, PROPERTY_ID])
  assert.ok(params.includes(null))
  assert.doesNotMatch(oneLine.split(' returning ')[1] ?? '', /owner_id/)
})

test('the unit update matches id and owner and stamps the edit', () => {
  const { sql, params } = updateOwnedPropertyUnitQuery(
    db,
    UNIT_ID,
    OWNER.userId,
    { name: 'Ground Floor' },
  ).toSQL()
  const oneLine = sql.replace(/\s+/g, ' ').trim()

  assert.match(
    oneLine,
    /update "property_units" set "name" = \$1, "updated_at" = \$2/,
  )
  assert.match(
    oneLine,
    /"property_units"\."id" = \$3 and "property_units"\."owner_id" = \$4/,
  )
  assert.equal(params[0], 'Ground Floor')
  assert.equal(params[2], UNIT_ID)
  assert.equal(params[3], OWNER.userId)
})

test('the account update matches id and owner and stamps the edit', () => {
  const { sql, params } = updateOwnedPropertyAccountQuery(
    db,
    ACCOUNT_ID,
    OWNER.userId,
    { label: 'Fiber Internet', unitId: null },
  ).toSQL()
  const oneLine = sql.replace(/\s+/g, ' ').trim()

  assert.match(
    oneLine,
    /update "property_accounts" set "unit_id" = \$1, "label" = \$2, "updated_at" = \$3/,
  )
  assert.match(
    oneLine,
    /"property_accounts"\."id" = \$4 and "property_accounts"\."owner_id" = \$5/,
  )
  assert.equal(params[3], ACCOUNT_ID)
  assert.equal(params[4], OWNER.userId)
})

test('the unit and account delete queries match id and owner together', () => {
  const unitSql = deleteOwnedPropertyUnitQuery(db, UNIT_ID, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()
  const accountSql = deleteOwnedPropertyAccountQuery(
    db,
    ACCOUNT_ID,
    OWNER.userId,
  )
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()

  assert.match(
    unitSql,
    /delete from "property_units" where \("property_units"\."id" = \$1 and "property_units"\."owner_id" = \$2\)/,
  )
  assert.match(
    accountSql,
    /delete from "property_accounts" where \("property_accounts"\."id" = \$1 and "property_accounts"\."owner_id" = \$2\)/,
  )
})
