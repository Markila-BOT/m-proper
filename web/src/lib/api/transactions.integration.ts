// web/src/lib/api/transactions.integration.ts
/**
 * Real-database checks for the ledger routes: owner scoping, the idempotent
 * client id, ordering, and the 404 delete rule.
 *
 * These run only when the process environment supplies a database and both
 * seeded landlord ids; otherwise the test is skipped with a printed notice so
 * `test:unit` stays offline. Run them with:
 *
 *   DATABASE_URL='postgresql://…' \
 *   TEST_OWNER_A_ID='<seeded landlord A uuid>' \
 *   TEST_OWNER_B_ID='<seeded landlord B uuid>' \
 *   pnpm --filter web test:integration
 *
 * What it touches: a property and a few ledger entries it creates itself,
 * named `api-integration-<tag>-…` with a fresh tag per run. Cleanup deletes by
 * that prefix even when an assertion panics; the property cascade removes its
 * entries. It never reads, updates, or deletes an existing row, and it runs no
 * migrations.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

import { closeDatabase, createDatabase } from '../db.ts'
import type { DatabaseConnection } from '../db.ts'
import type { ApiEnvelope } from './envelope.ts'
import type { Property, Transaction } from '../domain.ts'
import { handleCreateProperty } from './routes.ts'
import type { PropertyRouteDeps } from './routes.ts'
import {
  handleCreateTransaction,
  handleDeleteTransaction,
  handleListTransactions,
} from './transaction-routes.ts'
import type { TransactionRouteDeps } from './transaction-routes.ts'

const APP_ORIGIN = 'https://app.test'
const NAME_PREFIX = 'api-integration'

function envValue(name: string): string | null {
  const value = process.env[name]?.trim()

  return value ? value : null
}

function ownerId(name: string): string | null {
  const value = envValue(name)

  if (!value) {
    return null
  }

  const canonical =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

  return canonical.test(value) ? value.toLowerCase() : null
}

function skipNotice(): string | null {
  if (!envValue('DATABASE_URL')) {
    return 'DATABASE_URL is not set; this test needs the Supabase Postgres it names'
  }

  if (!ownerId('TEST_OWNER_A_ID') || !ownerId('TEST_OWNER_B_ID')) {
    return 'TEST_OWNER_A_ID and TEST_OWNER_B_ID must hold seeded landlord ids (see `pnpm run seed:auth`)'
  }

  return null
}

interface Identities {
  property: PropertyRouteDeps
  transaction: TransactionRouteDeps
}

function identitiesFor(
  userId: string,
  connection: DatabaseConnection,
): Identities {
  const identity = async () => ({
    ok: true as const,
    identity: { userId, email: null },
  })

  return {
    property: { identity, database: () => connection.db },
    transaction: { identity, database: () => connection.db },
  }
}

function propertyCreateRequest(payload: unknown): Request {
  return new Request(`${APP_ORIGIN}/api/properties`, {
    method: 'POST',
    headers: { origin: APP_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

function transactionCreateRequest(payload: unknown): Request {
  return new Request(`${APP_ORIGIN}/api/transactions`, {
    method: 'POST',
    headers: { origin: APP_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

function listRequest(): Request {
  return new Request(`${APP_ORIGIN}/api/transactions`)
}

function deleteRequest(id: string): Request {
  return new Request(`${APP_ORIGIN}/api/transactions/${id}`, {
    method: 'DELETE',
    headers: { origin: APP_ORIGIN },
  })
}

async function envelope<T>(response: Response): Promise<ApiEnvelope<T>> {
  return (await response.json()) as ApiEnvelope<T>
}

type Entry = Omit<Transaction, 'id' | 'createdAt'>

const skip = skipNotice()

if (skip) {
  console.log(`transactions integration test skipped: ${skip}`)
  test('transactions integration (real database)', { skip }, () => {})
} else {
  test('scopes ledger rows, makes the client id idempotent, and orders by date then id', async () => {
    const databaseUrl = envValue('DATABASE_URL')
    const ownerA = ownerId('TEST_OWNER_A_ID')
    const ownerB = ownerId('TEST_OWNER_B_ID')

    assert.ok(databaseUrl)
    assert.ok(ownerA)
    assert.ok(ownerB)

    const tag = randomUUID().replaceAll('-', '')
    const prefix = `${NAME_PREFIX}-${tag}-`
    const connection = createDatabase(databaseUrl)

    try {
      const a = identitiesFor(ownerA, connection)
      const b = identitiesFor(ownerB, connection)

      const propertyA = await createProperty(
        a.property,
        `${prefix}a`,
        `${prefix}a address`,
      )
      const propertyB = await createProperty(
        b.property,
        `${prefix}b`,
        `${prefix}b address`,
      )

      // A new entry is 201 and carries the two-decimal amount as a number.
      const later = await createEntry(a.transaction, {
        propertyId: propertyA.id,
        date: '2026-03-02',
        description: `${prefix}later`,
        category: 'Rent',
        type: 'income',
        amount: 1450.5,
      })
      assert.deepEqual(later.entry, {
        propertyId: propertyA.id,
        date: '2026-03-02',
        description: `${prefix}later`,
        category: 'Rent',
        type: 'income',
        amount: 1450.5,
      })

      const earlier = await createEntry(a.transaction, {
        propertyId: propertyA.id,
        date: '2026-03-01',
        description: `${prefix}earlier`,
        category: 'Repair',
        type: 'expense',
        amount: 10.1,
      })

      // A client id is honoured; a repeat of it answers 200 with the same row
      // and persists no duplicate.
      const clientId = randomUUID()
      const shared: Entry = {
        propertyId: propertyA.id,
        date: '2026-03-03',
        description: `${prefix}shared`,
        category: 'Rent',
        type: 'income',
        amount: 800,
      }
      const created = await createEntry(a.transaction, {
        ...shared,
        id: clientId,
      })
      assert.equal(created.status, 201)
      assert.equal(created.id, clientId)

      const repeated = await createEntry(a.transaction, {
        ...shared,
        id: clientId,
        description: `${prefix}changed`,
        amount: 999,
      })
      assert.equal(repeated.status, 200)
      assert.equal(repeated.id, clientId)
      assert.deepEqual(repeated.entry, created.entry)

      const listedA = await listEntries(a.transaction)
      const sharedRows = listedA.filter((row) => row.id === clientId)
      assert.equal(sharedRows.length, 1, 'the repeated id must not duplicate')

      // Ordering is date ascending, then id.
      const ours = listedA.filter((row) => row.description.startsWith(prefix))
      assert.deepEqual(
        ours.map((row) => row.description),
        [`${prefix}earlier`, `${prefix}later`, `${prefix}shared`],
      )

      // The same id under another owner is a separate row with its own
      // property, and neither owner sees the other's row.
      const other = await createEntry(b.transaction, {
        ...shared,
        id: clientId,
        propertyId: propertyB.id,
        amount: 900,
      })
      assert.equal(other.status, 201)
      assert.equal(other.id, clientId)
      assert.notDeepEqual(other.entry, created.entry)

      const listedB = await listEntries(b.transaction)
      assert.ok(listedB.some((row) => row.id === clientId))
      assert.ok(
        !listedB.some((row) => row.description === `${prefix}earlier`),
        "owner A's entries must not leak into owner B's listing",
      )
      assert.ok(
        !listedA.some(
          (row) => row.id === clientId && row.propertyId === propertyB.id,
        ),
        "owner B's row must not leak into owner A's listing",
      )

      // A foreign delete and an unknown id are the same 404 without data. The
      // target is an id only owner A holds, so B's own same-id row is not the
      // one being addressed.
      const foreign = await handleDeleteTransaction(
        deleteRequest(earlier.id),
        earlier.id,
        b.transaction,
      )
      const unknownId = randomUUID()
      const unknown = await handleDeleteTransaction(
        deleteRequest(unknownId),
        unknownId,
        b.transaction,
      )

      assert.equal(foreign.status, 404)
      assert.equal(unknown.status, 404)
      const foreignBody = await envelope(foreign)
      const unknownBody = await envelope(unknown)
      assert.equal(foreignBody.success, false)
      assert.equal(unknownBody.success, false)
      assert.equal(Object.hasOwn(foreignBody, 'data'), false)
      assert.equal(Object.hasOwn(unknownBody, 'data'), false)

      const afterForeign = await listEntries(a.transaction)
      assert.ok(
        afterForeign.some((row) => row.id === earlier.id),
        'a foreign delete must leave the row in place',
      )

      // The owner's own delete removes exactly that row; a repeat is the
      // already-gone 404.
      const deleted = await handleDeleteTransaction(
        deleteRequest(created.id),
        created.id,
        a.transaction,
      )
      assert.equal(deleted.status, 200)
      assert.deepEqual(await envelope(deleted), {
        success: true,
        message: 'Transaction deleted successfully',
      })

      const again = await handleDeleteTransaction(
        deleteRequest(created.id),
        created.id,
        a.transaction,
      )
      assert.equal(again.status, 404)

      const afterDelete = await listEntries(a.transaction)
      assert.ok(!afterDelete.some((row) => row.id === created.id))
      assert.ok(afterDelete.some((row) => row.id === earlier.id))

      // The wire carries no owner in any convention.
      assert.doesNotMatch(JSON.stringify(listedA), /owner/i)
    } finally {
      // Only this run's rows: the prefix carries a fresh tag.
      try {
        await connection.client`delete from transactions where description like ${prefix + '%'}`
        await connection.client`delete from properties where name like ${prefix + '%'}`
      } finally {
        await connection.client.end({ timeout: 5 })
        await closeDatabase()
      }
    }
  })
}

async function createProperty(
  deps: PropertyRouteDeps,
  name: string,
  address: string,
): Promise<Property> {
  const response = await handleCreateProperty(
    propertyCreateRequest({
      name,
      address,
      type: 'residential',
    }),
    deps,
  )

  assert.equal(response.status, 201)
  const property = (await envelope<Property>(response)).data

  assert.ok(property)

  return property
}

async function createEntry(
  deps: TransactionRouteDeps,
  payload: Record<string, unknown>,
): Promise<{ status: number; id: string; entry: Entry }> {
  const response = await handleCreateTransaction(
    transactionCreateRequest(payload),
    deps,
  )

  assert.ok(response.status === 201 || response.status === 200)
  const body = await envelope<Transaction>(response)

  assert.ok(body.data)

  const { id, createdAt: _createdAt, ...entry } = body.data

  return { status: response.status, id, entry }
}

async function listEntries(deps: TransactionRouteDeps): Promise<Transaction[]> {
  const response = await handleListTransactions(listRequest(), deps)

  assert.equal(response.status, 200)

  return (await envelope<Transaction[]>(response)).data ?? []
}
