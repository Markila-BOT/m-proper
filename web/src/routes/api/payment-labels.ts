import { createFileRoute } from '@tanstack/react-router'

import {
  handleCreatePaymentLabel,
  handleListPaymentLabels,
} from '#/lib/api/payment-label-routes.ts'

// The managed picklist: a list with usage counts, and a create whose duplicate
// name answers 400. Both derive the owner from the verified session.
export const Route = createFileRoute('/api/payment-labels')({
  server: {
    handlers: {
      GET: ({ request }) => handleListPaymentLabels(request),
      POST: ({ request }) => handleCreatePaymentLabel(request),
    },
  },
})
