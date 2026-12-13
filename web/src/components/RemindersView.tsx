// web/src/components/RemindersView.tsx
// The Reminders surface: the account's payment reminders as ruled rows on
// opaque paper, one reminder's payment history beneath its own row, and the
// three prompts the rules own — the reminder form, the mark-paid handshake,
// and the delete confirmation that names the history it takes.
//
// The surface states what it knows. An unreachable reminders API mounts the
// shared unreachable state instead of the list: an empty list or a zero total
// would be a claim about the record that the failed fetch cannot make. A
// loading fetch and a genuinely empty record are the quiet states below it.
import { useMemo, useState } from 'react'
import { FiChevronDown, FiChevronRight } from 'react-icons/fi'

import { useTransactions } from '#/hooks'
import {
  useDeletePaymentReminder,
  usePaymentLabels,
  usePaymentReminders,
} from '#/hooks/usePaymentReminders'
import type { PaymentOccurrence, PaymentReminder } from '#/lib/domain'
import { formatDate, formatMoney, localDateString } from '#/lib/format'
import { FREQUENCY_LABELS } from '#/reminders/occurrences'

import MarkPaidDialog from './MarkPaidDialog'
import ReminderFormDialog from './ReminderFormDialog'
import ReminderHistory from './ReminderHistory'
import { UnreachableState } from './UnreachableState'
import { Button } from './ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'

const rowAction =
  'rounded-[2px] px-2 py-0.5 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-print'

const FALLBACK_DELETE_ERROR = 'The reminder could not be deleted.'

// Which prompt is open. `reminder` on the form is null for a new reminder.
type FormTarget = { reminder: PaymentReminder | null } | null
type MarkPaidTarget = {
  reminder: PaymentReminder
  occurrence: PaymentOccurrence
} | null

