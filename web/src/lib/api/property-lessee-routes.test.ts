import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  properties as propertiesTable,
  propertyLessees as propertyLesseesTable,
  propertyUnits as propertyUnitsTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'
import { DatabaseConfigError } from '../db.ts'
import {
  handleCreatePropertyLessee,
  handleDeletePropertyLessee,
  handleListPropertyLessees,
  handleUpdatePropertyLessee,
} from './property-lessee-routes.ts'
import type { PropertyLesseeRouteDeps } from './property-lessee-routes.ts'
import type { PropertyUnitRow } from './property-accounts.ts'
import type { PropertyLesseeRow } from './property-lessees.ts'

const OWNER = '0f8fad5b-d9cb-469f-a165-70867728950e'
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const OTHER_PROPERTY_ID = '8a1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const UNIT_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const LESSEE_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'
const APP_ORIGIN = 'https://app.test'

const authorized = async () => ({
  ok: true as const,
  identity: { userId: OWNER, email: null },
})

function databaseNotCalled(): () => AppDatabase {
  return () => {
    throw new Error('the database must not be reached on this path')
  }
}

function databaseFailing(error: unknown): () => AppDatabase {
  const fail = () => {
    throw error
  }

  return () =>
    ({
      select: fail,
      insert: fail,
      update: fail,
      delete: fail,
      transaction: fail,
    }) as unknown as AppDatabase
}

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

interface FakeResults {
  propertyRows?: unknown[]
  unitFindRows?: unknown[]
  lesseeFindRows?: unknown[]
  lesseeListRows?: unknown[]
  lesseeInsertRows?: unknown[]
  lesseeUpdateRows?: unknown[]
  lesseeDeleteRows?: unknown[]
}

function fakeDatabase(results: FakeResults = {}): () => AppDatabase {
  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          limit: () => {
            if (table === propertiesTable) {
              return results.propertyRows ?? [{ id: PROPERTY_ID }]
            }
            if (table === propertyUnitsTable) {
              return results.unitFindRows ?? []
            }
            if (table === propertyLesseesTable) {
              return results.lesseeFindRows ?? []
            }
            return []
          },
          orderBy: () => {
            if (table === propertyLesseesTable) {
              return results.lesseeListRows ?? []
            }
            return []
          },
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: () => ({
        returning: () =>
          table === propertyLesseesTable
            ? (results.lesseeInsertRows ?? [])
            : [],
      }),
    }),
    update: (table: unknown) => ({
      set: () => ({
        where: () => ({
          returning: () =>
            table === propertyLesseesTable
              ? (results.lesseeUpdateRows ?? [])
              : [],
        }),
      }),
    }),
    delete: (table: unknown) => ({
      where: () => ({
        returning: () =>
          table === propertyLesseesTable
            ? (results.lesseeDeleteRows ?? [])
            : [],
      }),
    }),
  } as unknown as AppDatabase

  return () => db
}

function lesseeDeps(
  overrides: Partial<PropertyLesseeRouteDeps> = {},
): PropertyLesseeRouteDeps {
  return {
    identity: authorized,
    database: databaseNotCalled(),
    ...overrides,
  }
}

function request(
  path: string,
  method = 'GET',
  {
    body,
    rawBody,
    headers = {},
  }: {
    body?: unknown
    rawBody?: string
    headers?: Record<string, string>
  } = {},
): Request {
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers: {
      ...(body === undefined && rawBody === undefined
        ? {}
        : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(rawBody !== undefined
      ? { body: rawBody }
      : body === undefined
        ? {}
        : { body: JSON.stringify(body) }),
  })
}

function sameOrigin(method: string, path: string, body?: unknown): Request {
  return request(path, method, { body, headers: { origin: APP_ORIGIN } })
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>
}

const validLesseeBody = {
  propertyId: PROPERTY_ID,
  unitId: UNIT_ID,
  fullName: 'Ada Reyes',
  idType: 'Passport',
  idNumber: 'P1234567A',
  contactNumber: '+63 917 555 0100',
  previousAddress: '12 Old Road',
  leaseStart: '2026-01-01',
}

// List boundary and owner scoping.

