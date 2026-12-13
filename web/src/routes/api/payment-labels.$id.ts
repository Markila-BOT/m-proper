import { createFileRoute } from '@tanstack/react-router'

import {
  handleDeletePaymentLabel,
  handleUpdatePaymentLabel,
} from '#/lib/api/payment-label-routes.ts'

// Matched by id and owner together: a foreign row and an unknown id both answer
// the identical 404. A label a reminder holds answers 409.
export const Route = createFileRoute('/api/payment-labels/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        handleUpdatePaymentLabel(request, params.id),
      DELETE: ({ request, params }) =>
        handleDeletePaymentLabel(request, params.id),
    },
  },
})
