// web/src/components/ReminderHistory.tsx
// One reminder's payment history: the materialized occurrences as a ruled
// table on opaque paper, oldest first, every date the API's own calendar
// string. The status column prints one word — Paid, Skipped, Pending, or
// Overdue when a pending row's due date has passed the browser's local day.
//
// The ledger column tells the cross-store truth (design decision 7): a paid
// occurrence whose linked transaction is no longer among the ledger entries
// reads "Linked entry not in the ledger", and its paid status stays put.
import { useState } from 'react'

import {
  usePaymentReminder,
  useUpdatePaymentOccurrence,
} from '#/hooks/usePaymentReminders'
import type { PaymentOccurrence, PaymentReminder } from '#/lib/domain'
import { OCCURRENCE_STATUS } from '#/lib/domain'
import { formatDate, formatMoney } from '#/lib/format'
import {
  IN_LEDGER,
  ledgerReading,
  NOT_IN_LEDGER,
  occurrenceReading,
  visibleHistory,
} from '#/reminders/occurrences'

const rowControl =
  'rounded-[2px] border border-rule px-2 py-0.5 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-print disabled:opacity-40'

type ReminderHistoryProps = {
  reminder: PaymentReminder
  // The ledger's own ids, as loaded: the link check is against this set.
  ledgerIds: ReadonlySet<string>
  // The browser's local calendar day — the one Overdue is derived from.
  today: string
  onMarkPaid: (occurrence: PaymentOccurrence) => void
}

