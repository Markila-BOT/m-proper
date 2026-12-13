import { createFileRoute } from '@tanstack/react-router'

import SettingsView from '#/components/SettingsView'

// Settings debuts with the Payment labels manager; it hangs off the same
// signed-in guard as every ledger screen, so a visitor with no session is
// sent to sign-in with this URL as the return target.
export const Route = createFileRoute('/_authenticated/settings')({
  component: SettingsView,
})
