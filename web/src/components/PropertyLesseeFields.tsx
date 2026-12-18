// The lessee form fields shared by the add and edit forms in the property
// details dialog. Optional contact/previous-address values remain empty until
// the form helper normalises them to null.
import type { LesseeDraft } from '../properties/propertyForm'

import { Input } from './ui/input'
import { Label } from './ui/label'

const fieldLabel =
  'mb-1.5 block font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft'
const fieldInput =
  'h-9 w-full rounded-[2px] border border-rule bg-paper px-3 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-paper sm:text-sm'
const dateInput = `${fieldInput} font-mono tabular-nums`

type PropertyLesseeFieldsProps = {
  idPrefix: string
  draft: LesseeDraft
  onChange: (draft: LesseeDraft) => void
  groupLabel?: string
}

export default function PropertyLesseeFields({
  idPrefix,
  draft,
  onChange,
  groupLabel,
}: PropertyLesseeFieldsProps) {
  const update = (field: keyof LesseeDraft, value: string) =>
    onChange({ ...draft, [field]: value })

  return (
    <div
      role={groupLabel ? 'group' : undefined}
      aria-label={groupLabel}
      className="space-y-2.5 rounded-[2px] border border-rule p-3"
    >
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-full-name`} className={fieldLabel}>
            Full name
          </Label>
          <Input
            id={`${idPrefix}-full-name`}
            value={draft.fullName}
            onChange={(event) => update('fullName', event.target.value)}
            placeholder="e.g. Ada Reyes"
            autoComplete="off"
            className={fieldInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-id-type`} className={fieldLabel}>
            ID type
          </Label>
          <Input
            id={`${idPrefix}-id-type`}
            value={draft.idType}
            onChange={(event) => update('idType', event.target.value)}
            placeholder="e.g. Passport"
            autoComplete="off"
            className={fieldInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-id-number`} className={fieldLabel}>
            ID number
          </Label>
          <Input
            id={`${idPrefix}-id-number`}
            value={draft.idNumber}
            onChange={(event) => update('idNumber', event.target.value)}
            placeholder="ID number"
            autoComplete="off"
            className={fieldInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-contact-number`} className={fieldLabel}>
            Contact number
          </Label>
          <Input
            id={`${idPrefix}-contact-number`}
            value={draft.contactNumber}
            onChange={(event) => update('contactNumber', event.target.value)}
            placeholder="Optional contact number"
            autoComplete="off"
            className={fieldInput}
          />
        </div>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-previous-address`} className={fieldLabel}>
          Previous address
        </Label>
        <Input
          id={`${idPrefix}-previous-address`}
          value={draft.previousAddress}
          onChange={(event) => update('previousAddress', event.target.value)}
          placeholder="Optional previous address"
          autoComplete="off"
          className={fieldInput}
        />
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <div>
          <Label htmlFor={`${idPrefix}-lease-start`} className={fieldLabel}>
            Lease start date
          </Label>
          <Input
            id={`${idPrefix}-lease-start`}
            type="text"
            inputMode="numeric"
            placeholder="YYYY-MM-DD"
            value={draft.leaseStart}
            onChange={(event) => update('leaseStart', event.target.value)}
            autoComplete="off"
            className={dateInput}
          />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-lease-end`} className={fieldLabel}>
            Lease end date
          </Label>
          <Input
            id={`${idPrefix}-lease-end`}
            type="text"
            inputMode="numeric"
            placeholder="YYYY-MM-DD or empty"
            value={draft.leaseEnd}
            onChange={(event) => update('leaseEnd', event.target.value)}
            autoComplete="off"
            className={dateInput}
          />
        </div>
      </div>
    </div>
  )
}
