import { createFileRoute } from '@tanstack/react-router'

import { handleCreatePropertyUnit } from '#/lib/api/property-unit-routes.ts'

// Units are read with their property; this collection route creates one.
export const Route = createFileRoute('/api/property-units')({
  server: {
    handlers: {
      POST: ({ request }) => handleCreatePropertyUnit(request),
    },
  },
})
