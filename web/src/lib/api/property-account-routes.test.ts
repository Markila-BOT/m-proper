import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  properties as propertiesTable,
  propertyAccounts as propertyAccountsTable,
  propertyUnits as propertyUnitsTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'
import { DatabaseConfigError } from '../db.ts'
import {
  handleCreatePropertyAccount,
  handleDeletePropertyAccount,
  handleUpdatePropertyAccount,
} from './property-account-routes.ts'
import type { PropertyAccountRouteDeps } from './property-account-routes.ts'
import {
  handleCreatePropertyUnit,
  handleDeletePropertyUnit,
  handleUpdatePropertyUnit,
} from './property-unit-routes.ts'
import type { PropertyUnitRouteDeps } from './property-unit-routes.ts'
import type {
  PropertyAccountRow,
  PropertyUnitRow,
} from './property-accounts.ts'

const OWNER = '0f8fad5b-d9cb-469f-a165-70867728950e'
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const OTHER_PROPERTY_ID = '8a1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const UNIT_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const ACCOUNT_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'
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

interface FakeResults {
  propertyRows?: unknown[]
  unitFindRows?: unknown[]
  unitInsertRows?: unknown[]
  unitUpdateRows?: unknown[]
  unitDeleteRows?: unknown[]
  accountFindRows?: unknown[]
  accountInsertRows?: unknown[]
  accountUpdateRows?: unknown[]
  accountDeleteRows?: unknown[]
}

/**
 * A drizzle-shaped stub: the select terminal depends on the table and method
 * the handler calls. `limit()` serves ownership/find probes; `orderBy()` serves
 * the owner listings used by the property update response.
 */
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
            return results.accountFindRows ?? []
          },
          orderBy: () => [],
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: () => ({
        returning: () => {
          if (table === propertyUnitsTable) {
            return results.unitInsertRows ?? []
          }
          if (table === propertyAccountsTable) {
            return results.accountInsertRows ?? []
          }
          return []
        },
      }),
    }),
    update: (table: unknown) => ({
      set: () => ({
        where: () => ({
          returning: () => {
            if (table === propertyUnitsTable) {
              return results.unitUpdateRows ?? []
            }
            if (table === propertyAccountsTable) {
              return results.accountUpdateRows ?? []
            }
            return []
          },
        }),
      }),
    }),
    delete: (table: unknown) => ({
      where: () => ({
        returning: () => {
          if (table === propertyUnitsTable) {
            return results.unitDeleteRows ?? []
          }
          if (table === propertyAccountsTable) {
            return results.accountDeleteRows ?? []
          }
          return []
        },
      }),
    }),
  } as unknown as AppDatabase

  return () => db
}

function unitDeps(
  overrides: Partial<PropertyUnitRouteDeps> = {},
): PropertyUnitRouteDeps {
  return {
    identity: authorized,
    database: databaseNotCalled(),
    ...overrides,
  }
}

