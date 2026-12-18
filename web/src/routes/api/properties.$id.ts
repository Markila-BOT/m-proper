import { createFileRoute } from '@tanstack/react-router'

import { handleDeleteProperty, handleUpdateProperty } from '#/lib/api/routes.ts'

// Matched by id and owner together: a foreign row and an unknown id both match
// zero rows and answer the identical 404.
export const Route = createFileRoute('/api/properties/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }) => handleUpdateProperty(request, params.id),
      DELETE: ({ request, params }) => handleDeleteProperty(request, params.id),
    },
  },
})
