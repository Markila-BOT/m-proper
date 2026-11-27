// web/src/lib/api/transaction-routes.ts
/**
 * The `/api/transactions` handlers. Each one is a plain function over a Request
 * and an injectable set of collaborators, so the whole status matrix is
 * testable without a database and the route files stay one-liners.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then validation (400), then the owned-property
 * check (404), then the query. A database that fails to connect is 503; any
 * other query error is 500 and never carries the driver's text.
 *
 * The create is idempotent through the composite `(owner_id, id)` key: a
 * repeated id inserts nothing and answers 200 with the row that already exists,
 * which is how ledger restore works.
 */
import { fail, jsonResponse, ok } from './envelope.ts'
import { databaseFailure } from './errors.ts'
import {
  AUTH_UNAVAILABLE_MESSAGE,
  ORIGIN_REFUSED_MESSAGE,
  UNAUTHORIZED_MESSAGE,
} from './routes.ts'
import {
  INVALID_BODY_MESSAGE,
  createdOrExisting,
  deleteOwnedTransactionQuery,
  findOwnedTransactionQuery,
  insertOwnedTransactionQuery,
  listOwnedTransactionsQuery,
  ownedPropertyExistsQuery,
  parseTransactionId,
  toTransaction,
  transactionDeletedOrNotFound,
  validateCreateTransaction,
} from './transactions.ts'
import type { TransactionRow } from './transactions.ts'
import { assertSameOrigin, readIdentity } from '../auth/session.ts'
import { getDatabase } from '../db.ts'
import type { AppDatabase } from '../db.ts'
import type { IdentityResult } from '../auth/session.ts'
import type { Identity } from '../auth/verifier.ts'

export const TRANSACTION_ID_REQUIRED_MESSAGE = 'Transaction ID is required'
export const TRANSACTIONS_FETCHED_MESSAGE = 'Transactions fetched successfully'
export const TRANSACTION_CREATED_MESSAGE = 'Transaction created successfully'
export const TRANSACTION_EXISTING_MESSAGE = 'Transaction already exists'
export const TRANSACTION_DELETED_MESSAGE = 'Transaction deleted successfully'

const INTERNAL_MESSAGE = 'Internal server error'

export interface TransactionRouteDeps {
  identity: (request: Request) => Promise<IdentityResult>
  database: () => AppDatabase
}

/** The production collaborators. Both read their environment per request. */
export function defaultTransactionRouteDeps(): TransactionRouteDeps {
  return {
    identity: readIdentity,
    database: () => getDatabase().db,
  }
}

type Authorization =
  { ok: true; identity: Identity } | { ok: false; response: Response }

async function authorize(
  request: Request,
  deps: TransactionRouteDeps,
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

function notFoundProperty(propertyId: string): Response {
  return jsonResponse(404, fail(`Property ${propertyId} not found`))
}

/** GET /api/transactions — the owner's rows, oldest date first, then by id. */
export async function handleListTransactions(
  request: Request,
  deps: TransactionRouteDeps = defaultTransactionRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: false })

  if (!authorization.ok) {
    return authorization.response
  }

  try {
    const rows = await listOwnedTransactionsQuery(
      deps.database(),
      authorization.identity.userId,
    )

    return jsonResponse(
      200,
      ok(
        TRANSACTIONS_FETCHED_MESSAGE,
        rows.map((row) => toTransaction(row)),
      ),
    )
  } catch (error) {
    return failureResponse(error)
  }
}

/**
 * POST /api/transactions — validate, check the property is the caller's, then
 * insert. A conflict on the owner-scoped id answers the existing row with 200.
 */
export async function handleCreateTransaction(
  request: Request,
  deps: TransactionRouteDeps = defaultTransactionRouteDeps(),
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

  const validated = validateCreateTransaction(body, authorization.identity)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const properties = await ownedPropertyExistsQuery(
      database,
      validated.value.propertyId,
      ownerId,
    )

    if (properties.length === 0) {
      return notFoundProperty(validated.value.propertyId)
    }

    const inserted =
      (await insertOwnedTransactionQuery(database, validated.value)).at(0) ??
      null
    let existing: TransactionRow | null = null

    if (inserted === null) {
      existing =
        (
          await findOwnedTransactionQuery(database, validated.value.id, ownerId)
        ).at(0) ?? null
    }

    const mapped = createdOrExisting(inserted, existing)

    if (!mapped.ok) {
      return jsonResponse(mapped.status, fail(INTERNAL_MESSAGE))
    }

    return jsonResponse(
      mapped.status,
      ok(
        mapped.status === 201
          ? TRANSACTION_CREATED_MESSAGE
          : TRANSACTION_EXISTING_MESSAGE,
        toTransaction(mapped.row),
      ),
    )
  } catch (error) {
    return failureResponse(error)
  }
}

/** DELETE /api/transactions/:id — matched by id and owner together. */
export async function handleDeleteTransaction(
  request: Request,
  rawId: string | undefined,
  deps: TransactionRouteDeps = defaultTransactionRouteDeps(),
): Promise<Response> {
  const authorization = await authorize(request, deps, { mutating: true })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parseTransactionId(rawId ?? '')

  if (id === null) {
    return jsonResponse(400, fail(TRANSACTION_ID_REQUIRED_MESSAGE))
  }

  try {
    const deleted = await deleteOwnedTransactionQuery(
      deps.database(),
      id,
      authorization.identity.userId,
    )
    const mapped = transactionDeletedOrNotFound(deleted.length, id)

    if (!mapped.ok) {
      return jsonResponse(mapped.status, fail(mapped.message))
    }

    return jsonResponse(200, ok(TRANSACTION_DELETED_MESSAGE))
  } catch (error) {
    return failureResponse(error)
  }
}
