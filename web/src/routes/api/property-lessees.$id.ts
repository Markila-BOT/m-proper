import { createFileRoute } from '@tanstack/react-router'

import {
  handleDeletePropertyLessee,
  handleUpdatePropertyLessee,
} from '#/lib/api/property-lessee-routes.ts'

// Matched by id and owner together: a foreign row and an unknown id answer
// the identical 404; a unit from another property answers 400.
export const Route = createFileRoute('/api/property-lessees/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        handleUpdatePropertyLessee(request, params.id),
      DELETE: ({ request, params }) =>
        handleDeletePropertyLessee(request, params.id),
    },
  },
})
