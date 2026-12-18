import assert from 'node:assert/strict'
import { test } from 'node:test'

import { getTableName } from 'drizzle-orm'

import {
  properties as propertiesTable,
  propertyAccounts as propertyAccountsTable,
  propertyUnits as propertyUnitsTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'
import { DatabaseConfigError } from '../db.ts'
import {
  handleCreateProperty,
  handleDeleteProperty,
  handleDeleteWithoutId,
  handleListProperties,
  handleUpdateProperty,
} from './routes.ts'
import type { PropertyRouteDeps } from './routes.ts'
import type { PropertyRow } from './properties.ts'
import type {
  PropertyAccountRow,
  PropertyUnitRow,
} from './property-accounts.ts'

// The route boundary's status matrix, without a database or a network. Identity
// and the database are the collaborators; validation and the 404 rule are the
// modules' own behaviour (tested in properties.test.ts).

const OWNER = '0f8fad5b-d9cb-469f-a165-70867728950e'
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

function deps(overrides: Partial<PropertyRouteDeps> = {}): PropertyRouteDeps {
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

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Riverside Duplex',
    address: '12 River Road',
    type: 'residential',
    ...overrides,
  }
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>
}

// 401: no verified identity. The response carries no data.

test('list answers 401 without an identity', async () => {
  const response = await handleListProperties(
    request('/api/properties'),
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Unauthorized',
  })
})

test('list answers 503 when the key set is unavailable', async () => {
  const response = await handleListProperties(
    request('/api/properties'),
    deps({ identity: async () => ({ ok: false, status: 503 }) }),
  )

  assert.equal(response.status, 503)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Authentication is temporarily unavailable. Try again shortly.',
  })
})

test('list answers 503 when the database is unreachable', async () => {
  const error = Object.assign(new Error('connect ECONNREFUSED'), {
    code: 'ECONNREFUSED',
  })

  const response = await handleListProperties(
    request('/api/properties'),
    deps({ database: databaseFailing(error) }),
  )

  assert.equal(response.status, 503)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'The database is temporarily unavailable. Try again shortly.',
  })
})

test('list answers 500 for a query error and leaks no detail', async () => {
  const error = Object.assign(new Error('syntax error near secret_table'), {
    code: '42601',
  })

  const response = await handleListProperties(
    request('/api/properties'),
    deps({ database: databaseFailing(error) }),
  )

  assert.equal(response.status, 500)
  const envelope = await readBody(response)
  assert.deepEqual(envelope, {
    success: false,
    message: 'Internal server error',
  })
  assert.doesNotMatch(JSON.stringify(envelope), /secret_table/)
})

