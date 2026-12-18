import { createFileRoute } from '@tanstack/react-router'

import {
  handleDeletePropertyUnit,
  handleUpdatePropertyUnit,
} from '#/lib/api/property-unit-routes.ts'

// Matched by id and owner together: a foreign row and an unknown id answer
// the identical 404; a duplicate name answers 400.
export const Route = createFileRoute('/api/property-units/$id')({
  server: {
    handlers: {
      PATCH: ({ request, params }) =>
        handleUpdatePropertyUnit(request, params.id),
      DELETE: ({ request, params }) =>
        handleDeletePropertyUnit(request, params.id),
    },
  },
})
