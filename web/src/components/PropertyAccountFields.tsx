// The five free-text account fields shared by the create modal, the details
// dialog, and the nested unit-account rows.
import type { AccountDraft } from '../properties/propertyForm'

import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'

const fieldLabel =
  'mb-1.5 block font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft'
const fieldInput =
  'h-9 w-full rounded-[2px] border border-rule bg-paper px-3 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-paper sm:text-sm'

type PropertyAccountFieldsProps = {
  idPrefix: string
  draft: AccountDraft
  onChange: (draft: AccountDraft) => void
  onRemove?: () => void
  removeLabel?: string
  groupLabel?: string
}

export default function PropertyAccountFields({
  idPrefix,
  draft,
  onChange,
  onRemove,
  removeLabel = 'Remove account',
  groupLabel,
}: PropertyAccountFieldsProps) {
  const update = (field: keyof AccountDraft, value: string) =>
    onChange({ ...draft, [field]: value })

  return (
    <div
      role={groupLabel ? 'group' : undefined}
      aria-label={groupLabel}
      className="space-y-2.5 rounded-[2px] border border-rule p-3"
    >
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-label`} className={fieldLabel}>
            Label
          </Label>
          <Input
            id={`${idPrefix}-label`}
            value={draft.label}
            onChange={(event) => update('label', event.target.value)}
            placeholder="e.g. Electricity"
            className={fieldInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-provider`} className={fieldLabel}>
            Provider
          </Label>
          <Input
            id={`${idPrefix}-provider`}
            value={draft.provider}
            onChange={(event) => update('provider', event.target.value)}
            placeholder="e.g. Meralco"
            className={fieldInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-account-number`} className={fieldLabel}>
            Account number
          </Label>
          <Input
            id={`${idPrefix}-account-number`}
            value={draft.accountNumber}
            onChange={(event) => update('accountNumber', event.target.value)}
            placeholder="Account or contract number"
            className={fieldInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-meter-number`} className={fieldLabel}>
            Meter number
          </Label>
          <Input
            id={`${idPrefix}-meter-number`}
            value={draft.meterNumber}
            onChange={(event) => update('meterNumber', event.target.value)}
            placeholder="Meter number"
            className={fieldInput}
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-notes`} className={fieldLabel}>
          Notes
        </Label>
        <Input
          id={`${idPrefix}-notes`}
          value={draft.notes}
          onChange={(event) => update('notes', event.target.value)}
          placeholder="Optional note"
          className={fieldInput}
        />
      </div>
      {onRemove && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRemove}
            aria-label={removeLabel}
            className="h-8 rounded-[2px] px-2 text-stamp hover:text-stamp"
          >
            Remove
          </Button>
        </div>
      )}
    </div>
  )
}