test('lessee list answers 401 and 503 identity failures without touching the database', async () => {
  const unauthorized = await handleListPropertyLessees(
    request('/api/property-lessees', 'GET'),
    lesseeDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const unavailable = await handleListPropertyLessees(
    request('/api/property-lessees', 'GET'),
    lesseeDeps({ identity: async () => ({ ok: false, status: 503 }) }),
  )

  assert.equal(unauthorized.status, 401)
  assert.equal((await readBody(unauthorized)).success, false)
  assert.equal(unavailable.status, 503)
})

test('lessee list answers 503 and 500 for database failures without leaking detail', async () => {
  const unreachable = await handleListPropertyLessees(
    request('/api/property-lessees', 'GET'),
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  )
  const broken = await handleListPropertyLessees(
    request('/api/property-lessees', 'GET'),
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('syntax error near secret_table'), {
          code: '42601',
        }),
      ),
    }),
  )

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
  const brokenBody = await readBody(broken)
  assert.deepEqual(brokenBody, {
    success: false,
    message: 'Internal server error',
  })
  assert.doesNotMatch(JSON.stringify(brokenBody), /secret_table/)
})

test('lessee list answers 200 with the owner rows and no owner field', async () => {
  const listed = lesseeRow({
    unitId: null,
    contactNumber: null,
    previousAddress: null,
  })
  const response = await handleListPropertyLessees(
    request('/api/property-lessees', 'GET'),
    lesseeDeps({
      database: fakeDatabase({ lesseeListRows: [listed] }),
    }),
  )

  assert.equal(response.status, 200)
  const body = await readBody(response)
  assert.equal(body.success, true)
  assert.deepEqual(body.data, [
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
      leaseEnd: null,
      createdAt: '2026-11-26T10:00:00.000Z',
      updatedAt: '2026-11-26T11:00:00.000Z',
    },
  ])
  assert.doesNotMatch(JSON.stringify(body), /owner/i)
})

// Create boundary and validation.

test('lessee create answers 401 and 403 before validation', async () => {
  const unauthorized = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleCreatePropertyLessee(
    request('/api/property-lessees', 'POST', {
      body: validLesseeBody,
      headers: { origin: 'https://evil.test' },
    }),
    lesseeDeps(),
  )

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
})

test('lessee create answers 400 for invalid JSON, identity, optionals, and dates', async () => {
  const badJson = await handleCreatePropertyLesseesRaw(
    request('/api/property-lessees', 'POST', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
  )
  const gateway = (body: unknown) =>
    handleCreatePropertyLessee(
      sameOrigin('POST', '/api/property-lessees', body),
      lesseeDeps(),
    )
  const blankName = await gateway({ ...validLesseeBody, fullName: '   ' })
  const badContact = await gateway({
    ...validLesseeBody,
    contactNumber: 42,
  })
  const badDate = await gateway({
    ...validLesseeBody,
    leaseStart: '2026-02-30',
  })
  const badPeriod = await gateway({
    ...validLesseeBody,
    leaseStart: '2026-05-01',
    leaseEnd: '2026-04-30',
  })

  assert.equal(badJson.status, 400)
  assert.equal(blankName.status, 400)
  assert.equal((await readBody(blankName)).success, false)
  assert.equal(badContact.status, 400)
  assert.equal(badDate.status, 400)
  assert.equal(badPeriod.status, 400)
})

async function handleCreatePropertyLesseesRaw(
  requestValue: Request,
): Promise<Response> {
  return handleCreatePropertyLessee(requestValue, lesseeDeps())
}

test('lessee create answers 404 for unknown property or unit and 400 for a cross-property unit', async () => {
  const missingProperty = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({ database: fakeDatabase({ propertyRows: [] }) }),
  )
  const missingUnit = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [],
      }),
    }),
  )
  const crossProperty = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [unitRow({ propertyId: OTHER_PROPERTY_ID })],
      }),
    }),
  )
  const malformedProperty = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', {
      ...validLesseeBody,
      propertyId: 'not-a-uuid',
    }),
    lesseeDeps(),
  )
  const malformedUnit = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', {
      ...validLesseeBody,
      unitId: 'not-a-unit',
    }),
    lesseeDeps(),
  )

  assert.equal(missingProperty.status, 404)
  assert.equal(missingUnit.status, 404)
  assert.equal(crossProperty.status, 400)
  assert.match(
    (await readBody(crossProperty)).message as string,
    /does not belong/i,
  )
  assert.equal(malformedProperty.status, 404)
  assert.equal(malformedUnit.status, 404)
})

test('lessee create answers 201 with the wire lessee and no owner', async () => {
  const response = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [unitRow()],
        lesseeInsertRows: [lesseeRow()],
      }),
    }),
  )

  assert.equal(response.status, 201)
  const body = await readBody(response)
  assert.equal(body.success, true)
  assert.deepEqual(body.data, {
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
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T11:00:00.000Z',
  })
  assert.doesNotMatch(JSON.stringify(body), /owner/i)
})

