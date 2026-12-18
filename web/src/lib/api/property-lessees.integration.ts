// web/src/lib/api/property-lessees.integration.ts
/**
 * Real-database checks for the property lessees routes.
 *
 * These run only when the process environment supplies a database and both
 * seeded landlord ids; otherwise the test is skipped with a printed notice so
 * the unit suite stays offline. Run them with:
 *
 *   DATABASE_URL='postgresql://…' \
 *   TEST_OWNER_A_ID='<seeded landlord A uuid>' \
 *   TEST_OWNER_B_ID='<seeded landlord B uuid>' \
 *   pnpm --filter web test:integration
 *
 * What it touches: only rows it creates itself, named
 * `api-integration-<tag>-…` with a fresh tag per run. Cleanup deletes those
 * properties, cascading units and lessees even when an assertion panics.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

import { closeDatabase, createDatabase } from '../db.ts'
import type { DatabaseConnection } from '../db.ts'
import type { ApiEnvelope } from './envelope.ts'
import type { Property, PropertyLessee } from '../domain.ts'
import { handleCreateProperty, handleDeleteProperty } from './routes.ts'
import type { PropertyRouteDeps } from './routes.ts'
import { handleDeletePropertyUnit } from './property-unit-routes.ts'
import type { PropertyUnitRouteDeps } from './property-unit-routes.ts'
import {
  handleCreatePropertyLessee,
  handleDeletePropertyLessee,
  handleListPropertyLessees,
  handleUpdatePropertyLessee,
} from './property-lessee-routes.ts'
import type { PropertyLesseeRouteDeps } from './property-lessee-routes.ts'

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

function lesseeDepsFor(
  userId: string,
  connection: DatabaseConnection,
): PropertyLesseeRouteDeps {
  return depsFor(userId, connection)
}

function unitDepsFor(
  userId: string,
  connection: DatabaseConnection,
): PropertyUnitRouteDeps {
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
  console.log(`property lessees integration test skipped: ${skip}`)
  test('property lessees integration (real database)', { skip }, () => {})
} else {
  test('scopes lessees by owner, refuses cross-property units, and cascades with properties and units', async () => {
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
      const lesseeDepsA = lesseeDepsFor(ownerA, connection)
      const lesseeDepsB = lesseeDepsFor(ownerB, connection)
      const unitDepsA = unitDepsFor(ownerA, connection)

      const createProperty = async (
        deps: PropertyRouteDeps,
        name: string,
        units: string[],
      ): Promise<Property> => {
        const response = await handleCreateProperty(
          request('/api/properties', 'POST', {
            name: `${prefix}${name}`,
            address: `${prefix}${name} address`,
            type: 'residential',
            units: units.map((unitName) => ({ name: unitName })),
          }),
          deps,
        )
        assert.equal(response.status, 201)
        const created = (await envelope<Property>(response)).data
        assert.ok(created)
        return created
      }

      const propertyA = await createProperty(depsA, 'a', ['Unit A1', 'Unit A2'])
      const propertyA2 = await createProperty(depsA, 'a2', ['Other Unit'])
      const propertyB = await createProperty(depsB, 'b', ['B Unit'])
      const unitA1 = propertyA.units[0]
      const unitA2 = propertyA.units[1]
      const otherUnitA = propertyA2.units[0]
      const unitB = propertyB.units[0]
      assert.ok(unitA1)
      assert.ok(unitA2)
      assert.ok(otherUnitA)
      assert.ok(unitB)

      // Picklist creation and missing optional details normalise to null.
      const createdPropertyLessee = await handleCreatePropertyLessee(
        request('/api/property-lessees', 'POST', {
          propertyId: propertyA.id,
          fullName: '  Ada Reyes  ',
          idType: ' Passport ',
          idNumber: ' P1234567A ',
          contactNumber: '   ',
          previousAddress: '   ',
          leaseStart: '2026-01-01',
          leaseEnd: '',
        }),
        lesseeDepsA,
      )
      assert.equal(createdPropertyLessee.status, 201)
      const propertyLessee = (
        await envelope<PropertyLessee>(createdPropertyLessee)
      ).data
      assert.ok(propertyLessee)
      assert.equal(propertyLessee.propertyId, propertyA.id)
      assert.equal(propertyLessee.unitId, null)
      assert.equal(propertyLessee.fullName, 'Ada Reyes')
      assert.equal(propertyLessee.idType, 'Passport')
      assert.equal(propertyLessee.idNumber, 'P1234567A')
      assert.equal(propertyLessee.contactNumber, null)
      assert.equal(propertyLessee.previousAddress, null)
      assert.equal(propertyLessee.leaseStart, '2026-01-01')
      assert.equal(propertyLessee.leaseEnd, null)
      assert.equal(
        Object.hasOwn(
          propertyLessee as unknown as Record<string, unknown>,
          'ownerId',
        ),
        false,
      )

      const createdUnitLessee = await handleCreatePropertyLessee(
        request('/api/property-lessees', 'POST', {
          propertyId: propertyA.id,
          unitId: unitA1.id,
          fullName: 'Ben Cruz',
          idType: 'Driver License',
          idNumber: 'D-9',
          contactNumber: ' +63 917 555 0101 ',
          previousAddress: ' 12 Old Road ',
          leaseStart: '2025-06-01',
          leaseEnd: '2026-12-31',
        }),
        lesseeDepsA,
      )
      assert.equal(createdUnitLessee.status, 201)
      const unitLessee = (await envelope<PropertyLessee>(createdUnitLessee))
        .data
      assert.ok(unitLessee)
      assert.equal(unitLessee.unitId, unitA1.id)
      assert.equal(unitLessee.contactNumber, '+63 917 555 0101')
      assert.equal(unitLessee.previousAddress, '12 Old Road')
      assert.equal(unitLessee.leaseEnd, '2026-12-31')

      const createdOwnerBLessee = await handleCreatePropertyLessee(
        request('/api/property-lessees', 'POST', {
          propertyId: propertyB.id,
          fullName: 'B Lessee',
          idType: 'Passport',
          idNumber: 'B-1',
          leaseStart: '2026-02-01',
        }),
        lesseeDepsB,
      )
      assert.equal(createdOwnerBLessee.status, 201)
      const ownerBLessee = (await envelope<PropertyLessee>(createdOwnerBLessee))
        .data
      assert.ok(ownerBLessee)

      // List scoping: A sees its own rows, never B's, and no owner fields leak.
      const listedA = await handleListPropertyLessees(
        request('/api/property-lessees', 'GET'),
        lesseeDepsA,
      )
      assert.equal(listedA.status, 200)
      const rowsA = (await envelope<PropertyLessee[]>(listedA)).data ?? []
      assert.ok(rowsA.some((row) => row.id === propertyLessee.id))
      assert.ok(rowsA.some((row) => row.id === unitLessee.id))
      assert.ok(!rowsA.some((row) => row.id === ownerBLessee.id))
      for (const row of rowsA) {
        const wire = row as unknown as Record<string, unknown>
        assert.equal(Object.hasOwn(wire, 'ownerId'), false)
        assert.equal(Object.hasOwn(wire, 'owner_id'), false)
        assert.equal(Object.hasOwn(wire, 'owner'), false)
      }

      const listedB = await handleListPropertyLessees(
        request('/api/property-lessees', 'GET'),
        lesseeDepsB,
      )
      assert.equal(listedB.status, 200)
      const rowsB = (await envelope<PropertyLessee[]>(listedB)).data ?? []
      assert.ok(rowsB.some((row) => row.id === ownerBLessee.id))
      assert.ok(!rowsB.some((row) => row.id === propertyLessee.id))

      // A unit from another property is refused as a relation error; a
      // cross-owner unit is a foreign id.
      const crossPropertyUnit = await handleCreatePropertyLessee(
        request('/api/property-lessees', 'POST', {
          propertyId: propertyA.id,
          unitId: otherUnitA.id,
          fullName: 'Cross Property',
          idType: 'Passport',
          idNumber: 'X-1',
          leaseStart: '2026-01-01',
        }),
        lesseeDepsA,
      )
      assert.equal(crossPropertyUnit.status, 400)
      assert.equal((await envelope(crossPropertyUnit)).success, false)

      const crossOwnerUnit = await handleCreatePropertyLessee(
        request('/api/property-lessees', 'POST', {
          propertyId: propertyA.id,
          unitId: unitB.id,
          fullName: 'Cross Owner',
          idType: 'Passport',
          idNumber: 'X-2',
          leaseStart: '2026-01-01',
        }),
        lesseeDepsA,
      )
      assert.equal(crossOwnerUnit.status, 404)
      assert.equal((await envelope(crossOwnerUnit)).success, false)

      // Partial update moves unit scope, updates text, and clears optionals.
      const updated = await handleUpdatePropertyLessee(
        request(`/api/property-lessees/${propertyLessee.id}`, 'PATCH', {
          fullName: ' Ada Reyes-Lim ',
          contactNumber: ' +63 917 555 0100 ',
          previousAddress: ' 5 New St ',
          leaseEnd: '2026-06-30',
          unitId: unitA1.id,
        }),
        propertyLessee.id,
        lesseeDepsA,
      )
      assert.equal(updated.status, 200)
      const updatedLessee = (await envelope<PropertyLessee>(updated)).data
      assert.ok(updatedLessee)
      assert.equal(updatedLessee.fullName, 'Ada Reyes-Lim')
      assert.equal(updatedLessee.contactNumber, '+63 917 555 0100')
      assert.equal(updatedLessee.previousAddress, '5 New St')
      assert.equal(updatedLessee.leaseStart, '2026-01-01')
      assert.equal(updatedLessee.leaseEnd, '2026-06-30')
      assert.equal(updatedLessee.unitId, unitA1.id)

      const badPeriod = await handleUpdatePropertyLessee(
        request(`/api/property-lessees/${propertyLessee.id}`, 'PATCH', {
          leaseEnd: '2025-12-31',
        }),
        propertyLessee.id,
        lesseeDepsA,
      )
      assert.equal(badPeriod.status, 400)
      assert.equal((await envelope(badPeriod)).success, false)

      const crossPropertyUpdate = await handleUpdatePropertyLessee(
        request(`/api/property-lessees/${propertyLessee.id}`, 'PATCH', {
          unitId: otherUnitA.id,
        }),
        propertyLessee.id,
        lesseeDepsA,
      )
      assert.equal(crossPropertyUpdate.status, 400)

      const cleared = await handleUpdatePropertyLessee(
        request(`/api/property-lessees/${propertyLessee.id}`, 'PATCH', {
          contactNumber: '   ',
          previousAddress: '',
          leaseEnd: '   ',
        }),
        propertyLessee.id,
        lesseeDepsA,
      )
      assert.equal(cleared.status, 200)
      const clearedLessee = (await envelope<PropertyLessee>(cleared)).data
      assert.ok(clearedLessee)
      assert.equal(clearedLessee.contactNumber, null)
      assert.equal(clearedLessee.previousAddress, null)
      assert.equal(clearedLessee.leaseEnd, null)
      assert.equal(clearedLessee.fullName, 'Ada Reyes-Lim')

      // Foreign updates and deletes answer 404 and leave A's row unchanged.
      const foreignUpdate = await handleUpdatePropertyLessee(
        request(`/api/property-lessees/${propertyLessee.id}`, 'PATCH', {
          fullName: 'Stolen',
        }),
        propertyLessee.id,
        lesseeDepsB,
      )
      assert.equal(foreignUpdate.status, 404)
      assert.equal((await envelope(foreignUpdate)).success, false)

      const foreignDelete = await handleDeletePropertyLessee(
        request(`/api/property-lessees/${propertyLessee.id}`, 'DELETE'),
        propertyLessee.id,
        lesseeDepsB,
      )
      assert.equal(foreignDelete.status, 404)
      assert.equal((await envelope(foreignDelete)).success, false)

      const unknownId = randomUUID()
      const unknownDelete = await handleDeletePropertyLessee(
        request(`/api/property-lessees/${unknownId}`, 'DELETE'),
        unknownId,
        lesseeDepsB,
      )
      assert.equal(unknownDelete.status, 404)

      const listedAfterForeign = await handleListPropertyLessees(
        request('/api/property-lessees', 'GET'),
        lesseeDepsA,
      )
      const rowsAfterForeign =
        (await envelope<PropertyLessee[]>(listedAfterForeign)).data ?? []
      assert.equal(
        rowsAfterForeign.find((row) => row.id === propertyLessee.id)?.fullName,
        'Ada Reyes-Lim',
      )

      // Direct delete is owner-scoped and removes only the named row.
      const temporary = await handleCreatePropertyLessee(
        request('/api/property-lessees', 'POST', {
          propertyId: propertyA.id,
          fullName: 'Temporary Lessee',
          idType: 'Passport',
          idNumber: 'T-1',
          leaseStart: '2026-03-01',
        }),
        lesseeDepsA,
      )
      assert.equal(temporary.status, 201)
      const temporaryLessee = (await envelope<PropertyLessee>(temporary)).data
      assert.ok(temporaryLessee)

      const deleted = await handleDeletePropertyLessee(
        request(`/api/property-lessees/${temporaryLessee.id}`, 'DELETE'),
        temporaryLessee.id,
        lesseeDepsA,
      )
      assert.equal(deleted.status, 200)
      assert.equal((await envelope(deleted)).success, true)
      const deletedAgain = await handleDeletePropertyLessee(
        request(`/api/property-lessees/${temporaryLessee.id}`, 'DELETE'),
        temporaryLessee.id,
        lesseeDepsA,
      )
      assert.equal(deletedAgain.status, 404)

      // Unit deletion cascades only that unit's lessees; property deletion
      // removes all remaining lessees for the property.
      const propertyC = await createProperty(depsA, 'c', ['Unit C1', 'Unit C2'])
      const unitC1 = propertyC.units[0]
      const unitC2 = propertyC.units[1]
      assert.ok(unitC1)
      assert.ok(unitC2)

      const addLesseeC = async (
        input: Record<string, unknown>,
      ): Promise<PropertyLessee> => {
        const response = await handleCreatePropertyLessee(
          request('/api/property-lessees', 'POST', {
            propertyId: propertyC.id,
            fullName: 'C Lessee',
            idType: 'Passport',
            idNumber: 'C-1',
            leaseStart: '2026-01-01',
            ...input,
          }),
          lesseeDepsA,
        )
        assert.equal(response.status, 201)
        const created = (await envelope<PropertyLessee>(response)).data
        assert.ok(created)
        return created
      }

      const cPropertyLessee = await addLesseeC({ idNumber: 'C-PROP' })
      const cUnit1Lessee = await addLesseeC({
        idNumber: 'C-UNIT-1',
        unitId: unitC1.id,
      })
      const cUnit2Lessee = await addLesseeC({
        idNumber: 'C-UNIT-2',
        unitId: unitC2.id,
      })

      const deletedUnit = await handleDeletePropertyUnit(
        request(`/api/property-units/${unitC1.id}`, 'DELETE'),
        unitC1.id,
        unitDepsA,
      )
      assert.equal(deletedUnit.status, 200)

      const listedAfterUnitDelete = await handleListPropertyLessees(
        request('/api/property-lessees', 'GET'),
        lesseeDepsA,
      )
      const rowsAfterUnitDelete =
        (await envelope<PropertyLessee[]>(listedAfterUnitDelete)).data ?? []
      assert.ok(
        !rowsAfterUnitDelete.some((row) => row.id === cUnit1Lessee.id),
        'deleting a unit must remove its lessees',
      )
      assert.ok(
        rowsAfterUnitDelete.some((row) => row.id === cPropertyLessee.id),
        'deleting a unit must keep property-level lessees',
      )
      assert.ok(
        rowsAfterUnitDelete.some((row) => row.id === cUnit2Lessee.id),
        'deleting a unit must keep other units lessees',
      )

      const deletedProperty = await handleDeleteProperty(
        request(`/api/properties/${propertyC.id}`, 'DELETE'),
        propertyC.id,
        depsA,
      )
      assert.equal(deletedProperty.status, 200)

      const counts = await connection.client<{ count: number }[]>`
        select count(*)::int as count
        from property_lessees
        where property_id = ${propertyC.id}
      `
      assert.equal(counts[0].count, 0)

      const surviving = await handleListPropertyLessees(
        request('/api/property-lessees', 'GET'),
        lesseeDepsA,
      )
      const survivingRows =
        (await envelope<PropertyLessee[]>(surviving)).data ?? []
      assert.ok(survivingRows.some((row) => row.id === propertyLessee.id))
      assert.ok(survivingRows.some((row) => row.id === unitLessee.id))
    } finally {
      try {
        await connection.client`delete from properties where name like ${prefix + '%'}`
      } finally {
        await connection.client.end({ timeout: 5 })
        await closeDatabase()
      }
    }
  })
}
