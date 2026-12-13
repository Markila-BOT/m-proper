// web/src/components/SettingsView.tsx
// The Settings surface: the account's Payment labels as one ruled manager.
// The world is the ledger's — an opaque paper panel, hairline rules, ink
// body text and the caption voice for the mapped category — never a glass
// surface: only the shell's chrome is glass (ADR-0004).
//
// A label names a recurring charge and optionally maps it to an expense
// category, so the reminder form can offer it and the mark-paid prompt can
// prefill the category from it. The manager lists every label with its
// mapping, edits one in place, and refuses nothing itself: the API owns the
// rules, including the 409 that keeps a label a reminder still holds, and
// its message is printed as the alert so the holders are named.
import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { FiEdit2, FiTrash2 } from 'react-icons/fi'

import {
  useCreatePaymentLabel,
  useDeletePaymentLabel,
  usePaymentLabels,
  useUpdatePaymentLabel,
} from '#/hooks/usePaymentReminders'
import type { PaymentLabel } from '#/lib/domain'
import { EXPENSE_CATEGORIES } from '#/transactions/categories'

import { UnreachableState } from './UnreachableState'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { SearchableSelect } from './ui/searchable-select'

const fieldLabel =
  'mb-1.5 block font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft'
const fieldInput =
  'h-9 w-full rounded-[2px] border border-rule bg-paper px-3 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-paper sm:text-sm'
const rowControl =
  'flex h-8 w-8 items-center justify-center rounded-[2px] text-ink-faint transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-print disabled:opacity-40'

// A label with no mapped category prints as "Not mapped"; the picker's
// "Unmapped" choice is the same absence on the wire (null).
const UNMAPPED = ''
const CATEGORY_OPTIONS = [
  { value: UNMAPPED, label: 'Unmapped' },
  ...Object.keys(EXPENSE_CATEGORIES).map((name) => ({
    value: name,
    label: name,
  })),
]

const FALLBACK_SAVE_ERROR = 'The payment label could not be saved.'
const FALLBACK_DELETE_ERROR = 'The payment label could not be deleted.'

type EditingLabel = {
  id: string
  category: string
}

