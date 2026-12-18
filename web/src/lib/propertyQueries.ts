// web/src/lib/propertyQueries.ts
// Shared invalidation for the properties query. Every property/unit/account
// mutation refreshes the list; deleting a property also refreshes the ledger
// because the database cascade removes its entries, and lessee mutations and
// cascading deletes refresh the lessees query.
import type { QueryClient } from '@tanstack/react-query'

import { queryKeys } from './api-client.ts'

type Invalidator = Pick<QueryClient, 'invalidateQueries'>

export function invalidatePropertiesQueries(
  queryClient: Invalidator,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.properties.all,
  })
}

export function invalidatePropertyLesseesQueries(
  queryClient: Invalidator,
): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.propertyLessees.all,
  })
}

export async function invalidatePropertyDeletionQueries(
  queryClient: Invalidator,
): Promise<void> {
  await Promise.all([
    invalidatePropertiesQueries(queryClient),
    queryClient.invalidateQueries({
      queryKey: queryKeys.transactions.all,
    }),
    invalidatePropertyLesseesQueries(queryClient),
  ])
}
