import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'

import {
  isAlreadyGone,
  paymentLabelsApi,
  paymentOccurrencesApi,
  paymentRemindersApi,
  propertiesApi,
  propertyAccountsApi,
  propertyLesseesApi,
  propertyUnitsApi,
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

const propertyUnit = {
  id: 'unit-one',
  propertyId: 'property-one',
  name: 'Unit 1',
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
} as const

const propertyAccount = {
  id: 'account-one',
  propertyId: 'property-one',
  unitId: 'unit-one',
  label: 'Water',
  provider: 'Maynilad',
  accountNumber: '68544368',
  meterNumber: null,
  notes: null,
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
} as const

const property = {
  id: 'property-one',
  name: 'One',
  address: '1 Main St',
  type: 'residential',
  units: [propertyUnit],
  accounts: [propertyAccount],
  isActive: true,
  createdAt: '2026-11-26T00:00:00.000Z',
} as const

const propertyLessee = {
  id: 'lessee-one',
  propertyId: 'property-one',
  unitId: 'unit-one',
  fullName: 'Ada Reyes',
  idType: 'Passport',
  idNumber: 'P1234567A',
  contactNumber: '+63 917 555 0100',
  previousAddress: '12 Old Road',
  leaseStart: '2026-01-01',
  leaseEnd: null,
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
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

test('updates a property through the same-origin item route', async (t) => {
  const calls = stubFetch(t, () => success(property))
  const changes = { name: 'Updated', isActive: false }

  const updated = await propertiesApi.update('property-one', changes)

  assert.equal(calls[0]?.url, '/api/properties/property-one')
  assert.equal(calls[0]?.init?.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), changes)
  assert.deepEqual(updated, property)
})

test('creates, updates, and removes a property unit', async (t) => {
  const calls = stubFetch(t, () =>
    success({ ...propertyUnit, name: 'Ground Floor' }, 201),
  )

  const created = await propertyUnitsApi.create({
    propertyId: 'property-one',
    name: 'Ground Floor',
  })
  await propertyUnitsApi.update('unit-one', { name: 'Ground Floor' })
  await propertyUnitsApi.remove('unit-one')

  assert.deepEqual(created, { ...propertyUnit, name: 'Ground Floor' })
  assert.equal(calls[0]?.url, '/api/property-units')
  assert.equal(calls[0]?.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
    propertyId: 'property-one',
    name: 'Ground Floor',
  })
  assert.equal(calls[1]?.url, '/api/property-units/unit-one')
  assert.equal(calls[1]?.init?.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), {
    name: 'Ground Floor',
  })
  assert.equal(calls[2]?.url, '/api/property-units/unit-one')
  assert.equal(calls[2]?.init?.method, 'DELETE')
})

test('creates, updates, and removes a property account', async (t) => {
  const calls = stubFetch(t, () => success(propertyAccount, 201))
  const input = {
    propertyId: 'property-one',
    unitId: 'unit-one',
    label: 'Water',
    provider: 'Maynilad',
  }

  const created = await propertyAccountsApi.create(input)
  await propertyAccountsApi.update('account-one', {
    label: 'Fiber',
    unitId: null,
  })
  await propertyAccountsApi.remove('account-one')

  assert.deepEqual(created, propertyAccount)
  assert.equal(calls[0]?.url, '/api/property-accounts')
  assert.equal(calls[0]?.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), input)
  assert.equal(calls[1]?.url, '/api/property-accounts/account-one')
  assert.equal(calls[1]?.init?.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), {
    label: 'Fiber',
    unitId: null,
  })
  assert.equal(calls[2]?.url, '/api/property-accounts/account-one')
  assert.equal(calls[2]?.init?.method, 'DELETE')
})

test('lists, creates, updates, and removes a property lessee', async (t) => {
  const calls = stubFetch(t, () => success(propertyLessee, 201))
  const input = {
    propertyId: 'property-one',
    unitId: 'unit-one',
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '+63 917 555 0100',
    previousAddress: '12 Old Road',
    leaseStart: '2026-01-01',
  }

  const listed = await propertyLesseesApi.getAll()
  const created = await propertyLesseesApi.create(input)
  await propertyLesseesApi.update('lessee-one', {
    contactNumber: null,
    leaseEnd: '2026-12-31',
  })
  await propertyLesseesApi.remove('lessee-one')

  assert.deepEqual(listed, propertyLessee)
  assert.deepEqual(created, propertyLessee)
  assert.equal(calls[0]?.url, '/api/property-lessees')
  assert.equal(calls[0]?.init?.credentials, 'same-origin')
  assert.equal(calls[1]?.url, '/api/property-lessees')
  assert.equal(calls[1]?.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), input)
  assert.equal(calls[2]?.url, '/api/property-lessees/lessee-one')
  assert.equal(calls[2]?.init?.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), {
    contactNumber: null,
    leaseEnd: '2026-12-31',
  })
  assert.equal(calls[3]?.url, '/api/property-lessees/lessee-one')
  assert.equal(calls[3]?.init?.method, 'DELETE')
})

test('rejects a property lessee call with the envelope message', async (t) => {
  stubFetch(t, () =>
    json(
      {
        message: 'Property lessee lessee-one not found',
        success: false,
      },
      404,
    ),
  )

  await assert.rejects(propertyLesseesApi.remove('lessee-one'), {
    message: 'Property lessee lessee-one not found',
  })
})

