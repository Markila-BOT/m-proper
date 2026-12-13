// web/src/components/MarkPaidDialog.tsx
// The mark-paid handshake (design decision 5). Three writes, in order, and
// each failure has a name of its own:
//
//   1. PATCH the occurrence paid — the API's confirmation is the payment;
//   2. POST the ledger expense — only when the operator asks for it;
//   3. PATCH the occurrence's ledger link.
//
// A failure at 2 or 3 leaves the occurrence paid: the payment already
// happened, and un-paying it would be the silent reconciliation this design
// refuses. The dialog stays open naming exactly what is and is not recorded,
// and its retry resumes from the failed step — it never writes a second
// expense, and it never re-pays.
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'

import { useUpdatePaymentOccurrence } from '#/hooks/usePaymentReminders'
import {
  paymentOccurrencesApi,
  queryKeys,
  transactionsApi,
} from '#/lib/api-client'
import { TRANSACTION_TYPE } from '#/lib/domain'
import type { PaymentOccurrence, PaymentReminder } from '#/lib/domain'
import { formatDate, formatMoney } from '#/lib/format'
import { EXPENSE_CATEGORIES } from '#/transactions/categories'
import { useQueryClient } from '@tanstack/react-query'

import { Button } from './ui/button'
import { DatePicker } from './ui/date-picker'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Input } from './ui/input'
import { Label } from './ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'

const fieldLabel =
  'mb-1.5 block font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft'
const fieldInput =
  'h-9 w-full rounded-[2px] border border-rule bg-paper px-3 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-paper sm:text-sm'

// Radix forbids the empty string as an item value; "no mapped category" is
// this sentinel until the operator chooses one.
const UNCHOSEN = '__none__'

const CATEGORY_OPTIONS = Object.keys(EXPENSE_CATEGORIES).map((name) => ({
  value: name,
  label: name,
}))

// Which write failed, so the copy can say what the record now holds.
type FailureKind = 'payment' | 'ledger' | 'link'

type MarkPaidFailure = { kind: FailureKind; message: string }

type MarkPaidDialogProps = {
  reminder: PaymentReminder
  occurrence: PaymentOccurrence
  // The label's mapped expense category, or '' when the label is unmapped.
  mappedCategory: string
  onClose: () => void
}

