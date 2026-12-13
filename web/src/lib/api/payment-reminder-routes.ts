// web/src/lib/api/payment-reminder-routes.ts
/**
 * The `/api/payment-reminders` handlers: list, create, read, edit, and delete.
 *
 * A read materializes the due dates the occurrence horizon has not yet
 * reached, so the summary's `nextDueDate` is current and a detail read always
 * carries the schedule. An edit replaces only unpaid occurrences due today or
 * later, keeping paid, skipped, and past unpaid rows (design decision 2).
 *
 * Order at the boundary: identity (401/503), then the same-origin gate on
 * state-changing methods (403), then the owned row (404), then validation
 * (400), then the query. A foreign or unknown id answers the identical 404.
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
import { findOwnedPaymentLabelQuery } from './payment-labels.ts'
import {
  END_DATE_BEFORE_START_MESSAGE,
  INVALID_TODAY_MESSAGE,
  findOwnedPaymentReminderQuery,
  insertOccurrencesQuery,
  insertOwnedPaymentReminderQuery,
  isCalendarDate,
  listOwnedPaymentRemindersQuery,
  localToday,
  nextOccurrenceDates,
  planRegeneration,
  toPaymentReminder,
  updateOwnedPaymentReminderQuery,
  validateCreatePaymentReminder,
  validateUpdatePaymentReminder,
  deleteOwnedPaymentReminderQuery,
} from './payment-reminders.ts'
import type {
  PaymentReminderChanges,
  PaymentReminderRow,
  RecurrenceRule,
} from './payment-reminders.ts'
import {
  deleteOccurrencesQuery,
  listOwnedOccurrencesQuery,
  toPaymentOccurrence,
} from './payment-occurrences.ts'
import { ownedPropertyExistsQuery } from './transactions.ts'
import type { ReminderFrequency } from '../domain.ts'
import type { AppDatabase } from '../db.ts'

export const PAYMENT_REMINDERS_FETCHED_MESSAGE =
  'Payment reminders fetched successfully'
export const PAYMENT_REMINDER_FETCHED_MESSAGE =
  'Payment reminder fetched successfully'
export const PAYMENT_REMINDER_CREATED_MESSAGE =
  'Payment reminder created successfully'
export const PAYMENT_REMINDER_UPDATED_MESSAGE =
  'Payment reminder updated successfully'
export const PAYMENT_REMINDER_DELETED_MESSAGE =
  'Payment reminder deleted successfully'

function notFoundReminder(id: string): Response {
  return jsonResponse(404, fail(`Payment reminder ${id} not found`))
}

type ResolvedToday =
  { ok: true; today: string } | { ok: false; response: Response }

/** The optional `?today=YYYY-MM-DD`; the server's own local date otherwise. */
function todayFromRequest(request: Request): ResolvedToday {
  const value = new URL(request.url).searchParams.get('today')

  if (value === null) {
    return { ok: true, today: localToday() }
  }

  if (!isCalendarDate(value)) {
    return {
      ok: false,
      response: jsonResponse(400, fail(INVALID_TODAY_MESSAGE)),
    }
  }

  return { ok: true, today: value }
}

/**
 * Materializes the due dates this read must add. Only an open-ended reminder
 * grows: an end-dated schedule was complete when it was created or edited.
 * `unique (reminder_id, due_date)` makes an existing date a no-op, so a repeat
 * read never duplicates a row or resets an edited amount. A read extends the
 * horizon only: past dates are the create's or the edit's to place, so an edit
 * that deliberately left a past date alone is not backfilled here.
 */
async function materializeOccurrences(
  database: AppDatabase,
  row: PaymentReminderRow,
  ownerId: string,
  today: string,
): Promise<boolean> {
  if (row.endDate !== null) {
    return false
  }

  const dates = nextOccurrenceDates({
    frequency: row.frequency as ReminderFrequency,
    startDate: row.startDate,
    endDate: row.endDate,
    dueDay: row.dueDay,
    today,
  }).filter((dueDate) => dueDate >= today)

  if (dates.length === 0) {
    return false
  }

  const inserted = await insertOccurrencesQuery(
    database,
    dates.map((dueDate) => ({
      ownerId,
      reminderId: row.id,
      dueDate,
      expectedAmount: Number(row.defaultAmount),
    })),
  )

  return inserted.length > 0
}

