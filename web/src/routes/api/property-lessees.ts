import { createFileRoute } from '@tanstack/react-router'

import {
  handleCreatePropertyLessee,
  handleListPropertyLessees,
} from '#/lib/api/property-lessee-routes.ts'

export const Route = createFileRoute('/api/property-lessees')({
  server: {
    handlers: {
      GET: ({ request }) => handleListPropertyLessees(request),
      POST: ({ request }) => handleCreatePropertyLessee(request),
    },
  },
})
