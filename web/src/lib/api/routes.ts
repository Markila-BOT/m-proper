// web/src/lib/api/routes.ts
/**
 * The `/api/properties` handlers. Each one is a plain function over a Request
 * and an injectable set of collaborators, so the whole status matrix is
 * testable without a database and the route files stay one-liners.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then validation (400), then the query. A
 * database that fails to connect is 503; any other query error is 500 and never
 * carries the driver's text.
 */
import { fail, jsonResponse, ok } from './envelope.ts'
import { databaseFailure, sqlStateOf } from './errors.ts'
import {
  deleteOwnedPropertyQuery,
  deletedOrNotFound,
  insertOwnedPropertyQuery,
  listOwnedPropertiesQuery,
  parsePropertyId,
  toProperty,
  updateOwnedPropertyQuery,
  validateCreateProperty,
  validateUpdateProperty,
} from './properties.ts'
import {
  DUPLICATE_UNIT_NAME_MESSAGE,
  insertOwnedPropertyAccountQuery,
  insertOwnedPropertyUnitQuery,
  listOwnedPropertyAccountsQuery,
  listOwnedPropertyUnitsQuery,
} from './property-accounts.ts'
import type {
  PropertyAccountRow,
  PropertyUnitRow,
} from './property-accounts.ts'
import { readIdentity, assertSameOrigin } from '../auth/session.ts'
import { getDatabase } from '../db.ts'
import type { AppDatabase } from '../db.ts'
import type { IdentityResult } from '../auth/session.ts'
import type { Identity } from '../auth/verifier.ts'

export const UNAUTHORIZED_MESSAGE = 'Unauthorized'
export const AUTH_UNAVAILABLE_MESSAGE =
  'Authentication is temporarily unavailable. Try again shortly.'
export const ORIGIN_REFUSED_MESSAGE = 'Request origin is not allowed'
export const PROPERTY_ID_REQUIRED_MESSAGE = 'Property ID is required'
export const PROPERTY_UPDATED_MESSAGE = 'Property updated successfully'
const INVALID_BODY_MESSAGE = 'Invalid request body'
const UNIQUE_VIOLATION = '23505'

function groupByProperty<T extends { propertyId: string }>(
  rows: readonly T[],
): Map<string, T[]> {
  const grouped = new Map<string, T[]>()

  for (const row of rows) {
    const list = grouped.get(row.propertyId) ?? []
    list.push(row)
    grouped.set(row.propertyId, list)
  }

  return grouped
}

export interface PropertyRouteDeps {
  identity: (request: Request) => Promise<IdentityResult>
  database: () => AppDatabase
}

/** The production collaborators. Both read their environment per request. */
export function defaultPropertyRouteDeps(): PropertyRouteDeps {
  return {
    identity: readIdentity,
    database: () => getDatabase().db,
  }
}

type Authorization =
  { ok: true; identity: Identity } | { ok: false; response: Response }

async function authorize(
  request: Request,
  deps: PropertyRouteDeps,
  { mutating }: { mutating: boolean },
): Promise<Authorization> {
  const result = await deps.identity(request)

  if (!result.ok) {
    return {
      ok: false,
      response: jsonResponse(
        result.status,
        fail(
          result.status === 401
            ? UNAUTHORIZED_MESSAGE
            : AUTH_UNAVAILABLE_MESSAGE,
        ),
      ),
    }
  }

  if (mutating) {
    const origin = assertSameOrigin(request)

    if (!origin.ok) {
      return {
        ok: false,
        response: jsonResponse(403, fail(ORIGIN_REFUSED_MESSAGE)),
      }
    }
  }

  return { ok: true, identity: result.identity }
}

function failureResponse(error: unknown): Response {
  const failure = databaseFailure(error)

  return jsonResponse(failure.status, fail(failure.message))
}

/** GET /api/properties — the owner's rows, active-first then newest-first. */
export async function handleListProperties(
  request: Request,
  deps: PropertyRouteDeps = defaultPropertyRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: false })

  if (!authorization.ok) {
    return authorization.response
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const rows = await listOwnedPropertiesQuery(database, ownerId)
    const units = await listOwnedPropertyUnitsQuery(database, ownerId)
    const accounts = await listOwnedPropertyAccountsQuery(database, ownerId)
    const unitsByProperty = groupByProperty(units)
    const accountsByProperty = groupByProperty(accounts)

    return jsonResponse(
      200,
      ok(
        'Properties fetched successfully',
        rows.map((row) =>
          toProperty(
            row,
            unitsByProperty.get(row.id) ?? [],
            accountsByProperty.get(row.id) ?? [],
          ),
        ),
      ),
    )
  } catch (error) {
    return failureResponse(error)
  }
}