test('lessee create answers 201 for a property-level lessee without checking a unit', async () => {
  const body: Record<string, unknown> = { ...validLesseeBody }
  delete body.unitId
  const response = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', body),
    lesseeDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [],
        lesseeInsertRows: [lesseeRow({ unitId: null })],
      }),
    }),
  )

  assert.equal(response.status, 201)
  assert.equal((await readBody(response)).success, true)
})

test('lessee create answers 503 and 500 for database failures', async () => {
  const unreachable = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  )
  const broken = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  )
  const notConfigured = await handleCreatePropertyLessee(
    sameOrigin('POST', '/api/property-lessees', validLesseeBody),
    lesseeDeps({
      database: databaseFailing(new DatabaseConfigError(['DATABASE_URL'])),
    }),
  )

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
  assert.equal(notConfigured.status, 503)
})

// Update boundary, partial validation, and owner scoping.

test('lessee update answers 401, 403, and 404 malformed id before body validation', async () => {
  const unauthorized = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      fullName: 'Ada Reyes-Lim',
    }),
    LESSEE_ID,
    lesseeDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleUpdatePropertyLessee(
    request(`/api/property-lessees/${LESSEE_ID}`, 'PATCH', {
      body: { fullName: 'Ada Reyes-Lim' },
      headers: { origin: 'https://evil.test' },
    }),
    LESSEE_ID,
    lesseeDeps(),
  )
  const malformed = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', '/api/property-lessees/not-a-uuid', {
      fullName: 'Ada Reyes-Lim',
    }),
    'not-a-uuid',
    lesseeDeps(),
  )

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
  assert.equal(malformed.status, 404)
})

test('lessee update answers 400 for invalid JSON, empty body, and invalid fields', async () => {
  const badJson = await handleUpdatePropertyLessee(
    request(`/api/property-lessees/${LESSEE_ID}`, 'PATCH', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
    LESSEE_ID,
    lesseeDeps(),
  )
  const gateway = (body: unknown) =>
    handleUpdatePropertyLessee(
      sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, body),
      LESSEE_ID,
      lesseeDeps(),
    )
  const empty = await gateway({})
  const blankName = await gateway({ fullName: '   ' })
  const badContact = await gateway({ contactNumber: 42 })
  const badDate = await gateway({ leaseStart: '2026-02-30' })
  const badPeriod = await gateway({
    leaseStart: '2026-05-01',
    leaseEnd: '2026-04-30',
  })

  assert.equal(badJson.status, 400)
  assert.equal(empty.status, 400)
  assert.equal(blankName.status, 400)
  assert.equal(badContact.status, 400)
  assert.equal(badDate.status, 400)
  assert.equal(badPeriod.status, 400)
})

test('lessee update answers 404 for an unknown or foreign lessee', async () => {
  const response = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      fullName: 'Ada Reyes-Lim',
    }),
    LESSEE_ID,
    lesseeDeps({ database: fakeDatabase({ lesseeFindRows: [] }) }),
  )

  assert.equal(response.status, 404)
  assert.equal((await readBody(response)).success, false)
})

test('lessee update answers 404 for an unknown unit and 400 for a cross-property unit', async () => {
  const missingUnit = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      unitId: UNIT_ID,
    }),
    LESSEE_ID,
    lesseeDeps({
      database: fakeDatabase({
        lesseeFindRows: [lesseeRow()],
        unitFindRows: [],
      }),
    }),
  )
  const crossProperty = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      unitId: UNIT_ID,
    }),
    LESSEE_ID,
    lesseeDeps({
      database: fakeDatabase({
        lesseeFindRows: [lesseeRow()],
        unitFindRows: [unitRow({ propertyId: OTHER_PROPERTY_ID })],
      }),
    }),
  )

  assert.equal(missingUnit.status, 404)
  assert.equal(crossProperty.status, 400)
  assert.match(
    (await readBody(crossProperty)).message as string,
    /does not belong/i,
  )
})

