import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  properties as propertiesTable,
  transactions as transactionsTable,
} from '../../../db/schema.ts'
import type { AppDatabase } from '../db.ts'
import { DatabaseConfigError } from '../db.ts'
import {
  handleCreateTransaction,
  handleDeleteTransaction,
  handleListTransactions,
} from './transaction-routes.ts'
import type { TransactionRouteDeps } from './transaction-routes.ts'
import type { TransactionRow } from './transactions.ts'

// The ledger route boundary's status matrix, without a database or a network.
// Identity and the database are the collaborators; validation, the idempotent
// create mapping, and the 404 rule have their own tests in transactions.test.ts.

const OWNER = '0f8fad5b-d9cb-469f-a165-70867728950e'
const OTHER_OWNER = '3b7d4f7c-5a1e-4d76-9a1f-2c9b8e6a4d10'
const PROPERTY_ID = '9b1c3f22-6a1e-4f8f-9f0e-2c3b4a5d6e7f'
const TRANSACTION_ID = 'c4d5e6f7-a8b9-4c0d-8e1f-2a3b4c5d6e7f'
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
      delete: fail,
    }) as unknown as AppDatabase
}

interface FakeResults {
  propertyRows?: unknown[]
  listRows?: unknown[]
  insertRows?: unknown[]
  existingRows?: unknown[]
  deleteRows?: unknown[]
}

interface FakeDatabase {
  database: () => AppDatabase
  insertedValues: () => Record<string, unknown> | null
}

/**
 * A drizzle-shaped stub: each builder terminal answers the rows the test
 * supplies. `properties` selects answer the ownership probe; `transactions`
 * selects answer the list or the duplicate lookup depending on the terminal.
 */
function fakeDatabase(results: FakeResults = {}): FakeDatabase {
  let inserted: Record<string, unknown> | null = null

  const db = {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          orderBy: () => results.listRows ?? [],
          limit: () =>
            table === propertiesTable
              ? (results.propertyRows ?? [])
              : (results.existingRows ?? []),
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>) => {
        assert.equal(table, transactionsTable)
        inserted = values

        return {
          onConflictDoNothing: () => ({
            returning: () => results.insertRows ?? [],
          }),
        }
      },
    }),
    delete: (table: unknown) => ({
      where: () => ({
        returning: () => {
          assert.equal(table, transactionsTable)

          return results.deleteRows ?? []
        },
      }),
    }),
  } as unknown as AppDatabase

  return { database: () => db, insertedValues: () => inserted }
}