/** POST /api/properties — validate, then write the verified owner's row. */
export async function handleCreateProperty(
  request: Request,
  deps: PropertyRouteDeps = defaultPropertyRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: true })

  if (!authorization.ok) {
    return authorization.response
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateCreateProperty(body, authorization.identity)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const property = validated.value
    const created = await deps.database().transaction(async (tx) => {
      const [row] = await insertOwnedPropertyQuery(tx, property)
      const base = Date.now()
      let tick = 0
      const units: PropertyUnitRow[] = []
      const accounts: PropertyAccountRow[] = []

      const insertAccount = async (
        account: (typeof property.accounts)[number],
        unitId: string | null,
      ) => {
        const [inserted] = await insertOwnedPropertyAccountQuery(
          tx,
          {
            ownerId: property.ownerId,
            propertyId: row.id,
            unitId,
            ...account,
          },
          new Date(base + tick++),
        )
        accounts.push(inserted)
      }

      for (const unit of property.units) {
        const [inserted] = await insertOwnedPropertyUnitQuery(
          tx,
          {
            ownerId: property.ownerId,
            propertyId: row.id,
            name: unit.name,
          },
          new Date(base + tick++),
        )
        units.push(inserted)

        for (const account of unit.accounts) {
          await insertAccount(account, inserted.id)
        }
      }

      for (const account of property.accounts) {
        await insertAccount(account, null)
      }

      return toProperty(row, units, accounts)
    })

    return jsonResponse(201, ok('Property created successfully', created))
  } catch (error) {
    return sqlStateOf(error) === UNIQUE_VIOLATION
      ? jsonResponse(400, fail(DUPLICATE_UNIT_NAME_MESSAGE))
      : failureResponse(error)
  }
}

/** PATCH /api/properties/:id — update fields and return the nested property. */
export async function handleUpdateProperty(
  request: Request,
  rawId: string | undefined,
  deps: PropertyRouteDeps = defaultPropertyRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: true })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePropertyId(rawId ?? '')

  if (id === null) {
    return jsonResponse(400, fail(PROPERTY_ID_REQUIRED_MESSAGE))
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateUpdateProperty(body)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const [row] = await updateOwnedPropertyQuery(
      database,
      id,
      ownerId,
      validated.value,
    )

    if (row === undefined) {
      return jsonResponse(404, fail(`Property ${id} not found`))
    }

    const units = (await listOwnedPropertyUnitsQuery(database, ownerId)).filter(
      (unit) => unit.propertyId === row.id,
    )
    const accounts = (
      await listOwnedPropertyAccountsQuery(database, ownerId)
    ).filter((account) => account.propertyId === row.id)

    return jsonResponse(
      200,
      ok(PROPERTY_UPDATED_MESSAGE, toProperty(row, units, accounts)),
    )
  } catch (error) {
    return failureResponse(error)
  }
}

/** DELETE /api/properties/:id — matched by id and owner together. */
export async function handleDeleteProperty(
  request: Request,
  rawId: string | undefined,
  deps: PropertyRouteDeps = defaultPropertyRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: true })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePropertyId(rawId ?? '')

  if (id === null) {
    return jsonResponse(400, fail(PROPERTY_ID_REQUIRED_MESSAGE))
  }

  try {
    const deleted = await deleteOwnedPropertyQuery(
      deps.database(),
      id,
      authorization.identity.userId,
    )
    const mapped = deletedOrNotFound(deleted.length, id)

    if (!mapped.ok) {
      return jsonResponse(mapped.status, fail(mapped.message))
    }

    return jsonResponse(200, ok('Property deleted successfully'))
  } catch (error) {
    return failureResponse(error)
  }
}

/** DELETE /api/properties — no id, so the spec's 400 envelope. */
export async function handleDeleteWithoutId(
  request: Request,
  deps: PropertyRouteDeps = defaultPropertyRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: true })

  if (!authorization.ok) {
    return authorization.response
  }

  return jsonResponse(400, fail(PROPERTY_ID_REQUIRED_MESSAGE))
}