export default function ReminderHistory({
  reminder,
  ledgerIds,
  today,
  onMarkPaid,
}: ReminderHistoryProps) {
  const { data, isLoading, error, refetch } = usePaymentReminder(reminder.id)
  const updateOccurrence = useUpdatePaymentOccurrence()
  const [skipFailure, setSkipFailure] = useState<string | null>(null)

  if (isLoading) {
    return (
      <p className="mt-3 font-mono text-ledger text-ink-soft">
        Loading payment history…
      </p>
    )
  }

  if (error !== null) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p
          role="alert"
          className="font-sans text-caption font-semibold uppercase tracking-[0.14em] text-stamp"
        >
          The payment history could not be read. Start the API, then try again.
        </p>
        <button
          type="button"
          onClick={() => void refetch()}
          className={rowControl}
        >
          Try again
        </button>
      </div>
    )
  }

  const allOccurrences = data?.occurrences ?? []
  // The ten-year horizon is storage, not a reading: print the history and the
  // next twelve months, and say how many far-future rows are held back.
  const occurrences = visibleHistory(allOccurrences, today)
  const hiddenOccurrences = allOccurrences.length - occurrences.length

  const skip = async (occurrence: PaymentOccurrence) => {
    setSkipFailure(null)
    try {
      await updateOccurrence.mutateAsync({
        id: occurrence.id,
        changes: { status: OCCURRENCE_STATUS.SKIPPED },
      })
    } catch (caught) {
      setSkipFailure(
        caught instanceof Error
          ? caught.message
          : 'The occurrence could not be skipped.',
      )
    }
  }

  return (
    <div className="mt-3">
      {skipFailure !== null && (
        <p
          role="alert"
          className="mb-2 rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-stamp"
        >
          {skipFailure}
        </p>
      )}
      <div className="hidden overflow-x-auto sm:block">
        <table
          aria-label="Payment history"
          className="w-full min-w-[46rem] border-separate border-spacing-0"
        >
          <thead>
            <tr>
              <th
                scope="col"
                className="border-b border-print px-3 pb-2 text-left font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft"
              >
                Due date
              </th>
              <th
                scope="col"
                className="border-b border-print px-3 pb-2 text-right font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft"
              >
                Expected
              </th>
              <th
                scope="col"
                className="border-b border-print px-3 pb-2 text-right font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft"
              >
                Paid
              </th>
              <th
                scope="col"
                className="border-b border-print px-3 pb-2 text-left font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft"
              >
                Status
              </th>
              <th
                scope="col"
                className="border-b border-print px-3 pb-2 text-left font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft"
              >
                Ledger
              </th>
              <th
                scope="col"
                className="border-b border-print px-3 pb-2 text-right font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft"
              >
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {occurrences.map((occurrence) => {
              const reading = occurrenceReading(occurrence, today)
              const ledger = ledgerReading(occurrence, ledgerIds)
              const isPending = occurrence.status === OCCURRENCE_STATUS.PENDING
              return (
                <tr key={occurrence.id}>
                  <td className="border-b border-rule px-3 py-2 font-mono text-ledger tabular-nums text-ink-soft">
                    <time
                      dateTime={occurrence.dueDate}
                      title={formatDate(occurrence.dueDate)}
                    >
                      {occurrence.dueDate}
                    </time>
                  </td>
                  <td className="border-b border-rule px-3 py-2 text-right font-mono text-ledger tabular-nums text-ink-soft">
                    {formatMoney(occurrence.expectedAmount)}
                  </td>
                  <td className="border-b border-rule px-3 py-2 text-right font-mono text-ledger font-semibold tabular-nums text-ink">
                    {occurrence.paidAmount === null
                      ? '—'
                      : formatMoney(occurrence.paidAmount)}
                  </td>
                  <td
                    className={`border-b border-rule px-3 py-2 font-sans text-caption font-semibold tracking-[0.04em] ${
                      reading === 'Overdue' ? 'text-stamp' : 'text-ink'
                    }`}
                  >
                    {reading}
                  </td>
                  <td
                    className={`border-b border-rule px-3 py-2 font-sans text-caption ${
                      ledger === NOT_IN_LEDGER ? 'text-stamp' : 'text-ink-soft'
                    }`}
                    title={
                      ledger === IN_LEDGER
                        ? 'The linked ledger entry is in the ledger.'
                        : undefined
                    }
                  >
                    {ledger ?? '—'}
                  </td>
                  <td className="border-b border-rule px-3 py-2 text-right whitespace-nowrap">
                    {isPending && (
                      <span className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onMarkPaid(occurrence)}
                          className="rounded-[2px] bg-ink px-2 py-0.5 font-sans text-caption font-semibold text-paper transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-print"
                        >
                          Mark paid
                        </button>
                        <button
                          type="button"
                          onClick={() => void skip(occurrence)}
                          disabled={updateOccurrence.isPending}
                          className={rowControl}
                        >
                          Skip
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Below sm the six-column sheet becomes one block per occurrence, so
          the status and the actions stay visible without a sideways scroll. */}
      <ul
        aria-label="Payment history"
        className="divide-y divide-rule sm:hidden"
      >
        {occurrences.map((occurrence) => {
          const reading = occurrenceReading(occurrence, today)
          const ledger = ledgerReading(occurrence, ledgerIds)
          const isPending = occurrence.status === OCCURRENCE_STATUS.PENDING
          return (
            <li key={occurrence.id} className="px-1 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <time
                  dateTime={occurrence.dueDate}
                  title={formatDate(occurrence.dueDate)}
                  className="font-mono text-ledger tabular-nums text-ink-soft"
                >
                  {occurrence.dueDate}
                </time>
                <span
                  className={`font-sans text-caption font-semibold tracking-[0.04em] ${
                    reading === 'Overdue' ? 'text-stamp' : 'text-ink'
                  }`}
                >
                  {reading}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-ledger tabular-nums text-ink-soft">
                <span>Expected {formatMoney(occurrence.expectedAmount)}</span>
                <span className="text-ink">
                  Paid{' '}
                  {occurrence.paidAmount === null
                    ? '—'
                    : formatMoney(occurrence.paidAmount)}
                </span>
              </div>
              {ledger !== null && (
                <p
                  className={`mt-0.5 font-sans text-caption ${
                    ledger === NOT_IN_LEDGER ? 'text-stamp' : 'text-ink-soft'
                  }`}
                >
                  {ledger}
                </p>
              )}
              {isPending && (
                <div className="mt-1.5 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onMarkPaid(occurrence)}
                    className="rounded-[2px] bg-ink px-2 py-0.5 font-sans text-caption font-semibold text-paper transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-print"
                  >
                    Mark paid
                  </button>
                  <button
                    type="button"
                    onClick={() => void skip(occurrence)}
                    disabled={updateOccurrence.isPending}
                    className={rowControl}
                  >
                    Skip
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {hiddenOccurrences > 0 && (
        <p className="mt-2 font-mono text-ledger text-ink-soft">
          Showing the next twelve months; {hiddenOccurrences} later{' '}
          {hiddenOccurrences === 1 ? 'occurrence is' : 'occurrences are'} held
          back.
        </p>
      )}
      {allOccurrences.length === 0 && (
        <p className="mt-2 font-mono text-ledger text-ink-soft">
          This reminder has no occurrences yet.
        </p>
      )}
    </div>
  )
}
