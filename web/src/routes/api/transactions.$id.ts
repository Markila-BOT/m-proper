import { createFileRoute } from '@tanstack/react-router'

import { handleDeleteTransaction } from '#/lib/api/transaction-routes.ts'

// Matched by id and owner together: a foreign row and an unknown id both match
// zero rows and answer the identical 404.
export const Route = createFileRoute('/api/transactions/$id')({
  server: {
    handlers: {
      DELETE: ({ request, params }) =>
        handleDeleteTransaction(request, params.id),
    },
  },
})
