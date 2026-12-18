// web/src/lib/api/properties.integration.ts
/**
 * Real-database checks for the properties, units, and accounts routes, ported
 * in intent from `api/tests/ownership.rs` and extended for `property-accounts`.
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
 * What it touches: only rows it creates itself, named `api-integration-<tag>-…`
 * with a fresh tag per run. Cleanup matches that prefix even when an assertion
 * panics. It never reads, updates, or deletes an existing row, and it runs no
 * migrations.
 *
 * The direct Data API refusal (a `/rest/v1/...` request) is proven by the
 * acceptance suite, which owns the network; this file never calls it.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

import { closeDatabase, createDatabase } from '../db.ts'
import type { DatabaseConnection } from '../db.ts'
import type { ApiEnvelope } from './envelope.ts'
import type { Property } from '../domain.ts'
import {
  handleCreateProperty,
  handleDeleteProperty,
  handleListProperties,
  handleUpdateProperty,
} from './routes.ts'
import type { PropertyRouteDeps } from './routes.ts'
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

function depsFor(
  userId: string,
  connection: DatabaseConnection,
): PropertyRouteDeps {
  return {
    identity: async () => ({
      ok: true,
      identity: { userId, email: null },
    }),
    database: () => connection.db,
  }
}

function unitDepsFor(
  userId: string,
  connection: DatabaseConnection,
): PropertyUnitRouteDeps {
  return depsFor(userId, connection)
}

function accountDepsFor(
  userId: string,
  connection: DatabaseConnection,
): PropertyAccountRouteDeps {
  return depsFor(userId, connection)
}

function request(path: string, method: string, payload?: unknown): Request {
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers: {
      origin: APP_ORIGIN,
      ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  })
}

async function envelope<T>(response: Response): Promise<ApiEnvelope<T>> {
  return (await response.json()) as ApiEnvelope<T>
}

const skip = skipNotice()

if (skip) {
  console.log(`properties integration test skipped: ${skip}`)
  test('properties integration (real database)', { skip }, () => {})
} else {
  test('scopes properties, units, accounts, and cascades by owner against the real database', async () => {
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
      const depsA = depsFor(ownerA, connection)
      const depsB = depsFor(ownerB, connection)
      const unitDepsA = unitDepsFor(ownerA, connection)
      const unitDepsB = unitDepsFor(ownerB, connection)
      const accountDepsA = accountDepsFor(ownerA, connection)
      const accountDepsB = accountDepsFor(ownerB, connection)

      // Owner A's payload carries every body-owner shape and initial units and
      // accounts; none of the spoofed owners may reach the rows, and the
      // initial items are persisted with the property in one transaction.
      const createdA = await handleCreateProperty(
        request('/api/properties', 'POST', {
          name: `${prefix}a`,
          address: `${prefix}a address`,
          type: 'residential',
          units: [
            {
              name: 'Unit 1',
              accounts: [
                {
                  label: ' Water ',
                  provider: ' Maynilad ',
                  accountNumber: ' 68544368 ',
                  meterNumber: ' AJP-15 ',
                  notes: '   ',
                },
              ],
            },
            { name: 'Unit 2' },
          ],
          accounts: [
            {
              label: 'Electricity',
              provider: 'Meralco',
              accountNumber: '1234',
            },
          ],
          ownerId: ownerB,
          owner_id: ownerB,
          owner: ownerB,
        }),
        depsA,
      )
      assert.equal(createdA.status, 201, 'owner A should create its row')
      const propertyA = (await envelope<Property>(createdA)).data
      assert.ok(propertyA, 'the create response carries the property')
      assert.equal(
        Object.hasOwn(
          propertyA as unknown as Record<string, unknown>,
          'ownerId',
        ),
        false,
      )
      assert.deepEqual(
        propertyA.units.map((unit) => unit.name),
        ['Unit 1', 'Unit 2'],
      )
      assert.equal(propertyA.accounts.length, 2)
      const water = propertyA.accounts.find(
        (account) => account.label === 'Water',
      )
      const electricity = propertyA.accounts.find(
        (account) => account.label === 'Electricity',
      )
      assert.ok(water)
      assert.ok(electricity)
      assert.equal(water.propertyId, propertyA.id)
      assert.equal(water.unitId, propertyA.units[0]?.id)
      assert.equal(water.provider, 'Maynilad')
      assert.equal(water.accountNumber, '68544368')
      assert.equal(water.meterNumber, 'AJP-15')
      assert.equal(water.notes, null)
      assert.equal(electricity.unitId, null)
      assert.equal(electricity.provider, 'Meralco')

      const createdB = await handleCreateProperty(
        request('/api/properties', 'POST', {
          name: `${prefix}b`,
          address: `${prefix}b address`,
          type: 'commercial',
          isActive: false,
          units: [{ name: 'B Unit' }],
        }),
        depsB,
      )
      assert.equal(createdB.status, 201, 'owner B should create its row')
      const propertyB = (await envelope<Property>(createdB)).data
      assert.ok(propertyB, 'the create response carries the property')
      assert.equal(propertyB.units.length, 1)
      assert.deepEqual(propertyB.accounts, [])

      // List scoping: A sees its own nested rows and never B's, and vice versa.
      const listedA = await handleListProperties(
        request('/api/properties', 'GET'),
        depsA,
      )
      assert.equal(listedA.status, 200)
      const rowsA = (await envelope<Property[]>(listedA)).data ?? []
      const listedPropertyA = rowsA.find((row) => row.id === propertyA.id)
      assert.ok(listedPropertyA, 'owner A should see the row it created')
      assert.deepEqual(
        listedPropertyA.units.map((unit) => unit.name),
        ['Unit 1', 'Unit 2'],
      )
      assert.equal(listedPropertyA.accounts.length, 2)
      assert.ok(
        !rowsA.some((row) => row.id === propertyB.id),
        "owner B's row must not leak into owner A's listing",
      )

      const listedB = await handleListProperties(
        request('/api/properties', 'GET'),
        depsB,
      )
      assert.equal(listedB.status, 200)
      const rowsB = (await envelope<Property[]>(listedB)).data ?? []
      assert.ok(rowsB.some((row) => row.id === propertyB.id))
      assert.ok(!rowsB.some((row) => row.id === propertyA.id))
      assert.ok(
        !JSON.stringify(rowsB).includes(water.accountNumber),
        "owner A's account details must not leak into owner B's listing",
      )

      // Property edit returns the same nested shape; a foreign edit is 404 and
      // leaves the row unchanged.
      const patchedA = await handleUpdateProperty(
        request(`/api/properties/${propertyA.id}`, 'PATCH', {
          name: `${prefix}a-updated`,
          isActive: false,
        }),
        propertyA.id,
        depsA,
      )
      assert.equal(patchedA.status, 200)
      const updatedA = (await envelope<Property>(patchedA)).data
      assert.ok(updatedA)
      assert.equal(updatedA.name, `${prefix}a-updated`)
      assert.equal(updatedA.isActive, false)
      assert.equal(updatedA.units.length, 2)
      assert.equal(updatedA.accounts.length, 2)

      const foreignPatch = await handleUpdateProperty(
        request(`/api/properties/${propertyA.id}`, 'PATCH', {
          name: `${prefix}stolen`,
        }),
        propertyA.id,
        depsB,
      )
      assert.equal(foreignPatch.status, 404)

      // Unit create, duplicate-name refusal, rename, delete, and owner checks.
      const addedUnit = await handleCreatePropertyUnit(
        request('/api/property-units', 'POST', {
          propertyId: propertyA.id,
          name: '  Ground Floor  ',
        }),
        unitDepsA,
      )
      assert.equal(addedUnit.status, 201)
      const groundFloor = (await envelope<Property['units'][number]>(addedUnit))
        .data
      assert.ok(groundFloor)
      assert.equal(groundFloor.name, 'Ground Floor')

      const duplicateUnit = await handleCreatePropertyUnit(
        request('/api/property-units', 'POST', {
          propertyId: propertyA.id,
          name: 'unit 1',
        }),
        unitDepsA,
      )
      assert.equal(duplicateUnit.status, 400)
      assert.equal((await envelope(duplicateUnit)).success, false)

      const foreignUnitCreate = await handleCreatePropertyUnit(
        request('/api/property-units', 'POST', {
          propertyId: propertyA.id,
          name: 'Not Yours',
        }),
        unitDepsB,
      )
      assert.equal(foreignUnitCreate.status, 404)

      const renamedUnit = await handleUpdatePropertyUnit(
        request(`/api/property-units/${groundFloor.id}`, 'PATCH', {
          name: 'Ground Floor East',
        }),
        groundFloor.id,
        unitDepsA,
      )
      assert.equal(renamedUnit.status, 200)
      assert.equal(
        (await envelope<Property['units'][number]>(renamedUnit)).data?.name,
        'Ground Floor East',
      )

      const foreignUnitRename = await handleUpdatePropertyUnit(
        request(`/api/property-units/${groundFloor.id}`, 'PATCH', {
          name: 'Stolen Unit',
        }),
        groundFloor.id,
        unitDepsB,
      )
      assert.equal(foreignUnitRename.status, 404)
      const foreignUnitDelete = await handleDeletePropertyUnit(
        request(`/api/property-units/${groundFloor.id}`, 'DELETE'),
        groundFloor.id,
        unitDepsB,
      )
      assert.equal(foreignUnitDelete.status, 404)

      // An account naming a unit from another property is 400.
      const crossPropertyAccount = await handleCreatePropertyAccount(
        request('/api/property-accounts', 'POST', {
          propertyId: propertyA.id,
          unitId: propertyB.units[0]?.id,
          label: 'Water',
        }),
        accountDepsA,
      )
      assert.equal(crossPropertyAccount.status, 400)
      assert.equal((await envelope(crossPropertyAccount)).success, false)

      // Account create, update, blank-optional normalisation, delete, owner
      // isolation, and foreign update/delete 404.
      const addedAccount = await handleCreatePropertyAccount(
        request('/api/property-accounts', 'POST', {
          propertyId: propertyA.id,
          label: '  Internet  ',
          provider: '  PLDT  ',
          accountNumber: ' 998877 ',
          meterNumber: '   ',
        }),
        accountDepsA,
      )
      assert.equal(addedAccount.status, 201)
      const internet = (
        await envelope<Property['accounts'][number]>(addedAccount)
      ).data
      assert.ok(internet)
      assert.equal(internet.unitId, null)
      assert.equal(internet.label, 'Internet')
      assert.equal(internet.provider, 'PLDT')
      assert.equal(internet.accountNumber, '998877')
      assert.equal(internet.meterNumber, null)

      const updatedAccount = await handleUpdatePropertyAccount(
        request(`/api/property-accounts/${internet.id}`, 'PATCH', {
          label: 'Fiber Internet',
          provider: '   ',
          accountNumber: ' 665544 ',
          unitId: groundFloor.id,
        }),
        internet.id,
        accountDepsA,
      )
      assert.equal(updatedAccount.status, 200)
      const fiber = (
        await envelope<Property['accounts'][number]>(updatedAccount)
      ).data
      assert.ok(fiber)
      assert.equal(fiber.label, 'Fiber Internet')
      assert.equal(fiber.provider, null)
      assert.equal(fiber.accountNumber, '665544')
      assert.equal(fiber.unitId, groundFloor.id)

      const foreignAccountUpdate = await handleUpdatePropertyAccount(
        request(`/api/property-accounts/${internet.id}`, 'PATCH', {
          label: 'Stolen',
        }),
        internet.id,
        accountDepsB,
      )
      assert.equal(foreignAccountUpdate.status, 404)
      const foreignAccountDelete = await handleDeletePropertyAccount(
        request(`/api/property-accounts/${internet.id}`, 'DELETE'),
        internet.id,
        accountDepsB,
      )
      assert.equal(foreignAccountDelete.status, 404)

      // Unit deletion cascades only its own accounts; property deletion then
      // removes the remaining units and accounts.
      const createdC = await handleCreateProperty(
        request('/api/properties', 'POST', {
          name: `${prefix}c`,
          address: `${prefix}c address`,
          type: 'residential',
          units: [
            {
              name: 'Unit A',
              accounts: [{ label: 'Water A' }],
            },
            {
              name: 'Unit B',
              accounts: [{ label: 'Water B' }],
            },
          ],
          accounts: [{ label: 'Property Tax' }],
        }),
        depsA,
      )
      assert.equal(createdC.status, 201)
      const propertyC = (await envelope<Property>(createdC)).data
      assert.ok(propertyC)
      assert.equal(propertyC.units.length, 2)
      assert.equal(propertyC.accounts.length, 3)

      const deletedUnitC = await handleDeletePropertyUnit(
        request(`/api/property-units/${propertyC.units[0]?.id}`, 'DELETE'),
        propertyC.units[0]?.id,
        unitDepsA,
      )
      assert.equal(deletedUnitC.status, 200)

      const listedC = await handleListProperties(
        request('/api/properties', 'GET'),
        depsA,
      )
      const rowsC = (await envelope<Property[]>(listedC)).data ?? []
      const survivingC = rowsC.find((row) => row.id === propertyC.id)
      assert.ok(survivingC)
      assert.deepEqual(
        survivingC.units.map((unit) => unit.name),
        ['Unit B'],
      )
      assert.deepEqual(
        survivingC.accounts.map((account) => account.label).sort(),
        ['Property Tax', 'Water B'],
      )

      const deletedPropertyC = await handleDeleteProperty(
        request(`/api/properties/${propertyC.id}`, 'DELETE'),
        propertyC.id,
        depsA,
      )
      assert.equal(deletedPropertyC.status, 200)

      const counts = await connection.client<
        { units: number; accounts: number }[]
      >`
        select
          (select count(*)::int from property_units where property_id = ${propertyC.id}) as units,
          (select count(*)::int from property_accounts where property_id = ${propertyC.id}) as accounts
      `
      assert.deepEqual(counts[0], { units: 0, accounts: 0 })

      // A rejected initial account rolls the whole create back: no property,
      // unit, or account row persists.
      const createdRollback = await handleCreateProperty(
        request('/api/properties', 'POST', {
          name: `${prefix}rollback`,
          address: `${prefix}rollback address`,
          type: 'residential',
          units: [
            {
              name: 'Unit 1',
              accounts: [{ label: '   ' }],
            },
          ],
        }),
        depsA,
      )
      assert.equal(createdRollback.status, 400)
      const listedRollback = await handleListProperties(
        request('/api/properties', 'GET'),
        depsA,
      )
      const rollbackRows =
        (await envelope<Property[]>(listedRollback)).data ?? []
      assert.ok(
        !rollbackRows.some((row) => row.name === `${prefix}rollback`),
        'a rejected nested create must not leave a property row',
      )

      // The owner's own property delete removes the row and its nested rows;
      // a foreign delete matches zero rows and answers the same 404 as an
      // unknown id.
      const deletedAccount = await handleDeletePropertyAccount(
        request(`/api/property-accounts/${internet.id}`, 'DELETE'),
        internet.id,
        accountDepsA,
      )
      assert.equal(deletedAccount.status, 200)
      assert.equal((await envelope(deletedAccount)).success, true)

      const unknownId = randomUUID()
      const foreign = await handleDeleteProperty(
        request(`/api/properties/${propertyA.id}`, 'DELETE'),
        propertyA.id,
        depsB,
      )
      const unknown = await handleDeleteProperty(
        request(`/api/properties/${unknownId}`, 'DELETE'),
        unknownId,
        depsB,
      )

      assert.equal(foreign.status, 404)
      assert.equal(unknown.status, 404)
      const foreignBody = await envelope(foreign)
      const unknownBody = await envelope(unknown)
      assert.equal(foreignBody.success, false)
      assert.equal(unknownBody.success, false)
      assert.equal(Object.hasOwn(foreignBody, 'data'), false)
      assert.equal(Object.hasOwn(unknownBody, 'data'), false)

      const afterForeign = await handleListProperties(
        request('/api/properties', 'GET'),
        depsA,
      )
      const surviving = (await envelope<Property[]>(afterForeign)).data ?? []
      assert.ok(surviving.some((row) => row.id === propertyA.id))

      const deleted = await handleDeleteProperty(
        request(`/api/properties/${propertyA.id}`, 'DELETE'),
        propertyA.id,
        depsA,
      )
      assert.equal(deleted.status, 200)
      assert.deepEqual(await envelope(deleted), {
        success: true,
        message: 'Property deleted successfully',
      })

      const afterDelete = await handleListProperties(
        request('/api/properties', 'GET'),
        depsA,
      )
      const remaining = (await envelope<Property[]>(afterDelete)).data ?? []
      assert.ok(!remaining.some((row) => row.id === propertyA.id))
    } finally {
      // Only this run's rows: the prefix carries a fresh tag, and the
      // properties delete cascades units and accounts.
      try {
        await connection.client`delete from properties where name like ${prefix + '%'}`
      } finally {
        await connection.client.end({ timeout: 5 })
        await closeDatabase()
      }
    }
  })
}
