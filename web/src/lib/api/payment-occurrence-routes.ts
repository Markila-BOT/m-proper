// web/src/lib/api/payment-occurrence-routes.ts
/**
 * The `/api/payment-occurrences` handler: PATCH one owned occurrence.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on a
 * state-changing method (403), then the owned row (404), then validation (400),
 * then the transition rules. A foreign or unknown id answers the identical 404,
 * so existence never leaks.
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
  findOwnedOccurrenceQuery,
  planOccurrenceUpdate,
  toPaymentOccurrence,
  updateOwnedOccurrenceQuery,
  validateUpdateOccurrence,
} from './payment-occurrences.ts'

export const PAYMENT_OCCURRENCE_UPDATED_MESSAGE =
  'Payment occurrence updated successfully'

function notFoundOccurrence(id: string): Response {
  return jsonResponse(404, fail(`Payment occurrence ${id} not found`))
}

/**
 * PATCH /api/payment-occurrences/:id — the expected amount, the status
 * transition, the paid amount/date, and the ledger link.
 */
export async function handleUpdatePaymentOccurrence(
  request: Request,
  rawId: string | undefined,
  deps: PaymentRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: true,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundOccurrence(rawId ?? '')
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const stored = (await findOwnedOccurrenceQuery(database, id, ownerId)).at(0)

    if (stored === undefined) {
      return notFoundOccurrence(id)
    }

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
    }

    const validated = validateUpdateOccurrence(body)

    if (!validated.ok) {
      return jsonResponse(validated.status, fail(validated.message))
    }

    const plan = planOccurrenceUpdate(stored, validated.value)

    if (!plan.ok) {
      return jsonResponse(plan.status, fail(plan.message))
    }

    const [row] = await updateOwnedOccurrenceQuery(
      database,
      id,
      ownerId,
      plan.changes,
    )

    return jsonResponse(
      200,
      ok(PAYMENT_OCCURRENCE_UPDATED_MESSAGE, toPaymentOccurrence(row)),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}
