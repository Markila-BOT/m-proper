import assert from 'node:assert/strict'
import { after, test } from 'node:test'

import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'

import * as schema from '../../../db/schema.ts'
import {
  deleteOwnedPropertyLesseeQuery,
  findOwnedPropertyLesseeQuery,
  insertOwnedPropertyLesseeQuery,
  listOwnedPropertyLesseesQuery,
  toPropertyLessee,
  updateOwnedPropertyLesseeQuery,
  validateCreatePropertyLessee,
  validateUpdatePropertyLessee,
} from './property-lessees.ts'
import type { PropertyLesseeRow } from './property-lessees.ts'

const OWNER = { userId: '0f8fad5b-d9cb-469f-a165-70867728950e' }
const OTHER_OWNER = '3b7d4f7c-5a1e-4d76-9a1f-2c9b8e6a4d10'
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const UNIT_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const LESSEE_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'

function assertRejected(
  result:
    | ReturnType<typeof validateCreatePropertyLessee>
    | ReturnType<typeof validateUpdatePropertyLessee>,
  pattern: RegExp,
  status: 400 | 404 = 400,
) {
  if (result.ok) {
    assert.fail('expected validation to reject')
  }
  assert.equal(result.status, status)
  assert.match(result.message, pattern)
}

function validLesseeBody(overrides: Record<string, unknown> = {}) {
  return {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    fullName: ' Ada Reyes ',
    idType: ' Passport ',
    idNumber: ' P1234567A ',
    contactNumber: ' +63 917 555 0100 ',
    previousAddress: ' 12 Old Road ',
    leaseStart: '2026-01-01',
    leaseEnd: '2026-12-31',
    ...overrides,
  }
}

// Create validation: required trimmed identity fields, valid lease period,
// optional text and end date normalised to null, and the owner derived from the
// verified identity only.

test('accepts a lessee create and derives the owner from the identity', () => {
  const result = validateCreatePropertyLessee(
    validLesseeBody({
      propertyId: ` ${PROPERTY_ID} `,
      unitId: UNIT_ID.toUpperCase().replaceAll('-', ''),
      ownerId: OTHER_OWNER,
      owner_id: OTHER_OWNER,
      owner: OTHER_OWNER,
    }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '+63 917 555 0100',
    previousAddress: '12 Old Road',
    leaseStart: '2026-01-01',
    leaseEnd: '2026-12-31',
  })
})

test('normalises a hyphenless lessee property id', () => {
  const result = validateCreatePropertyLessee(
    validLesseeBody({
      propertyId: PROPERTY_ID.replaceAll('-', '').toUpperCase(),
    }),
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.propertyId, PROPERTY_ID)
})

for (const value of [undefined, null, '', '   ']) {
  test(`reads absent optional lessee fields as null: ${JSON.stringify(value)}`, () => {
    const body: Record<string, unknown> = {
      propertyId: PROPERTY_ID,
      fullName: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
      leaseStart: '2026-01-01',
    }
    if (value !== undefined) {
      body.unitId = value
      body.contactNumber = value
      body.previousAddress = value
      body.leaseEnd = value
    }

    const result = validateCreatePropertyLessee(body, OWNER)

    assert.ok(result.ok)
    assert.equal(result.value.unitId, null)
    assert.equal(result.value.contactNumber, null)
    assert.equal(result.value.previousAddress, null)
    assert.equal(result.value.leaseEnd, null)
  })
}

test('trims optional lessee fields and stores blanks as null', () => {
  const result = validateCreatePropertyLessee(
    {
      propertyId: PROPERTY_ID,
      unitId: '  ',
      fullName: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: '  ',
      previousAddress: '\t',
      leaseStart: '2026-01-01',
      leaseEnd: '  ',
    },
    OWNER,
  )

  assert.ok(result.ok)
  assert.equal(result.value.unitId, null)
  assert.equal(result.value.contactNumber, null)
  assert.equal(result.value.previousAddress, null)
  assert.equal(result.value.leaseEnd, null)
})

for (const field of ['fullName', 'idType', 'idNumber'] as const) {
  for (const value of [undefined, '', '   ', 42, null]) {
    test(`rejects a lessee create ${field} ${JSON.stringify(value)}`, () => {
      assertRejected(
        validateCreatePropertyLessee(
          validLesseeBody({ [field]: value }),
          OWNER,
        ),
        new RegExp(
          field === 'fullName'
            ? 'full name is required'
            : field === 'idType'
              ? 'ID type is required'
              : 'ID number is required',
          'i',
        ),
      )
    })
  }
}

