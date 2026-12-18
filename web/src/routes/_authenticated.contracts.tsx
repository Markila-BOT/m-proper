import { createFileRoute } from '@tanstack/react-router'

import ContractsView from '#/components/ContractsView'

// The Contracts surface: another section tab behind the signed-in guard, so
// a visitor with no session is sent to sign-in with this URL as the return
// target. Contract details live only in the view's component state.
export const Route = createFileRoute('/_authenticated/contracts')({
  component: ContractsView,
})
