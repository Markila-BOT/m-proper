import { createFileRoute } from '@tanstack/react-router'

import { handleCreatePropertyAccount } from '#/lib/api/property-account-routes.ts'

// Accounts are read with their property; this collection route creates one.
export const Route = createFileRoute('/api/property-accounts')({
  server: {
    handlers: {
      POST: ({ request }) => handleCreatePropertyAccount(request),
    },
  },
})
