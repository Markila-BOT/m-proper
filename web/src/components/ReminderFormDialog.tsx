// web/src/components/ReminderFormDialog.tsx
// The reminder form: one dialog for the create and the edit, because the rule
// is the same shape either way. Property and Payment label are searchable
// pickers (a portfolio may hold many of each), Frequency is the four-word
// schedule, and every date and amount is a labelled field.
//
// The last-payment seed sits under the pickers the moment both a property and
// a mapped label are chosen: the latest matching ledger expense, offered as a
// convenience for the next amount and start date. It is a local reading, not a
// server lookup (design decision 6).
//
// An edit never changes the reminder's property or label — the API owns the
// rule, not the identity — and it sends the browser's local day so the API's
// regeneration keeps every paid and skipped occurrence.
import { useState } from 'react'
import type { FormEvent } from 'react'

import { useTransactions } from '#/hooks'
import { usePropertiesWithStates } from '#/hooks/useProperties'
import {
  useCreatePaymentReminder,
  usePaymentLabels,
  useUpdatePaymentReminder,
} from '#/hooks/usePaymentReminders'
import { REMINDER_FREQUENCY } from '#/lib/domain'
import type { PaymentReminder, ReminderFrequency } from '#/lib/domain'
import {
  calendarDateIssue,
  formatDate,
  formatMoney,
  localDateString,
} from '#/lib/format'
import { FREQUENCY_LABELS, lastPaymentSeed } from '#/reminders/occurrences'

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

const FREQUENCIES = Object.values(REMINDER_FREQUENCY)

// Radix forbids the empty string as an item value; "nothing chosen yet" maps
// onto this sentinel and back.
const UNCHOSEN = '__none__'

const FALLBACK_SAVE_ERROR = 'The reminder could not be saved.'

type ReminderFormDialogProps = {
  // The reminder being edited, or null for a new one.
  reminder: PaymentReminder | null
  onClose: () => void
}