for (const body of [null, [], 42, 'not-an-object']) {
  test(`rejects a non-object lessee create: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateCreatePropertyLessee(body, OWNER),
      /Invalid request body/i,
    )
  })
}

for (const propertyId of [undefined, '', '   ', 42]) {
  test(`rejects a lessee create propertyId ${JSON.stringify(propertyId)}`, () => {
    assertRejected(
      validateCreatePropertyLessee(validLesseeBody({ propertyId }), OWNER),
      /Property ID is required/,
    )
  })
}

test('answers 404 for an unparsable lessee property id', () => {
  assertRejected(
    validateCreatePropertyLessee(
      validLesseeBody({ propertyId: 'not-a-uuid' }),
      OWNER,
    ),
    /Property not-a-uuid not found/,
    404,
  )
})

for (const unitId of [42, {}, [], true]) {
  test(`rejects a lessee create unitId ${JSON.stringify(unitId)}`, () => {
    assertRejected(
      validateCreatePropertyLessee(validLesseeBody({ unitId }), OWNER),
      /Invalid unitId/,
    )
  })
}

test('answers 404 for an unparsable lessee unit id', () => {
  assertRejected(
    validateCreatePropertyLessee(
      validLesseeBody({ unitId: 'not-a-unit' }),
      OWNER,
    ),
    /Property unit not-a-unit not found/,
    404,
  )
})

for (const field of ['contactNumber', 'previousAddress'] as const) {
  for (const value of [42, {}, [], true]) {
    test(`rejects lessee ${field} ${JSON.stringify(value)}`, () => {
      assertRejected(
        validateCreatePropertyLessee(
          validLesseeBody({ [field]: value }),
          OWNER,
        ),
        new RegExp(`Invalid ${field}`),
      )
    })
  }
}

for (const leaseStart of [
  '',
  '   ',
  '2026-02-30',
  '2025-02-29',
  '2026-13-01',
  '15/02/2026',
  '2026-3-1',
  42,
  null,
  undefined,
]) {
  test(`rejects a lessee leaseStart ${JSON.stringify(leaseStart)}`, () => {
    assertRejected(
      validateCreatePropertyLessee(
        validLesseeBody({ leaseStart, leaseEnd: null }),
        OWNER,
      ),
      /Invalid lease start date/i,
    )
  })
}

for (const leaseEnd of [
  '2026-02-30',
  '2025-02-29',
  '2026-13-01',
  '15/02/2026',
  42,
  {},
  [],
  true,
]) {
  test(`rejects a lessee leaseEnd ${JSON.stringify(leaseEnd)}`, () => {
    assertRejected(
      validateCreatePropertyLessee(validLesseeBody({ leaseEnd }), OWNER),
      /Invalid lease end date/i,
    )
  })
}

test('rejects a lessee whose lease ends before it starts', () => {
  assertRejected(
    validateCreatePropertyLessee(
      validLesseeBody({ leaseStart: '2026-05-01', leaseEnd: '2026-04-30' }),
      OWNER,
    ),
    /lease end date.*on or after the lease start date/i,
  )
})

test('accepts a lease ending on its start date and an open-ended lease', () => {
  const sameDay = validateCreatePropertyLessee(
    validLesseeBody({ leaseStart: '2024-02-29', leaseEnd: '2024-02-29' }),
    OWNER,
  )
  const openEnded = validateCreatePropertyLessee(
    validLesseeBody({ leaseStart: '2024-02-29', leaseEnd: null }),
    OWNER,
  )

  assert.ok(sameDay.ok)
  assert.ok(openEnded.ok)
  assert.equal(openEnded.value.leaseEnd, null)
})

// Update validation: a partial edit over any mutable field, blank optionals
// cleared to null, empty updates rejected, and owner/property keys ignored.

test('accepts a partial lessee update, including clearing optionals', () => {
  const result = validateUpdatePropertyLessee({
    fullName: '  Ada Reyes-Lim  ',
    idType: ' Driver ',
    idNumber: ' D123456 ',
    contactNumber: '   ',
    previousAddress: ' 5 New St ',
    leaseStart: '2026-02-01',
    leaseEnd: '2026-12-31',
    unitId: UNIT_ID.toUpperCase(),
    propertyId: 'not-a-uuid',
    ownerId: OTHER_OWNER,
    owner_id: OTHER_OWNER,
    owner: OTHER_OWNER,
  })

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    fullName: 'Ada Reyes-Lim',
    idType: 'Driver',
    idNumber: 'D123456',
    contactNumber: null,
    previousAddress: '5 New St',
    leaseStart: '2026-02-01',
    leaseEnd: '2026-12-31',
    unitId: UNIT_ID,
  })
})

test('accepts clearing unit and end-date fields to null', () => {
  const result = validateUpdatePropertyLessee({
    unitId: null,
    leaseEnd: '   ',
    contactNumber: null,
    previousAddress: '',
  })

  assert.ok(result.ok)
  assert.deepEqual(result.value, {
    unitId: null,
    leaseEnd: null,
    contactNumber: null,
    previousAddress: null,
  })
})

for (const body of [
  {},
  null,
  [],
  'not-an-object',
  { ownerId: OTHER_OWNER },
  { propertyId: PROPERTY_ID },
  { ownerId: OTHER_OWNER, owner_id: OTHER_OWNER, owner: OTHER_OWNER },
]) {
  test(`rejects an empty lessee update: ${JSON.stringify(body)}`, () => {
    assertRejected(
      validateUpdatePropertyLessee(body),
      /at least one of fullName, idType, idNumber, contactNumber, previousAddress, leaseStart, leaseEnd, or unitId/i,
    )
  })
}

for (const field of ['fullName', 'idType', 'idNumber'] as const) {
  for (const value of ['', '   ', 42, null]) {
    test(`rejects a lessee update ${field} ${JSON.stringify(value)}`, () => {
      assertRejected(
        validateUpdatePropertyLessee({ [field]: value }),
        new RegExp(
          field === 'fullName'
            ? 'full name is required'
            : field === 'idType'
              ? 'ID type is required'
              : 'ID number is required',
          'i',
        ),
      )
    })
  }
}

for (const field of ['contactNumber', 'previousAddress'] as const) {
  for (const value of [42, {}, [], true]) {
    test(`rejects a lessee update ${field} ${JSON.stringify(value)}`, () => {
      assertRejected(
        validateUpdatePropertyLessee({ [field]: value }),
        new RegExp(`Invalid ${field}`),
      )
    })
  }
}

for (const leaseStart of ['', '2026-02-30', '2025-02-29', 42, null]) {
  test(`rejects a lessee update leaseStart ${JSON.stringify(leaseStart)}`, () => {
    assertRejected(
      validateUpdatePropertyLessee({ leaseStart }),
      /Invalid lease start date/i,
    )
  })
}

for (const leaseEnd of [
  '2026-02-30',
  '2025-02-29',
  '15/02/2026',
  42,
  {},
  [],
  true,
]) {
  test(`rejects a lessee update leaseEnd ${JSON.stringify(leaseEnd)}`, () => {
    assertRejected(
      validateUpdatePropertyLessee({ leaseEnd }),
      /Invalid lease end date/i,
    )
  })
}

test('rejects a lessee update whose end date precedes its start date', () => {
  assertRejected(
    validateUpdatePropertyLessee({
      leaseStart: '2026-05-01',
      leaseEnd: '2026-04-30',
    }),
    /lease end date.*on or after the lease start date/i,
  )
})

for (const unitId of [42, {}, [], true]) {
  test(`rejects a lessee update unitId ${JSON.stringify(unitId)}`, () => {
    assertRejected(validateUpdatePropertyLessee({ unitId }), /Invalid unitId/)
  })
}

test('answers 404 for an unparsable update unit id', () => {
  assertRejected(
    validateUpdatePropertyLessee({ unitId: 'not-a-unit' }),
    /Property unit not-a-unit not found/,
    404,
  )
})

// Wire serialiser: ISO timestamps, camelCase, nullable optionals, no owner.

function lesseeRow(
  overrides: Partial<PropertyLesseeRow> = {},
): PropertyLesseeRow {
  return {
    id: LESSEE_ID,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '+63 917 555 0100',
    previousAddress: '12 Old Road',
    leaseStart: '2026-01-01',
    leaseEnd: null,
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    updatedAt: new Date('2026-11-26T11:00:00.000Z'),
    ...overrides,
  }
}

test('maps a lessee row to the wire lessee with nullable optionals', () => {
  assert.deepEqual(
    toPropertyLessee(
      lesseeRow({
        unitId: null,
        contactNumber: null,
        previousAddress: null,
        leaseEnd: '2026-12-31',
      }),
    ),
    {
      id: LESSEE_ID,
      propertyId: PROPERTY_ID,
      unitId: null,
      fullName: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: null,
      previousAddress: null,
      leaseStart: '2026-01-01',
      leaseEnd: '2026-12-31',
      createdAt: '2026-11-26T10:00:00.000Z',
      updatedAt: '2026-11-26T11:00:00.000Z',
    },
  )
})

test('the lessee serialiser emits no owner field', () => {
  const wire = toPropertyLessee(lesseeRow()) as unknown as Record<
    string,
    unknown
  >

  assert.equal(Object.hasOwn(wire, 'ownerId'), false)
  assert.equal(Object.hasOwn(wire, 'owner_id'), false)
  assert.equal(Object.hasOwn(wire, 'owner'), false)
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

test('the lessee list query scopes to the owner and orders by property, unit, lease start', () => {
  const sql = listOwnedPropertyLesseesQuery(db, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()

  assert.match(sql, /where "property_lessees"\."owner_id" = \$1/)
  assert.match(
    sql,
    /order by "property_lessees"\."property_id" asc, "property_lessees"\."unit_id" asc, "property_lessees"\."lease_start" asc$/,
  )
})

test('the lessee list query selects no owner column', () => {
  const select =
    listOwnedPropertyLesseesQuery(db, OWNER.userId)
      .toSQL()
      .sql.split(' from ')[0] ?? ''

  assert.doesNotMatch(select, /owner_id/)
  assert.match(
    select,
    /"id", "property_id", "unit_id", "full_name", "id_type", "id_number", "contact_number", "previous_address", "lease_start", "lease_end", "created_at", "updated_at"/,
  )
})

test('the lessee find query matches id and owner together', () => {
  const sql = findOwnedPropertyLesseeQuery(db, LESSEE_ID, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()

  assert.match(
    sql,
    /"property_lessees"\."id" = \$1 and "property_lessees"\."owner_id" = \$2/,
  )
})

test('the lessee insert writes the verified owner and supplied fields', () => {
  const { sql, params } = insertOwnedPropertyLesseeQuery(db, {
    ownerId: OWNER.userId,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: null,
    previousAddress: null,
    leaseStart: '2026-01-01',
    leaseEnd: null,
  }).toSQL()
  const oneLine = sql.replace(/\s+/g, ' ').trim()

  assert.match(oneLine, /insert into "property_lessees"/)
  assert.deepEqual(params.slice(0, 10), [
    OWNER.userId,
    PROPERTY_ID,
    UNIT_ID,
    'Ada Reyes',
    'Passport',
    'P1234567A',
    null,
    null,
    '2026-01-01',
    null,
  ])
  assert.doesNotMatch(oneLine.split(' returning ')[1] ?? '', /owner_id/)
})

test('the lessee update matches id and owner and stamps the edit', () => {
  const { sql, params } = updateOwnedPropertyLesseeQuery(
    db,
    LESSEE_ID,
    OWNER.userId,
    { fullName: 'Ada Reyes-Lim', contactNumber: null },
  ).toSQL()
  const oneLine = sql.replace(/\s+/g, ' ').trim()

  assert.match(
    oneLine,
    /update "property_lessees" set "full_name" = \$1, "contact_number" = \$2, "updated_at" = \$3/,
  )
  assert.match(
    oneLine,
    /"property_lessees"\."id" = \$4 and "property_lessees"\."owner_id" = \$5/,
  )
  assert.equal(params[0], 'Ada Reyes-Lim')
  assert.equal(params[1], null)
  assert.equal(typeof params[2], 'string')
  assert.ok(!Number.isNaN(Date.parse(String(params[2]))))
  assert.equal(params[3], LESSEE_ID)
  assert.equal(params[4], OWNER.userId)
})

test('the lessee delete query matches id and owner together', () => {
  const sql = deleteOwnedPropertyLesseeQuery(db, LESSEE_ID, OWNER.userId)
    .toSQL()
    .sql.replace(/\s+/g, ' ')
    .trim()

  assert.match(
    sql,
    /delete from "property_lessees" where \("property_lessees"\."id" = \$1 and "property_lessees"\."owner_id" = \$2\)/,
  )
})