function deps(
  overrides: Partial<TransactionRouteDeps> = {},
): TransactionRouteDeps {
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
    headers = {},
  }: { body?: unknown; headers?: Record<string, string> } = {},
): Request {
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

function sameOrigin(method: string, path: string, body?: unknown): Request {
  return request(path, method, { body, headers: { origin: APP_ORIGIN } })
}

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

function transactionRow(
  overrides: Partial<TransactionRow> = {},
): TransactionRow {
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

function wireRow() {
  return {
    id: TRANSACTION_ID,
    propertyId: PROPERTY_ID,
    date: '2026-03-01',
    description: 'March rent',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
    createdAt: '2026-11-26T10:00:00.000Z',
  }
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>
}

// GET: the caller's rows, mapped to the wire shape with no owner.

test('list answers 200 with the caller rows', async () => {
  const response = await handleListTransactions(
    request('/api/transactions'),
    deps({
      database: fakeDatabase({ listRows: [transactionRow()] }).database,
    }),
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await readBody(response), {
    success: true,
    message: 'Transactions fetched successfully',
    data: [wireRow()],
  })
})

test('list serialises no owner field', async () => {
  const response = await handleListTransactions(
    request('/api/transactions'),
    deps({
      database: fakeDatabase({ listRows: [transactionRow()] }).database,
    }),
  )
  const body = await readBody(response)
  const serialised = JSON.stringify(body)

  assert.doesNotMatch(serialised, /owner/i)
})

test('list answers 401 without an identity', async () => {
  const response = await handleListTransactions(
    request('/api/transactions'),
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Unauthorized',
  })
})

test('list answers 503 when the key set is unavailable', async () => {
  const response = await handleListTransactions(
    request('/api/transactions'),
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

  const response = await handleListTransactions(
    request('/api/transactions'),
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

  const response = await handleListTransactions(
    request('/api/transactions'),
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

// POST: identity, then the same-origin gate, then validation, then the owned
// property, then the idempotent insert.

test('create answers 401 without an identity', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody()),
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

test('create answers 403 for a cross-origin request', async () => {
  const response = await handleCreateTransaction(
    request('/api/transactions', 'POST', {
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
  const response = await handleCreateTransaction(
    request('/api/transactions', 'POST', { body: validBody() }),
    deps(),
  )

  assert.equal(response.status, 403)
})

test('create answers 400 for an unparsable JSON body', async () => {
  const response = await handleCreateTransaction(
    new Request(`${APP_ORIGIN}/api/transactions`, {
      method: 'POST',
      headers: { origin: APP_ORIGIN, 'content-type': 'application/json' },
      body: 'not json',
    }),
    deps(),
  )

  assert.equal(response.status, 400)
})

test('create answers 400 for a missing propertyId without querying', async () => {
  const body = validBody()
  delete (body as Record<string, unknown>).propertyId

  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', body),
    deps(),
  )

  assert.equal(response.status, 400)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Property ID is required',
  })
})

test('create answers 400 for an impossible date without querying', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody({ date: '2026-02-30' })),
    deps(),
  )

  assert.equal(response.status, 400)
  assert.equal((await readBody(response)).success, false)
})

test('create answers 404 for an unknown or foreign property', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody()),
    deps({ database: fakeDatabase({ propertyRows: [] }).database }),
  )

  assert.equal(response.status, 404)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: `Property ${PROPERTY_ID} not found`,
  })
})

test('create answers 201 with the new row', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody()),
    deps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        insertRows: [transactionRow()],
      }).database,
    }),
  )

  assert.equal(response.status, 201)
  assert.deepEqual(await readBody(response), {
    success: true,
    message: 'Transaction created successfully',
    data: wireRow(),
  })
})

test('create writes the verified owner, never the body owner', async () => {
  const fake = fakeDatabase({
    propertyRows: [{ id: PROPERTY_ID }],
    insertRows: [transactionRow()],
  })

  await handleCreateTransaction(
    sameOrigin(
      'POST',
      '/api/transactions',
      validBody({ ownerId: OTHER_OWNER, owner_id: OTHER_OWNER }),
    ),
    deps({ database: fake.database }),
  )

  assert.equal(fake.insertedValues()?.ownerId, OWNER)
})

test('create answers 200 with the existing row for a repeated id', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody({ id: TRANSACTION_ID })),
    deps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        insertRows: [],
        existingRows: [transactionRow()],
      }).database,
    }),
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await readBody(response), {
    success: true,
    message: 'Transaction already exists',
    data: wireRow(),
  })
})

test('create answers 500 when the conflict has no existing row', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody({ id: TRANSACTION_ID })),
    deps({
      database: fakeDatabase({
        propertyRows: [{ id: PROPERTY_ID }],
        insertRows: [],
        existingRows: [],
      }).database,
    }),
  )

  assert.equal(response.status, 500)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Internal server error',
  })
})

test('create answers 503 when the database is unreachable', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody()),
    deps({
      database: databaseFailing(new DatabaseConfigError(['DATABASE_URL'])),
    }),
  )

  assert.equal(response.status, 503)
})