test('lessee update rejects a partial lease date that conflicts with the stored period', async () => {
  const endBeforeStoredStart = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      leaseEnd: '2026-04-30',
    }),
    LESSEE_ID,
    lesseeDeps({
      database: fakeDatabase({
        lesseeFindRows: [
          lesseeRow({ leaseStart: '2026-05-01', leaseEnd: null }),
        ],
      }),
    }),
  )
  const startAfterStoredEnd = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      leaseStart: '2027-01-01',
    }),
    LESSEE_ID,
    lesseeDeps({
      database: fakeDatabase({
        lesseeFindRows: [
          lesseeRow({ leaseStart: '2026-05-01', leaseEnd: '2026-12-31' }),
        ],
      }),
    }),
  )

  assert.equal(endBeforeStoredStart.status, 400)
  assert.match(
    (await readBody(endBeforeStoredStart)).message as string,
    /on or after the lease start date/i,
  )
  assert.equal(startAfterStoredEnd.status, 400)
  assert.match(
    (await readBody(startAfterStoredEnd)).message as string,
    /on or after the lease start date/i,
  )
})

test('lessee update answers 200 for a partial update and clears optionals', async () => {
  const response = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      fullName: ' Ada Reyes-Lim ',
      contactNumber: '   ',
      previousAddress: '   ',
      unitId: UNIT_ID,
      leaseEnd: '2026-12-31',
    }),
    LESSEE_ID,
    lesseeDeps({
      database: fakeDatabase({
        lesseeFindRows: [lesseeRow({ unitId: null, leaseEnd: null })],
        unitFindRows: [unitRow()],
        lesseeUpdateRows: [
          lesseeRow({
            fullName: 'Ada Reyes-Lim',
            contactNumber: null,
            previousAddress: null,
            unitId: UNIT_ID,
            leaseEnd: '2026-12-31',
          }),
        ],
      }),
    }),
  )

  assert.equal(response.status, 200)
  const body = await readBody(response)
  assert.equal(body.success, true)
  assert.deepEqual(body.data, {
    id: LESSEE_ID,
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    fullName: 'Ada Reyes-Lim',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: null,
    previousAddress: null,
    leaseStart: '2026-01-01',
    leaseEnd: '2026-12-31',
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T11:00:00.000Z',
  })
  assert.doesNotMatch(JSON.stringify(body), /owner/i)
})

test('lessee update answers 503 and 500 for database failures', async () => {
  const unreachable = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      fullName: 'Ada Reyes-Lim',
    }),
    LESSEE_ID,
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  )
  const broken = await handleUpdatePropertyLessee(
    sameOrigin('PATCH', `/api/property-lessees/${LESSEE_ID}`, {
      fullName: 'Ada Reyes-Lim',
    }),
    LESSEE_ID,
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  )

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

// Delete boundary and owner scoping.

test('lessee delete answers 401, 403, 404 malformed, 404 unknown, 200, 503, 500', async () => {
  const unauthorized = await handleDeletePropertyLessee(
    sameOrigin('DELETE', `/api/property-lessees/${LESSEE_ID}`),
    LESSEE_ID,
    lesseeDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleDeletePropertyLessee(
    request(`/api/property-lessees/${LESSEE_ID}`, 'DELETE', {
      headers: { origin: 'https://evil.test' },
    }),
    LESSEE_ID,
    lesseeDeps(),
  )
  const malformed = await handleDeletePropertyLessee(
    sameOrigin('DELETE', '/api/property-lessees/not-a-uuid'),
    'not-a-uuid',
    lesseeDeps(),
  )
  const unknown = await handleDeletePropertyLessee(
    sameOrigin('DELETE', `/api/property-lessees/${LESSEE_ID}`),
    LESSEE_ID,
    lesseeDeps({ database: fakeDatabase({ lesseeDeleteRows: [] }) }),
  )
  const deleted = await handleDeletePropertyLessee(
    sameOrigin('DELETE', `/api/property-lessees/${LESSEE_ID}`),
    LESSEE_ID,
    lesseeDeps({
      database: fakeDatabase({ lesseeDeleteRows: [{ id: LESSEE_ID }] }),
    }),
  )
  const unreachable = await handleDeletePropertyLessee(
    sameOrigin('DELETE', `/api/property-lessees/${LESSEE_ID}`),
    LESSEE_ID,
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  )
  const broken = await handleDeletePropertyLessee(
    sameOrigin('DELETE', `/api/property-lessees/${LESSEE_ID}`),
    LESSEE_ID,
    lesseeDeps({
      database: databaseFailing(
        Object.assign(new Error('permission denied'), { code: '42501' }),
      ),
    }),
  )

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
  assert.equal(malformed.status, 404)
  assert.equal(unknown.status, 404)
  assert.equal(deleted.status, 200)
  assert.equal((await readBody(deleted)).success, true)
  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})
