import { createFileRoute } from '@tanstack/react-router'

import {
  handleDeletePaymentReminder,
  handleGetPaymentReminder,
  handleUpdatePaymentReminder,
} from '#/lib/api/payment-reminder-routes.ts'

// The detail read extends the horizon and returns the occurrences; the edit
// regenerates only unpaid future rows; the delete cascades its history.
export const Route = createFileRoute('/api/payment-reminders/$id')({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        handleGetPaymentReminder(request, params.id),
      PATCH: ({ request, params }) =>
        handleUpdatePaymentReminder(request, params.id),
      DELETE: ({ request, params }) =>
        handleDeletePaymentReminder(request, params.id),
    },
  },
})