test('rejects a property unit or account call with the envelope message', async (t) => {
  stubFetch(t, () =>
    json(
      {
        message: 'Unit names must be unique within a property',
        success: false,
      },
      400,
    ),
  )

  await assert.rejects(
    propertyUnitsApi.update('unit-one', { name: 'Unit 2' }),
    { message: 'Unit names must be unique within a property' },
  )
  await assert.rejects(propertyAccountsApi.remove('account-one'), {
    message: 'Unit names must be unique within a property',
  })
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

test('keys the property lessees under their own root', () => {
  assert.deepEqual(queryKeys.propertyLessees.all, ['property-lessees'])
  assert.deepEqual(queryKeys.propertyLessees.lists(), [
    'property-lessees',
    'list',
  ])
  assert.deepEqual(queryKeys.propertyLessees.list(), [
    'property-lessees',
    'list',
  ])
  assert.deepEqual(queryKeys.propertyLessees.detail('lessee-one'), [
    'property-lessees',
    'detail',
    'lessee-one',
  ])
})

// The reminders client shares the same envelope, the same origin, and the same
// method-per-route shape. Labels, reminders, and occurrences each have their own
// query key root so invalidation stays narrow.

const label = {
  id: 'label-one',
  name: 'Realty Tax',
  category: 'Property Taxes',
  usageCount: 2,
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
} as const

const reminder = {
  id: 'reminder-one',
  propertyId: 'property-one',
  propertyName: 'One',
  labelId: 'label-one',
  labelName: 'Realty Tax',
  frequency: 'quarterly',
  startDate: '2026-02-15',
  endDate: null,
  dueDay: 15,
  defaultAmount: 4500,
  notes: null,
  nextDueDate: '2026-02-15',
  horizonEnd: '2036-12-13',
  createdAt: '2026-11-26T00:00:00.000Z',
  updatedAt: '2026-11-26T00:00:00.000Z',
} as const

test('requests the labels list on the same-origin collection route', async (t) => {
  const calls = stubFetch(t, () => success([label]))

  const labels = await paymentLabelsApi.getAll()

  assert.equal(calls[0]?.url, '/api/payment-labels')
  assert.equal(calls[0]?.init?.credentials, 'same-origin')
  assert.deepEqual(labels, [label])
})

test('creates a label with its body as JSON', async (t) => {
  const calls = stubFetch(t, () => success(label, 201))
  const input = { name: 'Realty Tax', category: 'Property Taxes' }

  await paymentLabelsApi.create(input)

  assert.equal(calls[0]?.url, '/api/payment-labels')
  assert.equal(calls[0]?.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), input)
})

test('updates a label through the same-origin item route', async (t) => {
  const calls = stubFetch(t, () => success(label))

  await paymentLabelsApi.update('label-one', { name: 'Realty Tax 2027' })

  assert.equal(calls[0]?.url, '/api/payment-labels/label-one')
  assert.equal(calls[0]?.init?.method, 'PATCH')
})

test('rejects a label create that fails with the envelope 409', async (t) => {
  stubFetch(t, () =>
    json(
      { message: 'Payment label label-one is still used', success: false },
      409,
    ),
  )

  await assert.rejects(paymentLabelsApi.remove('label-one'), {
    message: 'Payment label label-one is still used',
  })
})

test('reads one reminder with its occurrences', async (t) => {
  const calls = stubFetch(t, () => success({ ...reminder, occurrences: [] }))

  const detail = await paymentRemindersApi.getById('reminder-one')

  assert.equal(calls[0]?.url, '/api/payment-reminders/reminder-one')
  assert.deepEqual(detail.occurrences, [])
})

test('creates a reminder through the same-origin collection route', async (t) => {
  const calls = stubFetch(t, () => success(reminder, 201))

  await paymentRemindersApi.create({
    propertyId: 'property-one',
    labelId: 'label-one',
    frequency: 'quarterly',
    startDate: '2026-02-15',
    dueDay: 15,
    defaultAmount: 4500,
  })

  assert.equal(calls[0]?.url, '/api/payment-reminders')
  assert.equal(calls[0]?.init?.method, 'POST')
})

test('patches an occurrence through its item route', async (t) => {
  const calls = stubFetch(t, () =>
    success({
      id: 'occurrence-one',
      reminderId: 'reminder-one',
      dueDate: '2026-02-15',
      expectedAmount: 4500,
      status: 'paid',
      paidDate: '2026-02-16',
      paidAmount: 4500,
      linkedTransactionId: null,
      createdAt: '2026-11-26T00:00:00.000Z',
      updatedAt: '2026-11-26T00:00:00.000Z',
    }),
  )

  await paymentOccurrencesApi.update('occurrence-one', { status: 'paid' })

  assert.equal(calls[0]?.url, '/api/payment-occurrences/occurrence-one')
  assert.equal(calls[0]?.init?.method, 'PATCH')
})

test('keys the reminders under their own roots', () => {
  assert.deepEqual(queryKeys.paymentLabels.lists(), ['payment-labels', 'list'])
  assert.deepEqual(queryKeys.paymentReminders.lists(), [
    'payment-reminders',
    'list',
  ])
  assert.deepEqual(queryKeys.paymentReminders.detail('reminder-one'), [
    'payment-reminders',
    'detail',
    'reminder-one',
  ])
  assert.deepEqual(queryKeys.paymentOccurrences.list('reminder-one'), [
    'payment-occurrences',
    'list',
    { reminderId: 'reminder-one' },
  ])
})