function accountDeps(
  overrides: Partial<PropertyAccountRouteDeps> = {},
): PropertyAccountRouteDeps {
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

const unitGateway = (deps: PropertyUnitRouteDeps) => ({
  create: (body: unknown) =>
    handleCreatePropertyUnit(
      sameOrigin('POST', '/api/property-units', body),
      deps,
    ),
  update: (id: string, body: unknown) =>
    handleUpdatePropertyUnit(
      sameOrigin('PATCH', `/api/property-units/${id}`, body),
      id,
      deps,
    ),
  delete: (id: string) =>
    handleDeletePropertyUnit(
      sameOrigin('DELETE', `/api/property-units/${id}`),
      id,
      deps,
    ),
})

const accountGateway = (deps: PropertyAccountRouteDeps) => ({
  create: (body: unknown) =>
    handleCreatePropertyAccount(
      sameOrigin('POST', '/api/property-accounts', body),
      deps,
    ),
  update: (id: string, body: unknown) =>
    handleUpdatePropertyAccount(
      sameOrigin('PATCH', `/api/property-accounts/${id}`, body),
      id,
      deps,
    ),
  delete: (id: string) =>
    handleDeletePropertyAccount(
      sameOrigin('DELETE', `/api/property-accounts/${id}`),
      id,
      deps,
    ),
})

const validUnitBody = { propertyId: PROPERTY_ID, name: 'Unit 1' }
const validAccountBody = {
  propertyId: PROPERTY_ID,
  unitId: UNIT_ID,
  label: 'Water',
  provider: 'Maynilad',
}

// Unit route boundary status matrix.

test('unit create answers 401 without an identity', async () => {
  const response = await unitGateway(
    unitDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  ).create(validUnitBody)

  assert.equal(response.status, 401)
})

test('unit create answers 403 for a cross-origin request', async () => {
  const response = await handleCreatePropertyUnit(
    request('/api/property-units', 'POST', {
      body: validUnitBody,
      headers: { origin: 'https://evil.test' },
    }),
    unitDeps(),
  )

  assert.equal(response.status, 403)
})

test('unit create answers 400 for invalid JSON and blank names', async () => {
  const gateway = unitGateway(unitDeps())
  const invalidJson = await handleCreatePropertyUnit(
    request('/api/property-units', 'POST', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
    unitDeps(),
  )
  const blankName = await gateway.create({
    propertyId: PROPERTY_ID,
    name: '   ',
  })

  assert.equal(invalidJson.status, 400)
  assert.equal(blankName.status, 400)
  assert.equal((await readBody(blankName)).success, false)
})

test('unit create answers 404 for an unowned property or unparsable id', async () => {
  const gateway = unitGateway(
    unitDeps({ database: fakeDatabase({ propertyRows: [] }) }),
  )
  const unowned = await gateway.create(validUnitBody)
  const malformed = await gateway.create({
    propertyId: 'not-a-uuid',
    name: 'Unit 1',
  })

  assert.equal(unowned.status, 404)
  assert.equal(malformed.status, 404)
})

test('unit create answers 201 with the wire unit and no owner', async () => {
  const response = await unitGateway(
    unitDeps({
      database: fakeDatabase({ unitInsertRows: [unitRow()] }),
    }),
  ).create(validUnitBody)

  assert.equal(response.status, 201)
  const body = await readBody(response)
  assert.equal(body.success, true)
  assert.deepEqual(body.data, {
    id: UNIT_ID,
    propertyId: PROPERTY_ID,
    name: 'Unit 1',
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-26T11:00:00.000Z',
  })
  assert.doesNotMatch(JSON.stringify(body), /owner/i)
})

test('unit create maps the unique violation to 400', async () => {
  const response = await handleCreatePropertyUnit(
    sameOrigin('POST', '/api/property-units', validUnitBody),
    unitDeps({
      database: () =>
        ({
          select: () => ({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ id: PROPERTY_ID }]),
              }),
            }),
          }),
          insert: () => ({
            values: () => ({
              returning: () => {
                throw Object.assign(new Error('duplicate key'), {
                  code: '23505',
                })
              },
            }),
          }),
        }) as unknown as AppDatabase,
    }),
  )

  assert.equal(response.status, 400)
  assert.match((await readBody(response)).message as string, /unique/i)
})

