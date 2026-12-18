// web/src/lib/api/property-unit-routes.ts
/**
 * The `/api/property-units` handlers: create, rename, and delete.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then validation (400/404), then the owned
 * property/unit. A foreign or unknown id answers the identical 404. A duplicate
 * name within one property is 400, both from the route pre-check and from the
 * database's unique index.
 */
import { fail, jsonResponse, ok } from './envelope.ts'
import {
  INVALID_BODY_MESSAGE,
  authorizePaymentRequest,
  defaultPaymentRouteDeps,
  parsePaymentId,
  paymentFailureResponse,
  sqlStateOf,
} from './payment-route-support.ts'
import type { PaymentRouteDeps } from './payment-route-support.ts'
import {
  DUPLICATE_UNIT_NAME_MESSAGE,
  deleteOwnedPropertyUnitQuery,
  insertOwnedPropertyUnitQuery,
  toPropertyUnit,
  updateOwnedPropertyUnitQuery,
  validateCreatePropertyUnit,
  validateUpdatePropertyUnit,
} from './property-accounts.ts'
import { ownedPropertyExistsQuery } from './transactions.ts'

export type PropertyUnitRouteDeps = PaymentRouteDeps

export const PROPERTY_UNIT_CREATED_MESSAGE =
  'Property unit created successfully'
export const PROPERTY_UNIT_UPDATED_MESSAGE =
  'Property unit updated successfully'
export const PROPERTY_UNIT_DELETED_MESSAGE =
  'Property unit deleted successfully'

const UNIQUE_VIOLATION = '23505'

function notFoundUnit(id: string): Response {
  return jsonResponse(404, fail(`Property unit ${id} not found`))
}

function notFoundProperty(id: string): Response {
  return jsonResponse(404, fail(`Property ${id} not found`))
}

function duplicateUnitName(): Response {
  return jsonResponse(400, fail(DUPLICATE_UNIT_NAME_MESSAGE))
}

/** POST /api/property-units — validate, check the owned property, insert. */
export async function handleCreatePropertyUnit(
  request: Request,
  deps: PropertyUnitRouteDeps = defaultPaymentRouteDeps(),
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

  const validated = validateCreatePropertyUnit(body, authorization.identity)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const owned = await ownedPropertyExistsQuery(
      database,
      validated.value.propertyId,
      ownerId,
    )

    if (owned.length === 0) {
      return notFoundProperty(validated.value.propertyId)
    }

    const [row] = await insertOwnedPropertyUnitQuery(database, validated.value)

    return jsonResponse(
      201,
      ok(PROPERTY_UNIT_CREATED_MESSAGE, toPropertyUnit(row)),
    )
  } catch (error) {
    return sqlStateOf(error) === UNIQUE_VIOLATION
      ? duplicateUnitName()
      : paymentFailureResponse(error)
  }
}

/** PATCH /api/property-units/:id — matched by id and owner together. */
export async function handleUpdatePropertyUnit(
  request: Request,
  rawId: string | undefined,
  deps: PropertyUnitRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundUnit(rawId ?? '')
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateUpdatePropertyUnit(body)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const [row] = await updateOwnedPropertyUnitQuery(
      deps.database(),
      id,
      authorization.identity.userId,
      validated.value,
    )

    if (row === undefined) {
      return notFoundUnit(id)
    }

    return jsonResponse(
      200,
      ok(PROPERTY_UNIT_UPDATED_MESSAGE, toPropertyUnit(row)),
    )
  } catch (error) {
    return sqlStateOf(error) === UNIQUE_VIOLATION
      ? duplicateUnitName()
      : paymentFailureResponse(error)
  }
}

/** DELETE /api/property-units/:id — matched by id and owner together. */
export async function handleDeletePropertyUnit(
  request: Request,
  rawId: string | undefined,
  deps: PropertyUnitRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundUnit(rawId ?? '')
  }

  try {
    const deleted = await deleteOwnedPropertyUnitQuery(
      deps.database(),
      id,
      authorization.identity.userId,
    )

    if (deleted.length === 0) {
      return notFoundUnit(id)
    }

    return jsonResponse(200, ok(PROPERTY_UNIT_DELETED_MESSAGE))
  } catch (error) {
    return paymentFailureResponse(error)
  }
}
