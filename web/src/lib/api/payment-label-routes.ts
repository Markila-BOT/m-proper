// web/src/lib/api/payment-label-routes.ts
/**
 * The `/api/payment-labels` handlers: list with usage counts, create, rename,
 * and delete. A label is unique per landlord, so a duplicate name is a 400;
 * a label a reminder holds refuses deletion with a 409 that names the holders.
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then validation (400), then the owned row. A
 * foreign or unknown id answers the identical 404.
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
  deleteOwnedPaymentLabelQuery,
  findOwnedPaymentLabelQuery,
  insertOwnedPaymentLabelQuery,
  labelHoldersQuery,
  listOwnedPaymentLabelsQuery,
  paymentLabelInUseMessage,
  toPaymentLabel,
  updateOwnedPaymentLabelQuery,
  validateCreatePaymentLabel,
  validateUpdatePaymentLabel,
} from './payment-labels.ts'
import type { LabelHolderRow } from './payment-labels.ts'
import type { AppDatabase } from '../db.ts'

export const PAYMENT_LABELS_FETCHED_MESSAGE =
  'Payment labels fetched successfully'
export const PAYMENT_LABEL_CREATED_MESSAGE =
  'Payment label created successfully'
export const PAYMENT_LABEL_UPDATED_MESSAGE =
  'Payment label updated successfully'
export const PAYMENT_LABEL_DELETED_MESSAGE =
  'Payment label deleted successfully'

/** Postgres unique violation: a label name the landlord already holds. */
const UNIQUE_VIOLATION = '23505'
/** Postgres foreign-key violation: a reminder still references the label. */
const FOREIGN_KEY_VIOLATION = '23503'

function notFoundLabel(id: string): Response {
  return jsonResponse(404, fail(`Payment label ${id} not found`))
}

function duplicateNameLabel(name: string): Response {
  return jsonResponse(400, fail(`Payment label "${name}" already exists`))
}

function inUseLabel(
  name: string,
  holders: readonly LabelHolderRow[],
): Response {
  return jsonResponse(409, fail(paymentLabelInUseMessage(name, holders)))
}

/** A 409 that names whichever reminder still holds the label. */
async function heldLabelResponse(
  database: AppDatabase,
  id: string,
  ownerId: string,
): Promise<Response> {
  const holders = await labelHoldersQuery(database, id, ownerId)

  if (holders.length === 0) {
    return notFoundLabel(id)
  }

  const label = (await findOwnedPaymentLabelQuery(database, id, ownerId)).at(0)

  return label === undefined
    ? notFoundLabel(id)
    : inUseLabel(label.name, holders)
}

/** The label's current usage count, so an update answers the same shape. */
async function usageCountOf(
  database: AppDatabase,
  id: string,
  ownerId: string,
): Promise<number> {
  const rows = await listOwnedPaymentLabelsQuery(database, ownerId)

  return rows.find((row) => row.id === id)?.usageCount ?? 0
}

/** GET /api/payment-labels — the owner's picklist with its usage counts. */
export async function handleListPaymentLabels(
  request: Request,
  deps: PaymentRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: false,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  try {
    const rows = await listOwnedPaymentLabelsQuery(
      deps.database(),
      authorization.identity.userId,
    )

    return jsonResponse(
      200,
      ok(
        PAYMENT_LABELS_FETCHED_MESSAGE,
        rows.map((row) => toPaymentLabel(row, row.usageCount)),
      ),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** POST /api/payment-labels — validate, then write the verified owner's row. */
export async function handleCreatePaymentLabel(
  request: Request,
  deps: PaymentRouteDeps = defaultPaymentRouteDeps(),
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

  const validated = validateCreatePaymentLabel(body, authorization.identity)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const [row] = await insertOwnedPaymentLabelQuery(
      deps.database(),
      validated.value,
    )

    return jsonResponse(
      201,
      ok(PAYMENT_LABEL_CREATED_MESSAGE, toPaymentLabel(row)),
    )
  } catch (error) {
    return sqlStateOf(error) === UNIQUE_VIOLATION
      ? duplicateNameLabel(validated.value.name)
      : paymentFailureResponse(error)
  }
}

/** PATCH /api/payment-labels/:id — matched by id and owner together. */
export async function handleUpdatePaymentLabel(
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
    return notFoundLabel(rawId ?? '')
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
  }

  const validated = validateUpdatePaymentLabel(body)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const row = (
      await updateOwnedPaymentLabelQuery(database, id, ownerId, validated.value)
    ).at(0)

    if (row === undefined) {
      return notFoundLabel(id)
    }

    const usageCount = await usageCountOf(database, id, ownerId)

    return jsonResponse(
      200,
      ok(PAYMENT_LABEL_UPDATED_MESSAGE, toPaymentLabel(row, usageCount)),
    )
  } catch (error) {
    return sqlStateOf(error) === UNIQUE_VIOLATION
      ? duplicateNameLabel(validated.value.name ?? id)
      : paymentFailureResponse(error)
  }
}

/**
 * DELETE /api/payment-labels/:id — refused with 409 while any reminder holds
 * the label, naming the holder's property and start date.
 */
export async function handleDeletePaymentLabel(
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
    return notFoundLabel(rawId ?? '')
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const holders = await labelHoldersQuery(database, id, ownerId)

    if (holders.length > 0) {
      const label = (
        await findOwnedPaymentLabelQuery(database, id, ownerId)
      ).at(0)

      if (label === undefined) {
        return notFoundLabel(id)
      }

      return inUseLabel(label.name, holders)
    }

    const deleted = await deleteOwnedPaymentLabelQuery(database, id, ownerId)

    if (deleted.length === 0) {
      return notFoundLabel(id)
    }

    return jsonResponse(200, ok(PAYMENT_LABEL_DELETED_MESSAGE))
  } catch (error) {
    // A reminder landed between the check and the delete: the database's
    // restrict still refuses, and the answer is the same 409.
    if (sqlStateOf(error) === FOREIGN_KEY_VIOLATION) {
      return heldLabelResponse(
        deps.database(),
        id,
        authorization.identity.userId,
      )
    }

    return paymentFailureResponse(error)
  }
}
