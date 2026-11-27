import { createFileRoute } from '@tanstack/react-router'

import {
  handleCreateTransaction,
  handleListTransactions,
} from '#/lib/api/transaction-routes.ts'

// The ledger envelope and status codes: list every row the caller owns, create
// with an optional client id (200 when that id already exists), and the
// distinct delete route for a single entry.
export const Route = createFileRoute('/api/transactions')({
  server: {
    handlers: {
      GET: ({ request }) => handleListTransactions(request),
      POST: ({ request }) => handleCreateTransaction(request),
    },
  },
})