test('list does not require an Origin header', async () => {
  const response = await handleListProperties(
    request('/api/properties'),
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

// POST: identity, then the same-origin gate, then validation. The body owner is
// never read (properties.test.ts proves it at the validation boundary).

test('create answers 401 without an identity', async () => {
  const response = await handleCreateProperty(
    sameOrigin('POST', '/api/properties', validBody()),
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

test('create answers 403 for a cross-origin request', async () => {
  const response = await handleCreateProperty(
    request('/api/properties', 'POST', {
      body: validBody(),
      headers: { origin: 'https://evil.test' },
    }),
    deps(),
  )

  assert.equal(response.status, 403)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Request origin is not allowed',
  })
})

test('create answers 403 with neither Origin nor Sec-Fetch-Site', async () => {
  const response = await handleCreateProperty(
    request('/api/properties', 'POST', { body: validBody() }),
    deps(),
  )

  assert.equal(response.status, 403)
})

test('create answers 400 for an invalid body without querying', async () => {
  const response = await handleCreateProperty(
    sameOrigin('POST', '/api/properties', { ...validBody(), units: -1 }),
    deps(),
  )

  assert.equal(response.status, 400)
  assert.equal((await readBody(response)).success, false)
})

test('create answers 400 for an unparsable JSON body', async () => {
  const response = await handleCreateProperty(
    new Request(`${APP_ORIGIN}/api/properties`, {
      method: 'POST',
      headers: { origin: APP_ORIGIN, 'content-type': 'application/json' },
      body: 'not json',
    }),
    deps(),
  )

  assert.equal(response.status, 400)
})

test('create answers 503 when the database is unreachable', async () => {
  const error = new DatabaseConfigError(['DATABASE_URL'])

  const response = await handleCreateProperty(
    sameOrigin('POST', '/api/properties', validBody()),
    deps({ database: databaseFailing(error) }),
  )

  assert.equal(response.status, 503)
})

test('create answers 500 for a query error', async () => {
  const response = await handleCreateProperty(
    sameOrigin('POST', '/api/properties', validBody()),
    deps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  )

  assert.equal(response.status, 500)
})

// DELETE by id: identity, origin, then id parsing. An unparsable id is a 400
// and never reaches the query.

test('delete answers 401 without an identity', async () => {
  const response = await handleDeleteProperty(
    sameOrigin('DELETE', '/api/properties/not-a-uuid'),
    'not-a-uuid',
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

test('delete answers 403 for a cross-origin request', async () => {
  const response = await handleDeleteProperty(
    request('/api/properties/9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f', 'DELETE', {
      headers: { origin: 'https://evil.test' },
    }),
    '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f',
    deps(),
  )

  assert.equal(response.status, 403)
})

test('delete answers 400 for an unparsable id without querying', async () => {
  const response = await handleDeleteProperty(
    sameOrigin('DELETE', '/api/properties/not-a-uuid'),
    'not-a-uuid',
    deps(),
  )

  assert.equal(response.status, 400)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Property ID is required',
  })
})

test('delete answers 400 for an empty id', async () => {
  const response = await handleDeleteProperty(
    sameOrigin('DELETE', '/api/properties/'),
    '',
    deps(),
  )

  assert.equal(response.status, 400)
})

test('delete answers 503 when the database is unreachable', async () => {
  const error = Object.assign(new Error('connection terminated'), {
    code: 'CONNECTION_ENDED',
  })

  const response = await handleDeleteProperty(
    sameOrigin(
      'DELETE',
      '/api/properties/9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f',
    ),
    '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f',
    deps({ database: databaseFailing(error) }),
  )

  assert.equal(response.status, 503)
})

test('delete answers 500 for a query error', async () => {
  const response = await handleDeleteProperty(
    sameOrigin(
      'DELETE',
      '/api/properties/9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f',
    ),
    '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f',
    deps({
      database: databaseFailing(
        Object.assign(new Error('permission denied'), { code: '42501' }),
      ),
    }),
  )

  assert.equal(response.status, 500)
})

// DELETE without an id: a distinct handler that keeps the spec's 400 envelope,
// behind the same identity and origin gates.

test('delete without an id answers 401 without an identity', async () => {
  const response = await handleDeleteWithoutId(
    sameOrigin('DELETE', '/api/properties'),
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

test('delete without an id answers 403 for a cross-origin request', async () => {
  const response = await handleDeleteWithoutId(
    request('/api/properties', 'DELETE', {
      headers: { origin: 'https://evil.test' },
    }),
    deps(),
  )

  assert.equal(response.status, 403)
})

test('delete without an id answers the 400 envelope', async () => {
  const response = await handleDeleteWithoutId(
    sameOrigin('DELETE', '/api/properties'),
    deps(),
  )

  assert.equal(response.status, 400)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Property ID is required',
  })
})

// Property PATCH and nested wire reads.

const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const UNIT_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const ACCOUNT_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'

function propertyRow(overrides: Partial<PropertyRow> = {}): PropertyRow {
  return {
    id: PROPERTY_ID,
    name: 'Riverside Duplex',
    address: '12 River Road',
    type: 'residential',
    isActive: true,
    createdAt: new Date('2026-11-26T10:00:00.000Z'),
    ...overrides,
  }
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

interface FakePropertyResults {
  propertyRows?: PropertyRow[]
  updateRows?: PropertyRow[]
  unitRows?: PropertyUnitRow[]
  accountRows?: PropertyAccountRow[]
}

function fakePropertyDatabase(
  results: FakePropertyResults = {},
): () => AppDatabase {
  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          orderBy: () => {
            if (table === propertiesTable) return results.propertyRows ?? []
            if (table === propertyUnitsTable) return results.unitRows ?? []
            if (table === propertyAccountsTable)
              return results.accountRows ?? []
            return []
          },
          limit: () => [],
        }),
      }),
    }),
    update: (table: unknown) => ({
      set: () => ({
        where: () => ({
          returning: () => {
            assert.equal(table, propertiesTable)
            return results.updateRows ?? []
          },
        }),
      }),
    }),
  } as unknown as AppDatabase

  return () => db
}

