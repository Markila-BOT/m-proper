// web/src/hooks/useTransactions.ts
// The ledger's data layer: one query for the owner's complete set and one
// mutation per ledger action. The API is the only writer, so every mutation
// invalidates the same list key — every mounted ledger refetches after a
// create, delete, or restore.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'

import { isAlreadyGone, queryKeys, transactionsApi } from '#/lib/api-client'
import type { CreateTransactionRequest } from '#/lib/domain'
import {
  newLedgerId,
  toCreateRequest,
  toLedgerRows,
  toRestoreRequest,
} from '../transactions/rows'
import type { NewLedgerRow } from '../transactions/rows'
import type { Transaction } from '../types/transactions'

// Stable empty set: the views memoise on the array, so a fresh `[]` on every
// render would churn every filter and summary below them.
const EMPTY_LEDGER: Transaction[] = []

function invalidateLedger(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.transactions.lists(),
  })
}

/**
 * Every ledger entry the signed-in owner has. The API order is irrelevant:
 * the views sort and filter client-side over this complete set, which is what
 * keeps the running balance honest (design §3).
 */
export const useTransactions = () => {
  const query = useQuery({
    // One key for the whole book — no paged or filtered variant, because the
    // running balance is only correct over the complete owner set.
    queryKey: queryKeys.transactions.lists(),
    queryFn: async () => toLedgerRows(await transactionsApi.getAll()),
    // The fetch triggers, stated rather than inherited: on mount, on window
    // focus, and after each mutation (the mutations invalidate this key).
    // Nothing is treated as fresh, so another device's delete lands on the
    // next focus.
    staleTime: 0,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    // One quick retry mirrors the properties query: the unreachable state can
    // land within ~1s instead of after the default three-attempt window.
    retry: 1,
  })

  return {
    ...query,
    transactions: query.data ?? EMPTY_LEDGER,
  }
}

/**
 * Records a new line. The id is minted once, before the request goes out, and
 * travels in the body: the form keeps it across a failed attempt, so a retry
 * re-sends the same request and the owner-scoped create returns the same row
 * instead of adding a twin.
 */
export const useCreateTransaction = () => {
  const queryClient = useQueryClient()

  const mutation = useMutation({
    mutationFn: (request: CreateTransactionRequest) =>
      transactionsApi.create(request),
    onSuccess: () => invalidateLedger(queryClient),
  })

  const addTransaction = (row: NewLedgerRow, id: string = newLedgerId()) =>
    mutation.mutateAsync(toCreateRequest(row, id))

  return { ...mutation, addTransaction }
}

/**
 * Removes a line. A 404 means the row is already gone — the delete's goal, not
 * a failure — so it resolves as success.
 */
export const useDeleteTransaction = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (id: string) => {
      try {
        await transactionsApi.remove(id)
      } catch (error) {
        if (!isAlreadyGone(error)) throw error
      }
    },
    onSuccess: () => invalidateLedger(queryClient),
  })
}

/**
 * The undo: re-create the deleted line under its original id. One idempotent
 * create covers it — a delete-then-create would only add a second request that
 * could fail halfway, and the create already returns the existing row when the
 * id is back.
 */
export const useRestoreTransaction = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (row: Transaction) =>
      transactionsApi.create(toRestoreRequest(row)),
    onSuccess: () => invalidateLedger(queryClient),
  })
}
