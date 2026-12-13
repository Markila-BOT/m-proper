// web/src/lib/api/payment-route-support.ts
/**
 * The boundary the payment label and reminder handlers share: identity first
 * (401/503), then the same-origin gate on state-changing methods (403), then a
 * database failure mapped to its status. The owner always comes from the
 * verified identity, never the body (ADR-0007, ADR-0008).
 *
 * The messages are the properties routes' own, so the reminders endpoints
 * answer the same envelope for the same boundary condition.
 */
import { fail, jsonResponse } from './envelope.ts'
import { databaseFailure } from './errors.ts'
import { parsePropertyId } from './properties.ts'
import {
  AUTH_UNAVAILABLE_MESSAGE,
  ORIGIN_REFUSED_MESSAGE,
  UNAUTHORIZED_MESSAGE,
} from './routes.ts'
import { assertSameOrigin, readIdentity } from '../auth/session.ts'
import { getDatabase } from '../db.ts'
import type { AppDatabase } from '../db.ts'
import type { IdentityResult } from '../auth/session.ts'
import type { Identity } from '../auth/verifier.ts'

export const INVALID_BODY_MESSAGE = 'Invalid request body'

export interface PaymentRouteDeps {
  identity: (request: Request) => Promise<IdentityResult>
  database: () => AppDatabase
}

/** The production collaborators. Both read their environment per request. */
export function defaultPaymentRouteDeps(): PaymentRouteDeps {
  return {
    identity: readIdentity,
    database: () => getDatabase().db,
  }
}

export type PaymentAuthorization =
  { ok: true; identity: Identity } | { ok: false; response: Response }

/** Identity first, then the same-origin gate on a state-changing method. */
export async function authorizePaymentRequest(
  request: Request,
  deps: PaymentRouteDeps,
  { mutating }: { mutating: boolean },
): Promise<PaymentAuthorization> {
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

/** A thrown query becomes 503 when unreachable, 500 otherwise. */
export function paymentFailureResponse(error: unknown): Response {
  const failure = databaseFailure(error)

  return jsonResponse(failure.status, fail(failure.message))
}

/**
 * The id segment as a UUID. A malformed id is not found, exactly as an unknown
 * or another landlord's id is, so a bad shape never leaks that distinction.
 */
export function parsePaymentId(value: string): string | null {
  return parsePropertyId(value)
}

/** The SQLSTATE a thrown Postgres error carries, when it carries one. */
export function sqlStateOf(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code

    return typeof code === 'string' ? code : null
  }

  return null
}