const WIRE_UNIT = {
  id: UNIT_ID,
  propertyId: PROPERTY_ID,
  name: 'Unit 1',
  createdAt: '2026-11-26T10:00:00.000Z',
  updatedAt: '2026-11-26T11:00:00.000Z',
}

const WIRE_ACCOUNT = {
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
}

test('property list carries each property units and accounts', async () => {
  const response = await handleListProperties(
    request('/api/properties'),
    deps({
      database: fakePropertyDatabase({
        propertyRows: [propertyRow()],
        unitRows: [unitRow()],
        accountRows: [accountRow()],
      }),
    }),
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await readBody(response), {
    success: true,
    message: 'Properties fetched successfully',
    data: [
      {
        id: PROPERTY_ID,
        name: 'Riverside Duplex',
        address: '12 River Road',
        type: 'residential',
        units: [WIRE_UNIT],
        accounts: [WIRE_ACCOUNT],
        isActive: true,
        createdAt: '2026-11-26T10:00:00.000Z',
      },
    ],
  })
})

test('property update answers 401 without an identity', async () => {
  const response = await handleUpdateProperty(
    sameOrigin('PATCH', `/api/properties/${PROPERTY_ID}`, { name: 'New' }),
    PROPERTY_ID,
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

test('property update answers 403 for a cross-origin request', async () => {
  const response = await handleUpdateProperty(
    request(`/api/properties/${PROPERTY_ID}`, 'PATCH', {
      body: { name: 'New' },
      headers: { origin: 'https://evil.test' },
    }),
    PROPERTY_ID,
    deps(),
  )

  assert.equal(response.status, 403)
})

test('property update answers 400 for a malformed id without querying', async () => {
  const response = await handleUpdateProperty(
    sameOrigin('PATCH', '/api/properties/not-a-uuid', { name: 'New' }),
    'not-a-uuid',
    deps(),
  )

  assert.equal(response.status, 400)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Property ID is required',
  })
})

test('property update answers 400 for invalid JSON and an empty update', async () => {
  const badJson = await handleUpdateProperty(
    request(`/api/properties/${PROPERTY_ID}`, 'PATCH', {
      rawBody: 'not json',
      headers: { origin: APP_ORIGIN },
    }),
    PROPERTY_ID,
    deps(),
  )
  const empty = await handleUpdateProperty(
    sameOrigin('PATCH', `/api/properties/${PROPERTY_ID}`, {}),
    PROPERTY_ID,
    deps(),
  )

  assert.equal(badJson.status, 400)
  assert.equal(empty.status, 400)
})

test('property update answers 404 for an unknown or foreign property', async () => {
  const response = await handleUpdateProperty(
    sameOrigin('PATCH', `/api/properties/${PROPERTY_ID}`, { name: 'New' }),
    PROPERTY_ID,
    deps({ database: fakePropertyDatabase({ updateRows: [] }) }),
  )

  assert.equal(response.status, 404)
  assert.equal((await readBody(response)).success, false)
})

test('property update answers 200 with the nested property', async () => {
  const response = await handleUpdateProperty(
    sameOrigin('PATCH', `/api/properties/${PROPERTY_ID}`, {
      name: 'Updated Name',
      isActive: false,
    }),
    PROPERTY_ID,
    deps({
      database: fakePropertyDatabase({
        updateRows: [propertyRow({ name: 'Updated Name', isActive: false })],
        unitRows: [unitRow()],
        accountRows: [accountRow()],
      }),
    }),
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await readBody(response), {
    success: true,
    message: 'Property updated successfully',
    data: {
      id: PROPERTY_ID,
      name: 'Updated Name',
      address: '12 River Road',
      type: 'residential',
      units: [WIRE_UNIT],
      accounts: [WIRE_ACCOUNT],
      isActive: false,
      createdAt: '2026-11-26T10:00:00.000Z',
    },
  })
})

test('property update answers 503 and 500 for database failures', async () => {
  const unreachable = await handleUpdateProperty(
    sameOrigin('PATCH', `/api/properties/${PROPERTY_ID}`, { name: 'New' }),
    PROPERTY_ID,
    deps({
      database: databaseFailing(new DatabaseConfigError(['DATABASE_URL'])),
    }),
  )
  const broken = await handleUpdateProperty(
    sameOrigin('PATCH', `/api/properties/${PROPERTY_ID}`, { name: 'New' }),
    PROPERTY_ID,
    deps({
      database: databaseFailing(
        Object.assign(new Error('permission denied'), { code: '42501' }),
      ),
    }),
  )

  assert.equal(unreachable.status, 503)
  assert.equal(broken.status, 500)
})

test('create persists initial units and accounts in one transaction', async () => {
  const insertedTables: unknown[] = []
  let transactionCalls = 0
  let idCounter = 0
  const db = {
    transaction: async <T>(
      callback: (tx: unknown) => Promise<T>,
    ): Promise<T> => {
      transactionCalls += 1
      return callback(db)
    },
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => ({
        returning: async () => {
          insertedTables.push(table)
          if (table === propertiesTable) {
            return [propertyRow()]
          }
          idCounter += 1
          if (table === propertyUnitsTable) {
            return [
              unitRow({
                id: `unit-${idCounter}`,
                name: values.name as string,
                propertyId: values.propertyId as string,
              }),
            ]
          }
          return [
            accountRow({
              id: `account-${idCounter}`,
              propertyId: values.propertyId as string,
              unitId: (values.unitId as string | null) ?? null,
              label: values.label as string,
              provider: (values.provider as string | null) ?? null,
              accountNumber: (values.accountNumber as string | null) ?? null,
              meterNumber: (values.meterNumber as string | null) ?? null,
              notes: (values.notes as string | null) ?? null,
            }),
          ]
        },
      }),
    }),
  } as unknown as AppDatabase
  const response = await handleCreateProperty(
    sameOrigin('POST', '/api/properties', {
      ...validBody(),
      units: [
        {
          name: 'Unit 1',
          accounts: [{ label: 'Water', provider: 'Maynilad', notes: '   ' }],
        },
      ],
      accounts: [{ label: 'Electricity', provider: 'Meralco' }],
    }),
    deps({ database: () => db }),
  )

  assert.equal(response.status, 201)
  assert.equal(transactionCalls, 1)
  assert.deepEqual(
    insertedTables.map((table) => getTableName(table as never)),
    ['properties', 'property_units', 'property_accounts', 'property_accounts'],
  )
  const body = await readBody(response)
  const data = body.data as Record<string, unknown>
  assert.equal((data.units as unknown[]).length, 1)
  const accounts = data.accounts as Array<Record<string, unknown>>
  assert.equal(accounts.length, 2)
  assert.equal(accounts[0]?.label, 'Water')
  assert.equal(accounts[0]?.notes, null)
  assert.equal(accounts[0]?.unitId, 'unit-1')
  assert.equal(accounts[1]?.label, 'Electricity')
  assert.equal(accounts[1]?.unitId, null)
  assert.doesNotMatch(JSON.stringify(body), /owner/i)
})

test('create maps a duplicate unit unique violation to 400', async () => {
  const db = {
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        insert: () => ({
          values: () => ({
            returning: () => {
              throw Object.assign(new Error('duplicate key'), { code: '23505' })
            },
          }),
        }),
      }
      return callback(tx)
    },
  } as unknown as AppDatabase
  const response = await handleCreateProperty(
    sameOrigin('POST', '/api/properties', {
      ...validBody(),
      units: [{ name: 'Unit 1' }],
    }),
    deps({ database: () => db }),
  )

  assert.equal(response.status, 400)
  assert.equal((await readBody(response)).success, false)
})
