import { createFileRoute } from '@tanstack/react-router'

import {
  handleCreatePaymentReminder,
  handleListPaymentReminders,
} from '#/lib/api/payment-reminder-routes.ts'

// A list materializes any due dates the horizon has reached; a create
// generates the schedule and answers the summary with its names.
export const Route = createFileRoute('/api/payment-reminders')({
  server: {
    handlers: {
      GET: ({ request }) => handleListPaymentReminders(request),
      POST: ({ request }) => handleCreatePaymentReminder(request),
    },
  },
})
