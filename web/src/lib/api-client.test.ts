import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'

import {
  isAlreadyGone,
  propertiesApi,
  queryKeys,
  transactionsApi,
} from './api-client.ts'

// The client's wire contract after the routes moved beside the pages (web-app
// spec "Property calls stay on the app's origin"): every properties call is a
// same-origin `/api` request whose session cookie the browser sends, no token
// is attached, a successful envelope is read, and a failed or unreadable
// answer rejects instead of passing for an empty record.

type FetchCall = {
  url: string
  init: RequestInit | undefined
}

function stubFetch(
  t: TestContext,
  respond: () => Response | Promise<Response>,
): FetchCall[] {
  const calls: FetchCall[] = []

  t.mock.method(
    globalThis,
    'fetch',
    async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init })

      return respond()
    },
  )

  return calls
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function success<T>(data: T, status = 200): Response {
  return json({ message: 'ok', success: true, data }, status)
}

const property = {
  id: 'property-one',
  name: 'One',
  address: '1 Main St',
  type: 'residential',
  units: 2,
  isActive: true,
  createdAt: '2026-11-26T00:00:00.000Z',
} as const

test("requests the properties list on the app's own origin", async (t) => {
  const calls = stubFetch(t, () => success([]))

  await propertiesApi.getAll()

  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, '/api/properties')
  assert.equal(calls[0]?.init?.credentials, 'same-origin')
})

test('sends no Authorization header', async (t) => {
  const calls = stubFetch(t, () => success([]))

  await propertiesApi.getAll()

  const headers = new Headers(calls[0]?.init?.headers)

  assert.equal(headers.get('Authorization'), null)
})

test('creates a property through the same-origin collection route', async (t) => {
  const calls = stubFetch(t, () => success(property, 201))

  await propertiesApi.create({
    name: 'One',
    address: '1 Main St',
    type: 'residential',
  })

  assert.equal(calls[0]?.url, '/api/properties')
  assert.equal(calls[0]?.init?.method, 'POST')
})

test('deletes a property through the same-origin item route', async (t) => {
  const calls = stubFetch(t, () => success(undefined))

  await propertiesApi.delete('property-one')

  assert.equal(calls[0]?.url, '/api/properties/property-one')
  assert.equal(calls[0]?.init?.method, 'DELETE')
})

test('returns the data from a successful envelope', async (t) => {
  stubFetch(t, () => success([property]))

  const properties = await propertiesApi.getAll()

  assert.deepEqual(properties, [property])
})

test('rejects with the envelope message when the call is unsuccessful', async (t) => {
  stubFetch(t, () =>
    json(
      {
        message: 'The database is temporarily unavailable. Try again shortly.',
        success: false,
      },
      503,
    ),
  )

  await assert.rejects(propertiesApi.getAll(), {
    message: 'The database is temporarily unavailable. Try again shortly.',
  })
})

test('rejects a non-JSON response with the app message', async (t) => {
  stubFetch(
    t,
    () =>
      new Response('<html>Not found</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
  )

  await assert.rejects(propertiesApi.getAll(), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(
      error.message,
      'The server sent an unreadable response. Try again shortly.',
    )

    return true
  })
})

test('rejects when the network request fails', async (t) => {
  stubFetch(t, () => {
    throw new TypeError('fetch failed')
  })

  await assert.rejects(propertiesApi.getAll(), TypeError)
})

const transaction = {
  id: 'transaction-one',
  propertyId: 'property-one',
  date: '2026-11-26',
  description: 'Rent',
  category: 'Rent',
  type: 'income',
  amount: 1250.5,
  createdAt: '2026-11-26T00:00:00.000Z',
} as const

test("requests the transactions list on the app's own origin", async (t) => {
  const calls = stubFetch(t, () => success([]))

  await transactionsApi.getAll()

  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.url, '/api/transactions')
  assert.equal(calls[0]?.init?.credentials, 'same-origin')
})

test('returns the rows from a successful transaction envelope', async (t) => {
  stubFetch(t, () => success([transaction]))

  const transactions = await transactionsApi.getAll()

  assert.deepEqual(transactions, [transaction])
})

test('creates a transaction through the same-origin collection route', async (t) => {
  const calls = stubFetch(t, () => success(transaction, 201))

  await transactionsApi.create({
    propertyId: 'property-one',
    date: '2026-11-26',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1250.5,
  })

  assert.equal(calls[0]?.url, '/api/transactions')
  assert.equal(calls[0]?.init?.method, 'POST')
})

test('sends the transaction create body as JSON', async (t) => {
  const calls = stubFetch(t, () => success(transaction, 201))
  const input = {
    propertyId: 'property-one',
    date: '2026-11-26',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1250.5,
  } as const

  await transactionsApi.create(input)

  const headers = new Headers(calls[0]?.init?.headers)

  assert.equal(headers.get('Content-Type'), 'application/json')
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), input)
})

test('returns the created transaction from a successful envelope', async (t) => {
  stubFetch(t, () => success(transaction, 201))

  const created = await transactionsApi.create({
    propertyId: 'property-one',
    date: '2026-11-26',
    description: 'Rent',
    category: 'Rent',
    type: 'income',
    amount: 1250.5,
  })

  assert.deepEqual(created, transaction)
})

test('removes a transaction through the same-origin item route', async (t) => {
  const calls = stubFetch(t, () => success(undefined))

  await transactionsApi.remove('transaction-one')

  assert.equal(calls[0]?.url, '/api/transactions/transaction-one')
  assert.equal(calls[0]?.init?.method, 'DELETE')
})

test('rejects with the envelope message when a transaction call is unsuccessful', async (t) => {
  stubFetch(t, () =>
    json(
      {
        message: 'Property 00000000-0000-0000-0000-000000000000 not found',
        success: false,
      },
      404,
    ),
  )

  await assert.rejects(transactionsApi.remove('transaction-one'), {
    message: 'Property 00000000-0000-0000-0000-000000000000 not found',
  })
})

test('rejects an unreadable transaction response with the app message', async (t) => {
  stubFetch(
    t,
    () =>
      new Response('<html>Not found</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
  )

  await assert.rejects(transactionsApi.getAll(), (error: unknown) => {
    assert.ok(error instanceof Error)
    assert.equal(
      error.message,
      'The server sent an unreadable response. Try again shortly.',
    )

    return true
  })
})

// A delete's 404 means the row is not there — the delete's own goal. The
// client must read that answer as done, not as a failure, while every other
// rejected call keeps being a failure.
test('treats a 404 on a transaction delete as already gone', async (t) => {
  stubFetch(t, () =>
    json(
      { message: 'Transaction transaction-one not found', success: false },
      404,
    ),
  )

  await assert.rejects(transactionsApi.remove('transaction-one'), (error) => {
    assert.ok(isAlreadyGone(error))

    return true
  })
})

test('does not treat a failed transaction delete as already gone', async (t) => {
  stubFetch(t, () =>
    json(
      { message: 'The database is temporarily unavailable.', success: false },
      503,
    ),
  )

  await assert.rejects(transactionsApi.remove('transaction-one'), (error) => {
    assert.equal(isAlreadyGone(error), false)

    return true
  })
})

test('does not treat an error without a status as already gone', () => {
  assert.equal(isAlreadyGone(new Error('Transaction not found')), false)
})

// The ledger hooks key the owner's list under this shape; the mutations
// invalidate the same key so every mounted ledger refetches.
test('keys the ledger list under the transactions list keys', () => {
  assert.deepEqual(queryKeys.transactions.lists(), ['transactions', 'list'])
})