test('unit create answers 503 and 500 for database failures', async () => {
  const unreachable = await unitGateway(
    unitDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  ).create(validUnitBody)
  const broken = await unitGateway(
    unitDeps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  ).create(validUnitBody)

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

test('unit create answers 503 when the database is not configured', async () => {
  const response = await unitGateway(
    unitDeps({
      database: databaseFailing(new DatabaseConfigError(['DATABASE_URL'])),
    }),
  ).create(validUnitBody)

  assert.equal(response.status, 503)
})

test('unit update answers 401, 403, and 404 for malformed ids', async () => {
  const gateway = unitGateway(
    unitDeps({ identity: authorized, database: fakeDatabase() }),
  )
  const unauthorized = await handleUpdatePropertyUnit(
    sameOrigin('PATCH', `/api/property-units/${UNIT_ID}`, { name: 'Unit 2' }),
    UNIT_ID,
    unitDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleUpdatePropertyUnit(
    request(`/api/property-units/${UNIT_ID}`, 'PATCH', {
      body: { name: 'Unit 2' },
      headers: { origin: 'https://evil.test' },
    }),
    UNIT_ID,
    unitDeps(),
  )
  const malformed = await gateway.update('not-a-uuid', { name: 'Unit 2' })
  const blank = await gateway.update(UNIT_ID, { name: '   ' })
  const badJson = await handleUpdatePropertyUnit(
    request(`/api/property-units/${UNIT_ID}`, 'PATCH', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
    UNIT_ID,
    unitDeps(),
  )

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
  assert.equal(malformed.status, 404)
  assert.equal(blank.status, 400)
  assert.equal(badJson.status, 400)
})

test('unit update answers 404 for an unknown or foreign unit', async () => {
  const response = await unitGateway(
    unitDeps({ database: fakeDatabase({ unitUpdateRows: [] }) }),
  ).update(UNIT_ID, { name: 'Ground Floor' })

  assert.equal(response.status, 404)
  assert.equal((await readBody(response)).success, false)
})

test('unit update answers 200 with the renamed unit', async () => {
  const response = await unitGateway(
    unitDeps({
      database: fakeDatabase({
        unitUpdateRows: [unitRow({ name: 'Ground Floor' })],
      }),
    }),
  ).update(UNIT_ID, { name: 'Ground Floor' })

  assert.equal(response.status, 200)
  const body = await readBody(response)
  assert.equal((body.data as Record<string, unknown>).name, 'Ground Floor')
})

test('unit update maps unique violation and database failures', async () => {
  const duplicate = await handleUpdatePropertyUnit(
    sameOrigin('PATCH', `/api/property-units/${UNIT_ID}`, { name: 'Unit 1' }),
    UNIT_ID,
    unitDeps({
      database: () =>
        ({
          update: () => ({
            set: () => ({
              where: () => ({
                returning: () => {
                  throw Object.assign(new Error('duplicate key'), {
                    code: '23505',
                  })
                },
              }),
            }),
          }),
        }) as unknown as AppDatabase,
    }),
  )
  const unreachable = await unitGateway(
    unitDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  ).update(UNIT_ID, { name: 'Ground Floor' })
  const broken = await unitGateway(
    unitDeps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  ).update(UNIT_ID, { name: 'Ground Floor' })

  assert.equal(duplicate.status, 400)
  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

test('unit delete answers 401, 403, 404 malformed, 404 unknown, 200, 503, 500', async () => {
  const unauthorized = await handleDeletePropertyUnit(
    sameOrigin('DELETE', `/api/property-units/${UNIT_ID}`),
    UNIT_ID,
    unitDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleDeletePropertyUnit(
    request(`/api/property-units/${UNIT_ID}`, 'DELETE', {
      headers: { origin: 'https://evil.test' },
    }),
    UNIT_ID,
    unitDeps(),
  )
  const malformed = await unitGateway(unitDeps()).delete('not-a-uuid')
  const unknown = await unitGateway(
    unitDeps({ database: fakeDatabase({ unitDeleteRows: [] }) }),
  ).delete(UNIT_ID)
  const deleted = await unitGateway(
    unitDeps({
      database: fakeDatabase({ unitDeleteRows: [{ id: UNIT_ID }] }),
    }),
  ).delete(UNIT_ID)
  const unreachable = await unitGateway(
    unitDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  ).delete(UNIT_ID)
  const broken = await unitGateway(
    unitDeps({
      database: databaseFailing(
        Object.assign(new Error('permission denied'), { code: '42501' }),
      ),
    }),
  ).delete(UNIT_ID)

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
  assert.equal(malformed.status, 404)
  assert.equal(unknown.status, 404)
  assert.equal(deleted.status, 200)
  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

// Account route boundary status matrix.

test('account create answers 401 and 403 before validation', async () => {
  const unauthorized = await handleCreatePropertyAccount(
    sameOrigin('POST', '/api/property-accounts', validAccountBody),
    accountDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleCreatePropertyAccount(
    request('/api/property-accounts', 'POST', {
      body: validAccountBody,
      headers: { origin: 'https://evil.test' },
    }),
    accountDeps(),
  )

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
})

test('account create answers 400 for invalid JSON, blank labels, and bad optionals', async () => {
  const badJson = await handleCreatePropertyAccount(
    request('/api/property-accounts', 'POST', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
    accountDeps(),
  )
  const blankLabel = await accountGateway(accountDeps()).create({
    propertyId: PROPERTY_ID,
    label: '   ',
  })
  const badNotes = await accountGateway(accountDeps()).create({
    ...validAccountBody,
    notes: 42,
  })

  assert.equal(badJson.status, 400)
  assert.equal(blankLabel.status, 400)
  assert.equal(badNotes.status, 400)
  assert.match((await readBody(badNotes)).message as string, /Invalid notes/)
})

test('account create answers 404 for unknown property or unit and 400 for a cross-property unit', async () => {
  const missingProperty = await accountGateway(
    accountDeps({ database: fakeDatabase({ propertyRows: [] }) }),
  ).create(validAccountBody)
  const missingUnit = await accountGateway(
    accountDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [],
      }),
    }),
  ).create(validAccountBody)
  const crossProperty = await accountGateway(
    accountDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [unitRow({ propertyId: OTHER_PROPERTY_ID })],
      }),
    }),
  ).create(validAccountBody)
  const malformedProperty = await accountGateway(accountDeps()).create({
    ...validAccountBody,
    propertyId: 'not-a-uuid',
  })
  const malformedUnit = await accountGateway(accountDeps()).create({
    ...validAccountBody,
    unitId: 'not-a-unit',
  })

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

test('account create answers 201 with the wire account and no owner', async () => {
  const response = await accountGateway(
    accountDeps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        unitFindRows: [unitRow()],
        accountInsertRows: [accountRow()],
      }),
    }),
  ).create(validAccountBody)

  assert.equal(response.status, 201)
  const body = await readBody(response)
  assert.equal(body.success, true)
  assert.deepEqual(body.data, {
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
  assert.doesNotMatch(JSON.stringify(body), /owner/i)
})

test('account create answers 503 and 500 for database failures', async () => {
  const unreachable = await accountGateway(
    accountDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  ).create(validAccountBody)
  const broken = await accountGateway(
    accountDeps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  ).create(validAccountBody)

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

test('account update answers 401, 403, and 404 malformed id before body validation', async () => {
  const unauthorized = await handleUpdatePropertyAccount(
    sameOrigin('PATCH', `/api/property-accounts/${ACCOUNT_ID}`, {
      label: 'Electricity',
    }),
    ACCOUNT_ID,
    accountDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleUpdatePropertyAccount(
    request(`/api/property-accounts/${ACCOUNT_ID}`, 'PATCH', {
      body: { label: 'Electricity' },
      headers: { origin: 'https://evil.test' },
    }),
    ACCOUNT_ID,
    accountDeps(),
  )
  const malformed = await accountGateway(accountDeps()).update('not-a-uuid', {
    label: 'Electricity',
  })

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
  assert.equal(malformed.status, 404)
})

test('account update answers 400 for invalid JSON, empty body, and invalid fields', async () => {
  const badJson = await handleUpdatePropertyAccount(
    request(`/api/property-accounts/${ACCOUNT_ID}`, 'PATCH', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
    ACCOUNT_ID,
    accountDeps(),
  )
  const gateway = accountGateway(accountDeps())
  const empty = await gateway.update(ACCOUNT_ID, {})
  const badLabel = await gateway.update(ACCOUNT_ID, { label: '  ' })
  const badField = await gateway.update(ACCOUNT_ID, { provider: 42 })

  assert.equal(badJson.status, 400)
  assert.equal(empty.status, 400)
  assert.equal(badLabel.status, 400)
  assert.equal(badField.status, 400)
})

test('account update answers 404 for an unknown account or unit, and 400 for a cross-property unit', async () => {
  const missingAccount = await accountGateway(
    accountDeps({ database: fakeDatabase({ accountFindRows: [] }) }),
  ).update(ACCOUNT_ID, { label: 'Electricity' })
  const missingUnit = await accountGateway(
    accountDeps({
      database: fakeDatabase({
        accountFindRows: [accountRow()],
        unitFindRows: [],
      }),
    }),
  ).update(ACCOUNT_ID, { unitId: UNIT_ID })
  const crossProperty = await accountGateway(
    accountDeps({
      database: fakeDatabase({
        accountFindRows: [accountRow()],
        unitFindRows: [unitRow({ propertyId: OTHER_PROPERTY_ID })],
      }),
    }),
  ).update(ACCOUNT_ID, { unitId: UNIT_ID })
  const malformedUnit = await accountGateway(accountDeps()).update(ACCOUNT_ID, {
    unitId: 'not-a-unit',
  })

  assert.equal(missingAccount.status, 404)
  assert.equal(missingUnit.status, 404)
  assert.equal(crossProperty.status, 400)
  assert.equal(malformedUnit.status, 404)
})

test('account update answers 200 for a partial update and clears optionals', async () => {
  const updated = accountRow({
    label: 'Fiber Internet',
    provider: null,
    accountNumber: null,
    unitId: null,
  })
  const response = await accountGateway(
    accountDeps({
      database: fakeDatabase({
        accountFindRows: [accountRow()],
        accountUpdateRows: [updated],
      }),
    }),
  ).update(ACCOUNT_ID, {
    label: 'Fiber Internet',
    provider: '   ',
    accountNumber: '',
    unitId: null,
  })

  assert.equal(response.status, 200)
  const body = await readBody(response)
  assert.equal((body.data as Record<string, unknown>).label, 'Fiber Internet')
  assert.equal((body.data as Record<string, unknown>).provider, null)
  assert.equal((body.data as Record<string, unknown>).unitId, null)
})

test('account update answers 503 and 500 for database failures', async () => {
  const unreachable = await accountGateway(
    accountDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  ).update(ACCOUNT_ID, { label: 'Electricity' })
  const broken = await accountGateway(
    accountDeps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  ).update(ACCOUNT_ID, { label: 'Electricity' })

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

test('account delete answers 401, 403, 404 malformed, 404 unknown, 200, 503, 500', async () => {
  const unauthorized = await handleDeletePropertyAccount(
    sameOrigin('DELETE', `/api/property-accounts/${ACCOUNT_ID}`),
    ACCOUNT_ID,
    accountDeps({ identity: async () => ({ ok: false, status: 401 }) }),
  )
  const crossOrigin = await handleDeletePropertyAccount(
    request(`/api/property-accounts/${ACCOUNT_ID}`, 'DELETE', {
      headers: { origin: 'https://evil.test' },
    }),
    ACCOUNT_ID,
    accountDeps(),
  )
  const malformed = await accountGateway(accountDeps()).delete('not-a-uuid')
  const unknown = await accountGateway(
    accountDeps({ database: fakeDatabase({ accountDeleteRows: [] }) }),
  ).delete(ACCOUNT_ID)
  const deleted = await accountGateway(
    accountDeps({
      database: fakeDatabase({ accountDeleteRows: [{ id: ACCOUNT_ID }] }),
    }),
  ).delete(ACCOUNT_ID)
  const unreachable = await accountGateway(
    accountDeps({
      database: databaseFailing(
        Object.assign(new Error('connect ECONNREFUSED'), {
          code: 'ECONNREFUSED',
        }),
      ),
    }),
  ).delete(ACCOUNT_ID)
  const broken = await accountGateway(
    accountDeps({
      database: databaseFailing(
        Object.assign(new Error('permission denied'), { code: '42501' }),
      ),
    }),
  ).delete(ACCOUNT_ID)

  assert.equal(unauthorized.status, 401)
  assert.equal(crossOrigin.status, 403)
  assert.equal(malformed.status, 404)
  assert.equal(unknown.status, 404)
  assert.equal(deleted.status, 200)
  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

test('unit create maps a wrapped Drizzle unique violation cause to 400', async () => {
  const response = await handleCreatePropertyUnit(
    sameOrigin('POST', '/api/property-units', validUnitBody),
    unitDeps({
      database: () =>
        ({
          select: () => ({
            from: () => ({
              where: () => ({
                limit: () => Promise.resolve([{ id: PROPERTY_ID }]),
              }),
            }),
          }),
          insert: () => ({
            values: () => ({
              returning: () => {
                throw new Error('Failed query: insert into property_units', {
                  cause: Object.assign(new Error('duplicate key'), {
                    code: '23505',
                  }),
                })
              },
            }),
          }),
        }) as unknown as AppDatabase,
    }),
  )

  assert.equal(response.status, 400)
  assert.match((await readBody(response)).message as string, /unique/i)
})