export default function RemindersView() {
  const today = localDateString()

  const { data, isPending, error, refetch } = usePaymentReminders()
  const { data: labelData } = usePaymentLabels()
  // The ledger as loaded: the history's link check and the form's seed both
  // read it. A failed ledger fetch simply leaves both readings empty.
  const { transactions } = useTransactions()

  const deleteReminder = useDeletePaymentReminder()

  const reminders = data ?? []
  const labels = labelData ?? []
  const ledgerIds = useMemo(
    () => new Set(transactions.map((transaction) => transaction.id)),
    [transactions],
  )
  const mappedCategoryOf = (reminder: PaymentReminder): string =>
    labels.find((label) => label.id === reminder.labelId)?.category ?? ''

  const [formTarget, setFormTarget] = useState<FormTarget>(null)
  const [markPaidTarget, setMarkPaidTarget] = useState<MarkPaidTarget>(null)
  const [deleteTarget, setDeleteTarget] = useState<PaymentReminder | null>(null)
  const [deleteFailure, setDeleteFailure] = useState<string | null>(null)
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null)

  // A failed fetch with nothing to show is the unreachable state — never the
  // empty record. The surface's chrome (the title, "Add reminder") stands
  // whatever the list's condition.
  const unreachable = error !== null && reminders.length === 0

  const confirmDelete = async (reminder: PaymentReminder) => {
    setDeleteFailure(null)
    try {
      await deleteReminder.mutateAsync(reminder.id)
      if (openHistoryId === reminder.id) setOpenHistoryId(null)
      setDeleteTarget(null)
    } catch (caught) {
      setDeleteFailure(
        caught instanceof Error ? caught.message : FALLBACK_DELETE_ERROR,
      )
    }
  }

  return (
    <div className="space-y-5 px-6 py-6 lg:px-9">
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-[17px] font-bold text-ink focus-visible:outline-2 focus-visible:outline-print">
          Reminders
        </h1>
        <Button
          type="button"
          className="h-9 rounded-[2px]"
          onClick={() => setFormTarget({ reminder: null })}
        >
          Add reminder
        </Button>
      </header>

      <section
        aria-labelledby="payment-reminders-heading"
        className="border-y border-rule bg-paper py-5"
      >
        <h2
          id="payment-reminders-heading"
          className="px-3 font-sans text-caption font-semibold uppercase tracking-[0.18em] text-ink-soft"
        >
          Payment reminders
        </h2>
        <p className="mt-2 max-w-[68ch] px-3 text-pretty text-sm leading-relaxed text-ink-soft">
          A reminder carries a property’s recurring charge on its own schedule.
          Its payment history is the record of what each period expected and
          what was paid.
        </p>

        <div className="mt-4">
          {unreachable ? (
            <div className="px-3">
              <UnreachableState
                surface="reminders"
                onRetry={() => void refetch()}
              />
            </div>
          ) : isPending ? (
            <p className="px-3 font-mono text-ledger text-ink-soft">
              Loading payment reminders…
            </p>
          ) : reminders.length === 0 ? (
            <div className="px-3">
              <p className="font-mono text-ledger text-ink">
                No payment reminders yet.
              </p>
              <p className="mt-1 text-pretty font-sans text-caption text-ink-soft">
                Add one with “Add reminder” and every period’s occurrence will
                print here.
              </p>
            </div>
          ) : (
            <ul
              aria-label="Payment reminders"
              className="divide-y divide-rule border-y border-rule"
            >
              {reminders.map((reminder) => {
                const isOpen = openHistoryId === reminder.id
                return (
                  <li key={reminder.id} className="px-3 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                      <span className="min-w-0 truncate text-sm font-semibold text-ink">
                        {reminder.propertyName}
                      </span>
                      <span className="min-w-0 truncate text-sm text-ink-soft">
                        {reminder.labelName}
                      </span>
                      <span className="font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft">
                        {FREQUENCY_LABELS[reminder.frequency]}
                      </span>
                      <span className="font-mono text-ledger tabular-nums text-ink">
                        {reminder.nextDueDate === null
                          ? 'Nothing pending'
                          : `Next due ${formatDate(reminder.nextDueDate)}`}
                      </span>
                      <span className="font-mono text-ledger font-semibold tabular-nums text-ink">
                        {formatMoney(reminder.defaultAmount)}
                      </span>
                      <span className="ml-auto flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setOpenHistoryId(isOpen ? null : reminder.id)
                          }
                          aria-expanded={isOpen}
                          className={`${rowAction} inline-flex items-center gap-1`}
                        >
                          {isOpen ? (
                            <FiChevronDown
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <FiChevronRight
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                          )}
                          View history
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormTarget({ reminder })}
                          className={rowAction}
                        >
                          Edit reminder
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteFailure(null)
                            setDeleteTarget(reminder)
                          }}
                          className={`${rowAction} hover:text-stamp`}
                        >
                          Delete reminder
                        </button>
                      </span>
                    </div>
                    {isOpen && (
                      <ReminderHistory
                        reminder={reminder}
                        ledgerIds={ledgerIds}
                        today={today}
                        onMarkPaid={(occurrence) =>
                          setMarkPaidTarget({ reminder, occurrence })
                        }
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>

      {formTarget !== null && (
        <ReminderFormDialog
          // A fresh dialog per target: the form's state is its own snapshot
          // of the reminder it edits.
          key={formTarget.reminder?.id ?? 'new'}
          reminder={formTarget.reminder}
          onClose={() => setFormTarget(null)}
        />
      )}

      {markPaidTarget !== null && (
        <MarkPaidDialog
          key={markPaidTarget.occurrence.id}
          reminder={markPaidTarget.reminder}
          occurrence={markPaidTarget.occurrence}
          mappedCategory={mappedCategoryOf(markPaidTarget.reminder)}
          onClose={() => setMarkPaidTarget(null)}
        />
      )}

      {deleteTarget !== null && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null)
          }}
        >
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Delete this reminder?</DialogTitle>
              <DialogDescription>
                {deleteTarget.propertyName} · {deleteTarget.labelName}
              </DialogDescription>
            </DialogHeader>
            <p className="text-pretty text-sm leading-relaxed text-ink">
              This deletes the reminder and its payment history — every paid,
              skipped and upcoming occurrence. The ledger entries already
              recorded stay where they are. This cannot be undone.
            </p>
            {deleteFailure !== null && (
              <p
                role="alert"
                className="rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2.5 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-stamp"
              >
                {deleteFailure}
              </p>
            )}
            <div className="flex gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                className="h-9 flex-1 rounded-[2px]"
                onClick={() => setDeleteTarget(null)}
              >
                Keep
              </Button>
              <Button
                type="button"
                className="h-9 flex-1 rounded-[2px]"
                disabled={deleteReminder.isPending}
                onClick={() => void confirmDelete(deleteTarget)}
              >
                Delete reminder
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