/** GET /api/payment-reminders — the owner's summaries, names included. */
export async function handleListPaymentReminders(
  request: Request,
  deps: PaymentRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: false,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const resolved = todayFromRequest(request)

  if (!resolved.ok) {
    return resolved.response
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    let rows = await listOwnedPaymentRemindersQuery(database, ownerId)
    let grew = false

    for (const row of rows) {
      grew =
        (await materializeOccurrences(
          database,
          row,
          ownerId,
          resolved.today,
        )) || grew
    }

    if (grew) {
      rows = await listOwnedPaymentRemindersQuery(database, ownerId)
    }

    return jsonResponse(
      200,
      ok(
        PAYMENT_REMINDERS_FETCHED_MESSAGE,
        rows.map((row) => toPaymentReminder(row, resolved.today)),
      ),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** POST /api/payment-reminders — validate, then generate the schedule. */
export async function handleCreatePaymentReminder(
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

  const validated = validateCreatePaymentReminder(body, authorization.identity)

  if (!validated.ok) {
    return jsonResponse(validated.status, fail(validated.message))
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const property = await ownedPropertyExistsQuery(
      database,
      validated.value.propertyId,
      ownerId,
    )

    if (property.length === 0) {
      return jsonResponse(
        404,
        fail(`Property ${validated.value.propertyId} not found`),
      )
    }

    const label = await findOwnedPaymentLabelQuery(
      database,
      validated.value.labelId,
      ownerId,
    )

    if (label.length === 0) {
      return jsonResponse(
        404,
        fail(`Payment label ${validated.value.labelId} not found`),
      )
    }

    const [inserted] = await insertOwnedPaymentReminderQuery(
      database,
      validated.value,
    )
    const dates = nextOccurrenceDates(validated.value)

    if (dates.length > 0) {
      await insertOccurrencesQuery(
        database,
        dates.map((dueDate) => ({
          ownerId,
          reminderId: inserted.id,
          dueDate,
          expectedAmount: validated.value.defaultAmount,
        })),
      )
    }

    const [row] = await findOwnedPaymentReminderQuery(
      database,
      inserted.id,
      ownerId,
    )

    return jsonResponse(
      201,
      ok(
        PAYMENT_REMINDER_CREATED_MESSAGE,
        toPaymentReminder(row, validated.value.today),
      ),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** GET /api/payment-reminders/:id — the summary and its occurrences. */
export async function handleGetPaymentReminder(
  request: Request,
  rawId: string | undefined,
  deps: PaymentRouteDeps = defaultPaymentRouteDeps(),
): Promise<Response> {
  const authorization = await authorizePaymentRequest(request, deps, {
    mutating: false,
  })

  if (!authorization.ok) {
    return authorization.response
  }

  const id = parsePaymentId(rawId ?? '')

  if (id === null) {
    return notFoundReminder(rawId ?? '')
  }

  const resolved = todayFromRequest(request)

  if (!resolved.ok) {
    return resolved.response
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const found = (
      await findOwnedPaymentReminderQuery(database, id, ownerId)
    ).at(0)

    if (found === undefined) {
      return notFoundReminder(id)
    }

    let row = found

    if (await materializeOccurrences(database, row, ownerId, resolved.today)) {
      const refreshed = (
        await findOwnedPaymentReminderQuery(database, id, ownerId)
      ).at(0)

      if (refreshed !== undefined) {
        row = refreshed
      }
    }

    const occurrences = await listOwnedOccurrencesQuery(database, id, ownerId)

    return jsonResponse(
      200,
      ok(PAYMENT_REMINDER_FETCHED_MESSAGE, {
        ...toPaymentReminder(row, resolved.today),
        occurrences: occurrences.map((occurrence) =>
          toPaymentOccurrence(occurrence),
        ),
      }),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/** The rule an edit leaves behind: the stored fields the body did not move. */
function mergeRule(
  stored: PaymentReminderRow,
  changes: PaymentReminderChanges,
  today: string,
): RecurrenceRule & { defaultAmount: number } {
  return {
    frequency: (changes.frequency ?? stored.frequency) as ReminderFrequency,
    startDate: changes.startDate ?? stored.startDate,
    endDate: changes.endDate === undefined ? stored.endDate : changes.endDate,
    dueDay: changes.dueDay ?? stored.dueDay,
    defaultAmount:
      changes.defaultAmount === undefined
        ? Number(stored.defaultAmount)
        : changes.defaultAmount,
    today,
  }
}

/**
 * PATCH /api/payment-reminders/:id — update the rule, then regenerate only the
 * unpaid rows due today or later in one transaction.
 */
export async function handleUpdatePaymentReminder(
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
    return notFoundReminder(rawId ?? '')
  }

  try {
    const database = deps.database()
    const ownerId = authorization.identity.userId
    const stored = (
      await findOwnedPaymentReminderQuery(database, id, ownerId)
    ).at(0)

    if (stored === undefined) {
      return notFoundReminder(id)
    }

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return jsonResponse(400, fail(INVALID_BODY_MESSAGE))
    }

    const validated = validateUpdatePaymentReminder(body)

    if (!validated.ok) {
      return jsonResponse(validated.status, fail(validated.message))
    }

    const { today, ...changes } = validated.value
    const merged = mergeRule(stored, changes, today)

    // The stored end date may meet a moved start date (or the reverse), which
    // the body alone cannot see.
    if (merged.endDate !== null && merged.endDate < merged.startDate) {
      return jsonResponse(400, fail(END_DATE_BEFORE_START_MESSAGE))
    }

    await database.transaction(async (tx) => {
      await updateOwnedPaymentReminderQuery(tx, id, ownerId, changes)

      const existing = await listOwnedOccurrencesQuery(tx, id, ownerId)
      const plan = planRegeneration(
        existing,
        nextOccurrenceDates(merged),
        today,
      )

      if (plan.deleteIds.length > 0) {
        await deleteOccurrencesQuery(tx, plan.deleteIds, ownerId)
      }

      if (plan.insertDates.length > 0) {
        await insertOccurrencesQuery(
          tx,
          plan.insertDates.map((dueDate) => ({
            ownerId,
            reminderId: id,
            dueDate,
            expectedAmount: merged.defaultAmount,
          })),
        )
      }
    })

    const [row] = await findOwnedPaymentReminderQuery(database, id, ownerId)

    return jsonResponse(
      200,
      ok(PAYMENT_REMINDER_UPDATED_MESSAGE, toPaymentReminder(row, today)),
    )
  } catch (error) {
    return paymentFailureResponse(error)
  }
}

/**
 * DELETE /api/payment-reminders/:id — one statement, and the cascade takes the
 * occurrences with it, so the deletion is atomic without a transaction.
 */
export async function handleDeletePaymentReminder(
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
    return notFoundReminder(rawId ?? '')
  }

  try {
    const deleted = await deleteOwnedPaymentReminderQuery(
      deps.database(),
      id,
      authorization.identity.userId,
    )

    if (deleted.length === 0) {
      return notFoundReminder(id)
    }

    return jsonResponse(200, ok(PAYMENT_REMINDER_DELETED_MESSAGE))
  } catch (error) {
    return paymentFailureResponse(error)
  }
}
