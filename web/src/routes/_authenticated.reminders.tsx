import { createFileRoute } from '@tanstack/react-router'

import RemindersView from '#/components/RemindersView'

// The Reminders surface: the fourth section tab, hanging off the same
// signed-in guard as every ledger screen — a visitor with no session is sent
// to sign-in with this URL as the return target.
export const Route = createFileRoute('/_authenticated/reminders')({
  component: RemindersView,
})
