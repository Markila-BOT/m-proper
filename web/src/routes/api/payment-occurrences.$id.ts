import { createFileRoute } from '@tanstack/react-router'

import { handleUpdatePaymentOccurrence } from '#/lib/api/payment-occurrence-routes.ts'

// The occurrence edit: the expected amount, the status transition, the paid
// amount/date, and the ledger link. A deleted occurrence's id answers 404.
export const Route = createFileRoute('/api/payment-occurrences/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        handleUpdatePaymentOccurrence(request, params.id),
    },
  },
})
