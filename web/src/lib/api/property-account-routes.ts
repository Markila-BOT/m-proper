// web/src/lib/api/property-account-routes.ts
/**
 * The `/api/property-accounts` handlers: create, update, and delete.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then validation (400/404), then the owned
 * property/unit/account. A foreign or unknown id answers the identical 404; an
 * account naming a unit from another property is a 400 before any write.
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
  deleteOwnedPropertyAccountQuery,
  findOwnedPropertyAccountQuery,
  findOwnedPropertyUnitQuery,
  insertOwnedPropertyAccountQuery,
  toPropertyAccount,
  updateOwnedPropertyAccountQuery,
  validateCreatePropertyAccount,
  validateUpdatePropertyAccount,
} from './property-accounts.ts'
import { ownedPropertyExistsQuery } from './transactions.ts'

export type PropertyAccountRouteDeps = PaymentRouteDeps

export const PROPERTY_ACCOUNT_CREATED_MESSAGE =
  'Property account created successfully'
export const PROPERTY_ACCOUNT_UPDATED_MESSAGE =
  'Property account updated successfully'
export const PROPERTY_ACCOUNT_DELETED_MESSAGE =
  'Property account deleted successfully'

function notFoundProperty(id: string): Response {
  return jsonResponse(404, fail(`Property ${id} not found`))
}

function notFoundUnit(id: string): Response {
  return jsonResponse(404, fail(`Property unit ${id} not found`))
}

function notFoundAccount(id: string): Response {
  return jsonResponse(404, fail(`Property account ${id} not found`))
}

function unitNotInProperty(): Response {
  return jsonResponse(400, fail(UNIT_NOT_IN_PROPERTY_MESSAGE))
}

/**
 * POST /api/property-accounts — validate, prove the property and optional unit
 * belong to the caller and to each other, then insert.
 */
export async function handleCreatePropertyAccount(
  request: Request,
  deps: PropertyAccountRouteDeps = defaultPaymentRouteDeps(),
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

  const validated = validateCreatePropertyAccount(body, authorization.identity)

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
      const [unit] = await findOwnedPropertyUnitQuery(
        database,
        value.unitId,
        ownerId,
      )

      if (unit === undefined) {
        return notFoundUnit(value.unitId)
      }

      if (unit.propertyId !== value.propertyId) {
        return unitNotInProperty()
      }
    }

    const [row] = await insertOwnedPropertyAccountQuery(database, value)

    return jsonResponse(
      201,
      ok(PROPERTY_ACCOUNT_CREATED_MESSAGE, toPropertyAccount(row)),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** PATCH /api/property-accounts/:id — partial edit, scoped to the owner. */
export async function handleUpdatePropertyAccount(
  request: Request,
  rawId: string | undefined,
  deps: PropertyAccountRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundAccount(rawId ?? '')
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateUpdatePropertyAccount(body)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const stored = (
      await findOwnedPropertyAccountQuery(database, id, ownerId)
    ).at(0)

    if (stored === undefined) {
      return notFoundAccount(id)
    }

    if (
      validated.value.unitId !== undefined &&
      validated.value.unitId !== null
    ) {
      const unitId = validated.value.unitId
      const [unit] = await findOwnedPropertyUnitQuery(database, unitId, ownerId)

      if (unit === undefined) {
        return notFoundUnit(unitId)
      }

      if (unit.propertyId !== stored.propertyId) {
        return unitNotInProperty()
      }
    }

    const [row] = await updateOwnedPropertyAccountQuery(
      database,
      id,
      ownerId,
      validated.value,
    )

    if (row === undefined) {
      return notFoundAccount(id)
    }

    return jsonResponse(
      200,
      ok(PROPERTY_ACCOUNT_UPDATED_MESSAGE, toPropertyAccount(row)),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** DELETE /api/property-accounts/:id — matched by id and owner together. */
export async function handleDeletePropertyAccount(
  request: Request,
  rawId: string | undefined,
  deps: PropertyAccountRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundAccount(rawId ?? '')
  }

  try {
    const deleted = await deleteOwnedPropertyAccountQuery(
      deps.database(),
      id,
      authorization.identity.userId,
    )

    if (deleted.length === 0) {
      return notFoundAccount(id)
    }

    return jsonResponse(200, ok(PROPERTY_ACCOUNT_DELETED_MESSAGE))
  } catch (error) {
    return paymentFailureResponse(error)
  }
}
