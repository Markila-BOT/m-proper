// web/src/transactions/ledgerStatus.ts
// Which surface the ledger sheet prints: a load still in flight, a failed
// fetch, a book whose rows the filters hid, a book with nothing in it, or the
// rows themselves. The order is the honesty: a failure never falls through to
// the blank page (the empty state claims the owner has no entries, and the
// server saying nothing is not that claim), and a filter that hides every row
// is a different truth from an empty book — "No matches" names the way back.
export type LedgerSurface =
  'loading' | 'unreachable' | 'no-matches' | 'empty' | 'ready'

export type LedgerSurfaceInput = {
  // The fetch is in flight and no rows have arrived yet.
  isLoading: boolean
  // The fetch rejected.
  hasError: boolean
  // Rows the view displays — the property scope plus the active filters.
  displayedCount: number
  // Every row the owner holds.
  bookCount: number
}

export function ledgerSurface({
  isLoading,
  hasError,
  displayedCount,
  bookCount,
}: LedgerSurfaceInput): LedgerSurface {
  if (hasError) return 'unreachable'
  if (isLoading && bookCount === 0) return 'loading'
  if (displayedCount === 0) {
    return bookCount > 0 ? 'no-matches' : 'empty'
  }
  return 'ready'
}
