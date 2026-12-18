import assert from 'node:assert/strict'
import { test } from 'node:test'

import { queryKeys } from './api-client.ts'
import {
  invalidatePropertiesQueries,
  invalidatePropertyDeletionQueries,
  invalidatePropertyLesseesQueries,
} from './propertyQueries.ts'

// Property mutations refresh the properties query; a property delete also
// refreshes the ledger because the database cascade removes its entries.

function fakeClient() {
  const calls: unknown[] = []
  const client = {
    invalidateQueries: async (filters: unknown) => {
      calls.push(filters)
    },
  }

  return { calls, client }
}

test('property mutation invalidation targets the properties query root', async () => {
  const { calls, client } = fakeClient()

  await invalidatePropertiesQueries(client as never)

  assert.deepEqual(calls, [{ queryKey: queryKeys.properties.all }])
})

test('property lessee mutation invalidation targets the lessees query root', async () => {
  const { calls, client } = fakeClient()

  await invalidatePropertyLesseesQueries(client as never)

  assert.deepEqual(calls, [{ queryKey: queryKeys.propertyLessees.all }])
})

test('property deletion invalidation refreshes properties, the ledger, and lessees', async () => {
  const { calls, client } = fakeClient()

  await invalidatePropertyDeletionQueries(client as never)

  assert.deepEqual(calls, [
    { queryKey: queryKeys.properties.all },
    { queryKey: queryKeys.transactions.all },
    { queryKey: queryKeys.propertyLessees.all },
  ])
})