export default function SettingsView() {
  const { data, isLoading, error, refetch } = usePaymentLabels()
  const labels = data ?? []

  const createLabel = useCreatePaymentLabel()
  const updateLabel = useUpdatePaymentLabel()
  const deleteLabel = useDeletePaymentLabel()

  const [name, setName] = useState('')
  const [category, setCategory] = useState(UNMAPPED)
  const [editing, setEditing] = useState<EditingLabel | null>(null)
  // The API's own refusal (a 409 holds the reminders that keep the label
  // alive), or the local "name it first" — the one voice this panel raises.
  const [failure, setFailure] = useState<string | null>(null)

  const nameRef = useRef<HTMLInputElement>(null)
  const isSaving = createLabel.isPending || updateLabel.isPending

  const resetForm = () => {
    setName('')
    setCategory(UNMAPPED)
    setEditing(null)
  }

  const startEditing = (label: PaymentLabel) => {
    setFailure(null)
    setEditing({ id: label.id, category: label.category ?? UNMAPPED })
    setName(label.name)
    setCategory(label.category ?? UNMAPPED)
    nameRef.current?.focus()
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFailure(null)

    const trimmed = name.trim()
    if (trimmed === '') {
      setFailure('Give the label a name first.')
      nameRef.current?.focus()
      return
    }

    const mappedCategory = category === UNMAPPED ? null : category

    try {
      if (editing) {
        await updateLabel.mutateAsync({
          id: editing.id,
          changes: { name: trimmed, category: mappedCategory },
        })
      } else {
        await createLabel.mutateAsync({
          name: trimmed,
          category: mappedCategory,
        })
      }
      resetForm()
      nameRef.current?.focus()
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : FALLBACK_SAVE_ERROR)
    }
  }

  const handleDelete = async (label: PaymentLabel) => {
    setFailure(null)

    try {
      await deleteLabel.mutateAsync(label.id)
      // A label deleted while it was open in the form leaves nothing to edit.
      if (editing?.id === label.id) resetForm()
    } catch (caught) {
      // The refused delete changed nothing, so the row stays listed while
      // the API's message names why.
      setFailure(
        caught instanceof Error ? caught.message : FALLBACK_DELETE_ERROR,
      )
    }
  }

  const unreachable = error !== null && labels.length === 0

  return (
    <div className="space-y-5 px-6 py-6 lg:px-9">
      <header>
        <h1 className="text-[17px] font-bold text-ink focus-visible:outline-2 focus-visible:outline-print">
          Settings
        </h1>
      </header>

      <section
        aria-labelledby="payment-labels-heading"
        className="border-y border-rule bg-paper py-5"
      >
        <h2
          id="payment-labels-heading"
          className="font-sans text-caption font-semibold uppercase tracking-[0.18em] text-ink-soft"
        >
          Payment labels
        </h2>
        <p className="mt-2 max-w-[60ch] text-pretty text-sm leading-relaxed text-ink-soft">
          A payment label names a recurring charge and may map it to an expense
          category, so the reminder form can offer it and a paid occurrence can
          record the matching ledger expense.
        </p>

        {failure !== null && (
          // The API's message verbatim — it names the reminders that hold a
          // label — so the alert never uppercases or truncates the names and
          // dates it carries.
          <p
            role="alert"
            className="mt-3 rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2.5 font-sans text-sm font-semibold text-stamp"
          >
            {failure}
          </p>
        )}

        <form
          onSubmit={handleSubmit}
          className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)_auto] sm:items-end"
        >
          <div>
            <Label htmlFor="payment-label-name" className={fieldLabel}>
              Payment label name
            </Label>
            <Input
              ref={nameRef}
              id="payment-label-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={fieldInput}
              autoComplete="off"
            />
          </div>
          <SearchableSelect
            id="payment-label-category"
            label="Expense category"
            value={category}
            onChange={setCategory}
            options={CATEGORY_OPTIONS}
            placeholder="Unmapped"
            emptyMessage="No categories match."
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              className="h-9 flex-1 rounded-[2px] sm:flex-none"
              disabled={isSaving}
            >
              {editing ? 'Save label' : 'Add label'}
            </Button>
            {editing && (
              <Button
                type="button"
                variant="outline"
                className="h-9 rounded-[2px]"
                onClick={() => {
                  setFailure(null)
                  resetForm()
                }}
              >
                Cancel
              </Button>
            )}
          </div>
        </form>

        <div className="mt-5">
          {isLoading ? (
            <p className="font-mono text-ledger text-ink-soft">
              Loading payment labels…
            </p>
          ) : unreachable ? (
            <UnreachableState surface="labels" onRetry={() => void refetch()} />
          ) : labels.length === 0 ? (
            <p className="font-mono text-ledger text-ink">
              No payment labels yet.
            </p>
          ) : (
            <ul
              aria-label="Payment labels"
              className="divide-y divide-rule border-y border-rule"
            >
              {labels.map((label) => (
                <li
                  key={label.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5"
                >
                  <span className="min-w-0 truncate text-sm font-semibold text-ink">
                    {label.name}
                  </span>
                  <span className="font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft">
                    {label.category ?? 'Not mapped'}
                  </span>
                  <span className="ml-auto flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startEditing(label)}
                      aria-label={`Edit ${label.name}`}
                      title={`Edit ${label.name}`}
                      className={rowControl}
                    >
                      <FiEdit2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(label)}
                      disabled={deleteLabel.isPending}
                      aria-label={`Delete ${label.name}`}
                      title={`Delete ${label.name}`}
                      className={`${rowControl} hover:text-stamp`}
                    >
                      <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
