import { createFileRoute } from '@tanstack/react-router'

import {
  handleDeletePropertyAccount,
  handleUpdatePropertyAccount,
} from '#/lib/api/property-account-routes.ts'

// Matched by id and owner together: a foreign row and an unknown id answer
// the identical 404; a unit from another property answers 400.
export const Route = createFileRoute('/api/property-accounts/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        handleUpdatePropertyAccount(request, params.id),
      DELETE: ({ request, params }) =>
        handleDeletePropertyAccount(request, params.id),
    },
  },
})