export default function MarkPaidDialog({
  reminder,
  occurrence,
  mappedCategory,
  onClose,
}: MarkPaidDialogProps) {
  const queryClient = useQueryClient()
  const updateOccurrence = useUpdatePaymentOccurrence()

  const [amount, setAmount] = useState(String(occurrence.expectedAmount))
  const [paidDate, setPaidDate] = useState(occurrence.dueDate)
  const [category, setCategory] = useState(mappedCategory)
  const [description, setDescription] = useState(reminder.labelName)
  const [recordExpense, setRecordExpense] = useState(true)
  const [failure, setFailure] = useState<MarkPaidFailure | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // What the handshake has already recorded, so a retry resumes rather than
  // repeats: a paid occurrence is never re-paid and an expense already in the
  // ledger is never written twice.
  const paidRef = useRef(false)
  const transactionIdRef = useRef<string | null>(null)

  const finish = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.paymentReminders.all,
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.transactions.all }),
    ])
    onClose()
  }

  const run = async () => {
    setFailure(null)

    const paidAmount = Number.parseFloat(amount)
    if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
      setFailure({
        kind: 'payment',
        message:
          'The paid amount must be a number greater than zero. Nothing has been recorded yet.',
      })
      return
    }
    if (recordExpense && category === '') {
      setFailure({
        kind: 'ledger',
        message:
          'Choose an expense category for the ledger entry, or untick “Record linked expense”. Nothing has been recorded yet.',
      })
      return
    }

    setIsSubmitting(true)
    try {
      // 1. The payment, through the API.
      if (!paidRef.current) {
        try {
          await updateOccurrence.mutateAsync({
            id: occurrence.id,
            changes: {
              status: 'paid',
              paidAmount,
              paidDate,
            },
          })
        } catch (caught) {
          setFailure({
            kind: 'payment',
            message:
              'The payment was not recorded, so nothing changed. ' +
              `${messageOf(caught)} Try again.`,
          })
          return
        }
        paidRef.current = true
      }

      if (recordExpense) {
        // 2. The ledger expense, through the ledger's own API.
        if (transactionIdRef.current === null) {
          try {
            const created = await transactionsApi.create({
              propertyId: reminder.propertyId,
              type: TRANSACTION_TYPE.EXPENSE,
              category,
              amount: paidAmount,
              date: paidDate,
              description: description.trim(),
            })
            transactionIdRef.current = created.id
          } catch (caught) {
            setFailure({
              kind: 'ledger',
              message:
                'The payment is recorded, but the ledger expense was not written, ' +
                'so the occurrence stays paid and unlinked. ' +
                `${messageOf(caught)} Try again to write the expense; no second ` +
                'expense will be written once it lands.',
            })
            return
          }
        }

        // 3. The occurrence's ledger link.
        try {
          await paymentOccurrencesApi.update(occurrence.id, {
            linkedTransactionId: transactionIdRef.current,
          })
        } catch (caught) {
          setFailure({
            kind: 'link',
            message:
              'The payment is recorded and the ledger expense was written, but the ' +
              "occurrence's ledger link was not stored. " +
              `${messageOf(caught)} Try again to store the link; the expense ` +
              'already in the ledger will not be written again.',
          })
          return
        }
      }

      await finish()
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmitting) return
    await run()
  }

  // What the record holds right now, printed beside the retry.
  const recordedNote =
    failure === null
      ? null
      : failure.kind === 'payment'
        ? 'Nothing is recorded.'
        : failure.kind === 'ledger'
          ? 'The payment is recorded; the ledger expense is not.'
          : 'The payment and the ledger expense are recorded; the link is not.'

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mark occurrence paid</DialogTitle>
          <DialogDescription>
            {reminder.propertyName} · {reminder.labelName} · due{' '}
            {formatDate(occurrence.dueDate)} · expected{' '}
            {formatMoney(occurrence.expectedAmount)}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="mark-paid-amount" className={fieldLabel}>
              Paid amount
            </Label>
            <Input
              id="mark-paid-amount"
              type="number"
              min={0}
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className={`${fieldInput} font-mono tabular-nums`}
            />
          </div>

          <DatePicker
            id="mark-paid-date"
            label="Paid date"
            value={paidDate}
            onChange={setPaidDate}
            required
          />

          <div>
            <Label htmlFor="mark-paid-description" className={fieldLabel}>
              Description
            </Label>
            <Input
              id="mark-paid-description"
              type="text"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              className={fieldInput}
            />
          </div>

          <div>
            <Label htmlFor="mark-paid-category" className={fieldLabel}>
              Expense category
            </Label>
            <Select
              value={category === '' ? UNCHOSEN : category}
              onValueChange={(value) =>
                setCategory(value === UNCHOSEN ? '' : value)
              }
              disabled={!recordExpense}
            >
              <SelectTrigger
                id="mark-paid-category"
                aria-label="Expense category"
              >
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                {CATEGORY_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {mappedCategory === '' && (
            <p className="font-sans text-caption text-ink-soft">
              This payment label maps to no expense category, so choose one for
              the ledger entry.
            </p>
          )}

          <label className="flex items-center gap-2 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={recordExpense}
              onChange={(event) => setRecordExpense(event.target.checked)}
              className="h-4 w-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-paper"
            />
            Record linked expense
          </label>

          {failure !== null && (
            <div
              role="alert"
              className="rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2.5"
            >
              <p className="font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-stamp">
                {failure.kind === 'payment'
                  ? 'Payment not recorded'
                  : failure.kind === 'ledger'
                    ? 'Ledger expense not written'
                    : 'Ledger link not stored'}
              </p>
              <p className="mt-1.5 text-pretty text-sm leading-relaxed text-ink">
                {failure.message}
              </p>
              {recordedNote !== null && (
                <p className="mt-1.5 font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft">
                  {recordedNote}
                </p>
              )}
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <Button
              type="button"
              variant="outline"
              className="h-9 flex-1 rounded-[2px]"
              onClick={onClose}
            >
              Cancel
            </Button>
            {failure !== null && (
              <Button
                type="button"
                variant="outline"
                className="h-9 flex-1 rounded-[2px]"
                onClick={() => void run()}
                disabled={isSubmitting}
              >
                Try again
              </Button>
            )}
            <Button
              type="submit"
              className="h-9 flex-1 rounded-[2px]"
              disabled={isSubmitting}
            >
              Record payment
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'The request failed.'
}