test('create answers 500 for a query error', async () => {
  const response = await handleCreateTransaction(
    sameOrigin('POST', '/api/transactions', validBody()),
    deps({
      database: databaseFailing(
        Object.assign(new Error('bad statement'), { code: '42601' }),
      ),
    }),
  )

  assert.equal(response.status, 500)
})

// DELETE: identity, origin, then id parsing. An unparsable id is a 400 and
// never reaches the query; an unknown and a foreign id are the identical 404.

test('delete answers 401 without an identity', async () => {
  const response = await handleDeleteTransaction(
    sameOrigin('DELETE', '/api/transactions/not-a-uuid'),
    'not-a-uuid',
    deps({ identity: async () => ({ ok: false, status: 401 }) }),
  )

  assert.equal(response.status, 401)
})

test('delete answers 403 for a cross-origin request', async () => {
  const response = await handleDeleteTransaction(
    request(`/api/transactions/${TRANSACTION_ID}`, 'DELETE', {
      headers: { origin: 'https://evil.test' },
    }),
    TRANSACTION_ID,
    deps(),
  )

  assert.equal(response.status, 403)
})

test('delete answers 400 for an unparsable id without querying', async () => {
  const response = await handleDeleteTransaction(
    sameOrigin('DELETE', '/api/transactions/not-a-uuid'),
    'not-a-uuid',
    deps(),
  )

  assert.equal(response.status, 400)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: 'Transaction ID is required',
  })
})

test('delete answers 404 for an unknown id', async () => {
  const response = await handleDeleteTransaction(
    sameOrigin('DELETE', `/api/transactions/${TRANSACTION_ID}`),
    TRANSACTION_ID,
    deps({ database: fakeDatabase({ deleteRows: [] }).database }),
  )

  assert.equal(response.status, 404)
  assert.deepEqual(await readBody(response), {
    success: false,
    message: `Transaction ${TRANSACTION_ID} not found`,
  })
})

test('delete answers the identical 404 envelope for a foreign id', async () => {
  const unknown = await handleDeleteTransaction(
    sameOrigin('DELETE', `/api/transactions/${TRANSACTION_ID}`),
    TRANSACTION_ID,
    deps({ database: fakeDatabase({ deleteRows: [] }).database }),
  )
  const foreign = await handleDeleteTransaction(
    sameOrigin('DELETE', `/api/transactions/${TRANSACTION_ID}`),
    TRANSACTION_ID,
    deps({ database: fakeDatabase({ deleteRows: [] }).database }),
  )

  assert.equal(unknown.status, foreign.status)
  const unknownBody = await readBody(unknown)
  const foreignBody = await readBody(foreign)

  assert.deepEqual(unknownBody, foreignBody)
  assert.equal(foreignBody.success, false)
})

test('delete answers 200 on a hit', async () => {
  const response = await handleDeleteTransaction(
    sameOrigin('DELETE', `/api/transactions/${TRANSACTION_ID}`),
    TRANSACTION_ID,
    deps({
      database: fakeDatabase({ deleteRows: [{ id: TRANSACTION_ID }] }).database,
    }),
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await readBody(response), {
    success: true,
    message: 'Transaction deleted successfully',
  })
})

test('delete answers 503 when the database is unreachable', async () => {
  const error = Object.assign(new Error('connection terminated'), {
    code: 'CONNECTION_ENDED',
  })

  const response = await handleDeleteTransaction(
    sameOrigin('DELETE', `/api/transactions/${TRANSACTION_ID}`),
    TRANSACTION_ID,
    deps({ database: databaseFailing(error) }),
  )

  assert.equal(response.status, 503)
})

test('delete answers 500 for a query error', async () => {
  const response = await handleDeleteTransaction(
    sameOrigin('DELETE', `/api/transactions/${TRANSACTION_ID}`),
    TRANSACTION_ID,
    deps({
      database: databaseFailing(
        Object.assign(new Error('permission denied'), { code: '42501' }),
      ),
    }),
  )

  assert.equal(response.status, 500)
})
