import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import {
  useDeleteTransaction,
  useRestoreTransaction,
  useTransactions,
  useTransactionFilters,
} from '../hooks'
import {
  useSelectedProperty,
  usePropertiesWithStates,
} from '../hooks/useProperties'
import { filterTransactions } from '../transactions'
import {
  deleteFailureNotice,
  restoreFailureNotice,
} from '../transactions/failures'
import type { Transaction } from '../types/transactions'
import FilterControls from '../components/FilterControls'
import { LegacyLedgerNotice } from '../components/LegacyLedgerNotice'
import TransactionList from '../components/TransactionList'
import type { DeleteFailure } from '../components/TransactionList'
import { TotalsLine, propertyScopeLabel } from '../components/Summary'

export const Route = createFileRoute('/_authenticated/transactions')({
  component: TransactionsView,
})

// The undo window: five seconds to change your mind about a deleted line.
const UNDO_WINDOW_MS = 5000

function TransactionsView() {
  // The ledger, from the server: its rows, and the fetch's own condition.
  const { transactions, isLoading, error, refetch } = useTransactions()
  const { mutateAsync: deleteTransaction } = useDeleteTransaction()
  const { mutateAsync: restoreTransaction } = useRestoreTransaction()

  const { selectedProperty, setSelectedProperty } = useSelectedProperty()
  const { properties } = usePropertiesWithStates()

  // The ledger owns its filters (ADR-0003): search, category, type, and
  // date range live here in the view, not in the shell.
  const {
    searchTerm,
    setSearchTerm,
    selectedCategory,
    setSelectedCategory,
    selectedType,
    setSelectedType,
    dateRange,
    setDateRange,
    filteredTransactions,
  } = useTransactionFilters(transactions, selectedProperty)

  // The "/" accelerator: one keystroke reaches the ledger's search field
  // from anywhere on the page — unless the hand is already writing in a
  // field, where "/" is the visitor's own character to keep.
  const searchInputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/') return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return
      }
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // The delete's honest recovery: the removed line can come back within
  // the undo window, restored with its original id — the very line that
  // left, not a re-recorded twin. Focus lands on the page title (the
  // deleted row cannot hold it), and the snackbar announces itself.
  //
  // The snapshot is memory only. A reload or navigation unmounts this
  // component and the deletion is final; by then the row is already
  // committed server-side.
  const [deletedEntry, setDeletedEntry] = useState<Transaction | null>(null)
  // Each delete opens a fresh five-second window; a failed restore restarts
  // it, so the snapshot and its error do not expire in the same breath.
  const [undoWindowKey, setUndoWindowKey] = useState(0)
  const [restoreFailure, setRestoreFailure] = useState<string | null>(null)
  const [deleteFailure, setDeleteFailure] = useState<DeleteFailure | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  const handleDeleteTransaction = useCallback(
    async (id: string) => {
      const entry = transactions.find((t) => t.id === id) ?? null
      if (entry === null) return
      // A new attempt clears the page's last verdicts.
      setDeleteFailure(null)
      setRestoreFailure(null)
      try {
        // The delete commits at once; only a committed delete opens the
        // in-memory five-second window.
        await deleteTransaction(id)
      } catch (failure) {
        // The row never left the book: it stays, and the failure prints
        // inline beneath it.
        setDeleteFailure({
          transactionId: id,
          message: deleteFailureNotice(failure),
        })
        return
      }
      setDeletedEntry(entry)
      setUndoWindowKey((key) => key + 1)
      titleRef.current?.focus()
    },
    [transactions, deleteTransaction],
  )

  const handleUndoDelete = useCallback(async () => {
    if (deletedEntry === null) return
    setRestoreFailure(null)
    try {
      await restoreTransaction(deletedEntry)
      setDeletedEntry(null)
      titleRef.current?.focus()
    } catch (failure) {
      // The snapshot stays available for a retry; a property deleted
      // meanwhile is named as the case no retry can mend.
      setRestoreFailure(restoreFailureNotice(failure))
      setUndoWindowKey((key) => key + 1)
    }
  }, [deletedEntry, restoreTransaction])

  useEffect(() => {
    if (deletedEntry === null) return
    const timer = window.setTimeout(() => {
      // The window ends here, in memory: nothing about the snapshot is
      // persisted, so a reload cannot offer an undo of a committed delete.
      setDeletedEntry(null)
      setRestoreFailure(null)
    }, UNDO_WINDOW_MS)
    return () => window.clearTimeout(timer)
  }, [deletedEntry, undoWindowKey])

  // The strip follows the display: its label names the property scope the
  // ledger beneath it shows, and its figures total that displayed slice.
  const scopeLabel =
    selectedProperty === 'all'
      ? 'All properties'
      : propertyScopeLabel(selectedProperty, properties)

  // The count caption's two truths: the scoped total (every entry of the
  // selected property's scope, filters notwithstanding) and the displayed
  // count. A filter that hides lines is named — "N of M entries" — while
  // at rest the display IS the scope and the plain count keeps its words.
  const scopedTransactions = useMemo(
    () => filterTransactions(transactions, { selectedProperty }),
    [transactions, selectedProperty],
  )
  const countCaption =
    isLoading && transactions.length === 0
      ? 'Loading the ledger'
      : filteredTransactions.length < scopedTransactions.length
        ? `${filteredTransactions.length} of ${scopedTransactions.length} entries`
        : `${scopedTransactions.length} ${
            scopedTransactions.length === 1 ? 'entry' : 'entries'
          }`

  return (
    <div className="space-y-5 px-6 py-6 lg:px-9">
      <header className="flex items-baseline justify-between gap-4">
        <h1
          ref={titleRef}
          tabIndex={-1}
          className="text-[17px] font-bold text-ink focus-visible:outline-2 focus-visible:outline-print"
        >
          Transactions
        </h1>
        <p className="font-mono text-caption font-semibold text-ink-soft">
          {error ? null : countCaption}
        </p>
      </header>
      {/* The one-time retirement notice: the old browser ledger, offered for
          export and discard inside the ledger surface itself. Absent or empty
          old keys render nothing. */}
      <LegacyLedgerNotice properties={properties} />
      <TotalsLine
        transactions={filteredTransactions}
        scopeLabel={scopeLabel}
        ledgerError={error}
        isLoading={isLoading}
        onRetry={refetch}
      />
      <FilterControls
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        selectedType={selectedType}
        onTypeChange={setSelectedType}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        properties={properties}
        selectedProperty={selectedProperty}
        showPropertyFilter={selectedProperty === 'all'}
        onPropertyChange={setSelectedProperty}
        searchInputRef={searchInputRef}
      />
      <TransactionList
        transactions={filteredTransactions}
        bookTransactions={transactions}
        properties={properties}
        onDeleteTransaction={handleDeleteTransaction}
        isLoading={isLoading}
        isUnreachable={Boolean(error)}
        onRetry={refetch}
        deleteFailure={deleteFailure}
      />
      {deletedEntry !== null && (
        <div
          role={restoreFailure === null ? 'status' : 'alert'}
          className="fixed bottom-4 inset-x-4 z-40 sm:inset-x-auto sm:bottom-6 sm:left-6"
        >
          <div
            className={`flex items-center justify-between gap-4 rounded-[2px] border bg-paper py-2 pl-4 pr-2 shadow-lg sm:max-w-md ${
              restoreFailure === null ? 'border-rule' : 'border-stamp'
            }`}
          >
            <p
              className={`text-balance font-sans text-caption font-semibold uppercase tracking-[0.14em] ${
                restoreFailure === null ? 'text-ink-soft' : 'text-stamp'
              }`}
            >
              {restoreFailure ?? 'Entry deleted'}
            </p>
            <button
              type="button"
              onClick={handleUndoDelete}
              className="flex h-11 shrink-0 items-center rounded-[2px] px-3 font-sans text-sm font-semibold text-ink transition-colors hover:text-print focus-visible:outline-2 focus-visible:outline-print sm:h-9"
            >
              {restoreFailure === null ? 'Undo' : 'Try again'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
