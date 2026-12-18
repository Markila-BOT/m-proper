// web/src/lib/api/property-lessee-routes.ts
/**
 * The `/api/property-lessees` handlers: list, create, update, and delete.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then validation (400/404), then the owned
 * property/unit/lessee. A foreign or unknown id answers the identical 404; a
 * lessee naming a unit from another property is a 400 before any write.
 */
import { fail, jsonResponse, ok } from './envelope.ts'
import {
  INVALID_BODY_MESSAGE,
  authorizePaymentRequest,
  defaultPaymentRouteDeps,
  parsePaymentId,
  paymentFailureResponse,
} from './payment-route-support.ts'
import type { PaymentRouteDeps } from './payment-route-support.ts'
import {
  UNIT_NOT_IN_PROPERTY_MESSAGE,
  findOwnedPropertyUnitQuery,
} from './property-accounts.ts'
import {
  LEASE_END_BEFORE_START_MESSAGE,
  deleteOwnedPropertyLesseeQuery,
  findOwnedPropertyLesseeQuery,
  insertOwnedPropertyLesseeQuery,
  listOwnedPropertyLesseesQuery,
  toPropertyLessee,
  updateOwnedPropertyLesseeQuery,
  validateCreatePropertyLessee,
  validateUpdatePropertyLessee,
} from './property-lessees.ts'
import { ownedPropertyExistsQuery } from './transactions.ts'

export type PropertyLesseeRouteDeps = PaymentRouteDeps

export const PROPERTY_LESSEES_FETCHED_MESSAGE =
  'Property lessees fetched successfully'
export const PROPERTY_LESSEE_CREATED_MESSAGE =
  'Property lessee created successfully'
export const PROPERTY_LESSEE_UPDATED_MESSAGE =
  'Property lessee updated successfully'
export const PROPERTY_LESSEE_DELETED_MESSAGE =
  'Property lessee deleted successfully'

function notFoundProperty(id: string): Response {
  return jsonResponse(404, fail(`Property ${id} not found`))
}

function notFoundUnit(id: string): Response {
  return jsonResponse(404, fail(`Property unit ${id} not found`))
}

function notFoundLessee(id: string): Response {
  return jsonResponse(404, fail(`Property lessee ${id} not found`))
}

function unitNotInProperty(): Response {
  return jsonResponse(400, fail(UNIT_NOT_IN_PROPERTY_MESSAGE))
}

/** GET /api/property-lessees — the caller's lessees ordered by property, unit, lease start. */
export async function handleListPropertyLessees(
  request: Request,
  deps: PropertyLesseeRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: false,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  try {
    const rows = await listOwnedPropertyLesseesQuery(
      deps.database(),
      authorization.identity.userId,
    )

    return jsonResponse(
      200,
      ok(
        PROPERTY_LESSEES_FETCHED_MESSAGE,
        rows.map((row) => toPropertyLessee(row)),
      ),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/**
 * POST /api/property-lessees — validate, prove the property and optional unit
 * belong to the caller and to each other, then insert.
 */
export async function handleCreatePropertyLessee(
  request: Request,
  deps: PropertyLesseeRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateCreatePropertyLessee(body, authorization.identity)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const value = validated.value
    const owned = await ownedPropertyExistsQuery(
      database,
      value.propertyId,
      ownerId,
    )

    if (owned.length === 0) {
      return notFoundProperty(value.propertyId)
    }

    if (value.unitId !== null) {
      const unit = (
        await findOwnedPropertyUnitQuery(database, value.unitId, ownerId)
      ).at(0)

      if (unit === undefined) {
        return notFoundUnit(value.unitId)
      }

      if (unit.propertyId !== value.propertyId) {
        return unitNotInProperty()
      }
    }

    const row = (await insertOwnedPropertyLesseeQuery(database, value)).at(0)

    if (row === undefined) {
      return jsonResponse(500, fail('Internal server error'))
    }

    return jsonResponse(
      201,
      ok(PROPERTY_LESSEE_CREATED_MESSAGE, toPropertyLessee(row)),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** PATCH /api/property-lessees/:id — partial edit, scoped to the owner. */
export async function handleUpdatePropertyLessee(
  request: Request,
  rawId: string | undefined,
  deps: PropertyLesseeRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundLessee(rawId ?? '')
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateUpdatePropertyLessee(body)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const stored = (
      await findOwnedPropertyLesseeQuery(database, id, ownerId)
    ).at(0)

    if (stored === undefined) {
      return notFoundLessee(id)
    }

    const changes = validated.value

    if (changes.unitId !== undefined && changes.unitId !== null) {
      const unitId = changes.unitId
      const unit = (
        await findOwnedPropertyUnitQuery(database, unitId, ownerId)
      ).at(0)

      if (unit === undefined) {
        return notFoundUnit(unitId)
      }

      if (unit.propertyId !== stored.propertyId) {
        return unitNotInProperty()
      }
    }

    const leaseStart = changes.leaseStart ?? stored.leaseStart
    const leaseEnd =
      changes.leaseEnd !== undefined ? changes.leaseEnd : stored.leaseEnd

    if (leaseEnd !== null && leaseEnd < leaseStart) {
      return jsonResponse(400, fail(LEASE_END_BEFORE_START_MESSAGE))
    }

    const row = (
      await updateOwnedPropertyLesseeQuery(database, id, ownerId, changes)
    ).at(0)

    if (row === undefined) {
      return notFoundLessee(id)
    }

    return jsonResponse(
      200,
      ok(PROPERTY_LESSEE_UPDATED_MESSAGE, toPropertyLessee(row)),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** DELETE /api/property-lessees/:id — matched by id and owner together. */
export async function handleDeletePropertyLessee(
  request: Request,
  rawId: string | undefined,
  deps: PropertyLesseeRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundLessee(rawId ?? '')
  }

  try {
    const deleted = await deleteOwnedPropertyLesseeQuery(
      deps.database(),
      id,
      authorization.identity.userId,
    )

    if (deleted.length === 0) {
      return notFoundLessee(id)
    }

    return jsonResponse(200, ok(PROPERTY_LESSEE_DELETED_MESSAGE))
  } catch (error) {
    return paymentFailureResponse(error)
  }
}