export default function ReminderFormDialog({
  reminder,
  onClose,
}: ReminderFormDialogProps) {
  const isEdit = reminder !== null
  const today = localDateString()

  const { properties } = usePropertiesWithStates()
  const { data: labelData } = usePaymentLabels()
  const labels = labelData ?? []
  // The seed is the ledger's own reading; a failed ledger fetch simply offers
  // no seed rather than a wrong one.
  const { transactions } = useTransactions()

  const createReminder = useCreatePaymentReminder()
  const updateReminder = useUpdatePaymentReminder()

  const [propertyId, setPropertyId] = useState(reminder?.propertyId ?? '')
  const [labelId, setLabelId] = useState(reminder?.labelId ?? '')
  const [frequency, setFrequency] = useState<ReminderFrequency>(
    reminder?.frequency ?? REMINDER_FREQUENCY.MONTHLY,
  )
  const [startDate, setStartDate] = useState(
    reminder?.startDate ?? localDateString(),
  )
  const [dueDay, setDueDay] = useState(String(reminder?.dueDay ?? todayDay()))
  const [endDate, setEndDate] = useState(reminder?.endDate ?? '')
  const [defaultAmount, setDefaultAmount] = useState(
    reminder === null ? '' : String(reminder.defaultAmount),
  )
  const [notes, setNotes] = useState(reminder?.notes ?? '')
  const [failure, setFailure] = useState<string | null>(null)

  const chosenLabel = labels.find((label) => label.id === labelId) ?? null
  const seed = lastPaymentSeed(transactions, {
    propertyId,
    category: chosenLabel?.category ?? null,
    labelName: chosenLabel?.name ?? '',
  })

  const isSaving = createReminder.isPending || updateReminder.isPending

  const useSeed = () => {
    if (seed === null) return
    setDefaultAmount(String(seed.amount))
    setStartDate(seed.date)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(null)

    const amount = Number.parseFloat(defaultAmount)
    const day = Number.parseInt(dueDay, 10)
    const startIssue = calendarDateIssue(startDate, { required: true })
    const endIssue = calendarDateIssue(endDate, { min: startDate })

    const missing = [
      propertyId === '' && 'a property',
      labelId === '' && 'a payment label',
    ].filter((entry): entry is string => entry !== false)
    if (missing.length > 0) {
      setFailure(`Choose ${missing.join(' and ')} first.`)
      return
    }
    if (startIssue !== null) {
      setFailure(
        `The start date must be a real calendar day in YYYY-MM-DD form (for example ${localDateString()}).`,
      )
      return
    }
    if (endIssue !== null) {
      setFailure(
        `The end date must be a real calendar day on or after the start date ${startDate}, or empty.`,
      )
      return
    }
    if (!Number.isInteger(day) || day < 1 || day > 31) {
      setFailure('The due day must be a whole number from 1 to 31.')
      return
    }
    if (!Number.isFinite(amount) || amount < 0) {
      setFailure(
        'The default amount must be a number of zero or more — it is what each occurrence expects.',
      )
      return
    }

    try {
      if (reminder === null) {
        await createReminder.mutateAsync({
          propertyId,
          labelId,
          frequency,
          startDate,
          endDate: endDate === '' ? null : endDate,
          dueDay: day,
          defaultAmount: amount,
          notes: notes.trim() === '' ? null : notes.trim(),
          today,
        })
      } else {
        // The browser's local day bounds the regeneration: every paid and
        // skipped occurrence survives the rule change (design decision 2).
        await updateReminder.mutateAsync({
          id: reminder.id,
          changes: {
            frequency,
            startDate,
            endDate: endDate === '' ? null : endDate,
            dueDay: day,
            defaultAmount: amount,
            notes: notes.trim() === '' ? null : notes.trim(),
            today,
          },
        })
      }
      onClose()
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : FALLBACK_SAVE_ERROR)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[calc(100vh-2.5rem)] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? 'Edit payment reminder' : 'New payment reminder'}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'A rule change keeps every paid and skipped occurrence, replaces the unpaid ones due from today, and regenerates the schedule.'
              : 'Name the property, the payment label, and how often the payment is due. Every occurrence starts at the default amount.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {/* The pickers are Radix Selects, the shell's own idiom: a
                portfolio's properties and labels can run long, and the dialog
                keeps one keyboard model for all three pickers. */}
            <div>
              <Label htmlFor="reminder-property" className={fieldLabel}>
                Property
              </Label>
              <Select
                value={propertyId === '' ? UNCHOSEN : propertyId}
                onValueChange={(value) =>
                  setPropertyId(value === UNCHOSEN ? '' : value)
                }
                disabled={isEdit}
              >
                <SelectTrigger id="reminder-property" aria-label="Property">
                  <SelectValue placeholder="Select property" />
                </SelectTrigger>
                <SelectContent>
                  {properties.length === 0 && (
                    <SelectItem value={UNCHOSEN} disabled>
                      No properties yet
                    </SelectItem>
                  )}
                  {properties.map((property) => (
                    <SelectItem key={property.id} value={property.id}>
                      {property.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="reminder-label" className={fieldLabel}>
                Payment label
              </Label>
              <Select
                value={labelId === '' ? UNCHOSEN : labelId}
                onValueChange={(value) =>
                  setLabelId(value === UNCHOSEN ? '' : value)
                }
                disabled={isEdit}
              >
                <SelectTrigger id="reminder-label" aria-label="Payment label">
                  <SelectValue placeholder="Select payment label" />
                </SelectTrigger>
                <SelectContent>
                  {labels.length === 0 && (
                    <SelectItem value={UNCHOSEN} disabled>
                      No payment labels yet
                    </SelectItem>
                  )}
                  {labels.map((label) => (
                    <SelectItem key={label.id} value={label.id}>
                      {label.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {seed !== null && (
            <div
              data-last-payment-seed="true"
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border border-rule bg-print-wash px-3 py-2.5"
            >
              <p className="min-w-0 text-pretty font-mono text-ledger tabular-nums text-ink">
                Last matching payment · {formatDate(seed.date)} ·{' '}
                {formatMoney(seed.amount)} · {seed.description}
              </p>
              <button
                type="button"
                onClick={useSeed}
                className="ml-auto rounded-[2px] border border-rule px-2 py-0.5 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-print"
              >
                Use last payment
              </button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="reminder-frequency" className={fieldLabel}>
                Frequency
              </Label>
              <Select
                value={frequency}
                onValueChange={(value) =>
                  setFrequency(value as ReminderFrequency)
                }
              >
                <SelectTrigger id="reminder-frequency" aria-label="Frequency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FREQUENCIES.map((value) => (
                    <SelectItem key={value} value={value}>
                      {FREQUENCY_LABELS[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="reminder-due-day" className={fieldLabel}>
                Due day
              </Label>
              <Input
                id="reminder-due-day"
                type="number"
                min={1}
                max={31}
                step={1}
                value={dueDay}
                onChange={(event) => setDueDay(event.target.value)}
                className={`${fieldInput} font-mono tabular-nums`}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <DatePicker
              id="reminder-start-date"
              label="Start date"
              value={startDate}
              onChange={setStartDate}
              required
            />
            <DatePicker
              id="reminder-end-date"
              label="End date"
              value={endDate}
              onChange={setEndDate}
              min={startDate}
            />
          </div>

          <div>
            <Label htmlFor="reminder-default-amount" className={fieldLabel}>
              Default amount
            </Label>
            <Input
              id="reminder-default-amount"
              type="number"
              min={0}
              step="0.01"
              value={defaultAmount}
              onChange={(event) => setDefaultAmount(event.target.value)}
              className={`${fieldInput} font-mono tabular-nums`}
              placeholder="0.00"
            />
          </div>

          <div>
            <Label htmlFor="reminder-notes" className={fieldLabel}>
              Notes
            </Label>
            <Input
              id="reminder-notes"
              type="text"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className={fieldInput}
              placeholder="Anything worth remembering about this payment"
            />
          </div>

          {failure !== null && (
            <p
              role="alert"
              className="rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2.5 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-stamp"
            >
              {failure}
            </p>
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
            <Button
              type="submit"
              className="h-9 flex-1 rounded-[2px]"
              disabled={isSaving}
            >
              Save reminder
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// The due day a new reminder opens on: the browser's own day of the month, so
// the schedule starts where the landlord is standing.
function todayDay(): number {
  return Number(localDateString().slice(8, 10))
}
