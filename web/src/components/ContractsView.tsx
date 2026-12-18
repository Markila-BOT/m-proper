// web/src/components/ContractsView.tsx
// The Contracts surface: one owned property or unit, the Lessor and Lessee
// identity details, the term, and the rent. Everything lives in component
// state on this page — the generated PDF is the only output, and leaving the
// route discards the form.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'

import { useProperties, usePropertyLessees } from '#/hooks/useProperties'
import { localDateString } from '#/lib/format'
import type { ContractFieldErrors, Party } from '#/rental-contracts/contract'
import {
  contractAddressForTarget,
  contractFieldId,
  contractLesseePrefill,
  contractLesseesNotice,
  contractTargetOptions,
  emptyContractForm,
  newContractLessee,
  validateContractForm,
} from '#/rental-contracts/contractForm'
import type {
  ContractFormState,
  ContractPartyDraft,
} from '#/rental-contracts/contractForm'

import { UnreachableState } from './UnreachableState'
import { Button } from './ui/button'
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
const fieldError = 'mt-1 font-mono text-[11px] font-semibold text-stamp'
const sectionHeading =
  'font-sans text-caption font-semibold uppercase tracking-[0.18em] text-ink-soft'
const removeControl =
  'rounded-[2px] px-2 py-0.5 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-stamp focus-visible:outline-2 focus-visible:outline-print disabled:cursor-not-allowed disabled:opacity-40'

const DOWNLOAD_FAILURE =
  'The contract could not be downloaded. Check the details and try again.'

type PartyFieldsProps = {
  idPrefix: string
  fieldPrefix: string
  labelPrefix: string
  party: Party
  errors: ContractFieldErrors
  onChange: (field: keyof Party, value: string) => void
}

function FieldError({
  id,
  message,
}: {
  id: string
  message: string | undefined
}) {
  if (message === undefined) return null

  return (
    <p id={id} role="alert" className={fieldError}>
      {message}
    </p>
  )
}

function PartyFields({
  idPrefix,
  fieldPrefix,
  labelPrefix,
  party,
  errors,
  onChange,
}: PartyFieldsProps) {
  const field = (name: keyof Party) => `${fieldPrefix}.${name}`
  const errorId = (name: keyof Party) => `${idPrefix}-${name}-error`
  const describedBy = (name: keyof Party) =>
    errors[field(name)] === undefined ? undefined : errorId(name)

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div>
        <Label htmlFor={`${idPrefix}-name`} className={fieldLabel}>
          {labelPrefix} full name
        </Label>
        <Input
          id={`${idPrefix}-name`}
          value={party.name}
          onChange={(event) => onChange('name', event.target.value)}
          aria-invalid={errors[field('name')] === undefined ? undefined : true}
          aria-describedby={describedBy('name')}
          autoComplete="off"
          className={fieldInput}
        />
        <FieldError id={errorId('name')} message={errors[field('name')]} />
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-id-type`} className={fieldLabel}>
          {labelPrefix} ID type
        </Label>
        <Input
          id={`${idPrefix}-id-type`}
          value={party.idType}
          onChange={(event) => onChange('idType', event.target.value)}
          aria-invalid={
            errors[field('idType')] === undefined ? undefined : true
          }
          aria-describedby={describedBy('idType')}
          autoComplete="off"
          className={fieldInput}
        />
        <FieldError id={errorId('idType')} message={errors[field('idType')]} />
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-id-number`} className={fieldLabel}>
          {labelPrefix} ID number
        </Label>
        <Input
          id={`${idPrefix}-id-number`}
          value={party.idNumber}
          onChange={(event) => onChange('idNumber', event.target.value)}
          aria-invalid={
            errors[field('idNumber')] === undefined ? undefined : true
          }
          aria-describedby={describedBy('idNumber')}
          autoComplete="off"
          className={fieldInput}
        />
        <FieldError
          id={errorId('idNumber')}
          message={errors[field('idNumber')]}
        />
      </div>
    </div>
  )
}

export default function ContractsView() {
  const { data, isPending, error, refetch } = useProperties()
  const {
    data: lesseeData,
    isLoading: lesseesLoading,
    error: lesseesError,
  } = usePropertyLessees()
  const properties = data ?? []
  const unreachable = error !== null && properties.length === 0
  const today = localDateString()

  const [form, setForm] = useState<ContractFormState>(emptyContractForm)
  const [errors, setErrors] = useState<ContractFieldErrors>({})
  const [isPreparing, setIsPreparing] = useState(false)
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null)
  const [downloadFailure, setDownloadFailure] = useState<string | null>(null)
  const nextLesseeKey = useRef(1)
  const prefilledTarget = useRef<string | null>(null)
  const lesseesTouched = useRef(false)

  const targetOptions = contractTargetOptions(properties)
  const hasErrors = Object.keys(errors).length > 0
  const lesseesNotice = contractLesseesNotice({
    error: lesseesError,
    loading: lesseesLoading,
  })

  const takeLesseeKey = useCallback(() => {
    nextLesseeKey.current += 1
    return `lessee-${nextLesseeKey.current}`
  }, [])

  // If saved lessees arrive after the target was selected, prefill the form
  // once for that target unless the landlord has already edited the rows.
  useEffect(() => {
    if (form.target === '') return
    if (prefilledTarget.current === form.target) return
    if (lesseesError !== null || lesseeData === undefined) return

    if (lesseesTouched.current) {
      prefilledTarget.current = form.target
      return
    }

    const rows = contractLesseePrefill(
      form.target,
      lesseeData,
      today,
      takeLesseeKey,
    )

    if (rows === null) return

    prefilledTarget.current = form.target
    setForm((current) =>
      current.target === form.target ? { ...current, lessees: rows } : current,
    )
  }, [form.target, lesseeData, lesseesError, today, takeLesseeKey])

  const clearFeedback = () => {
    setErrors({})
    setDownloadMessage(null)
    setDownloadFailure(null)
  }

  const updateForm = (changes: Partial<ContractFormState>) => {
    clearFeedback()
    setForm((current) => ({ ...current, ...changes }))
  }

  const updateTarget = (value: string) => {
    const loadedLessees = lesseesError === null ? lesseeData : undefined
    const prefill = contractLesseePrefill(
      value,
      loadedLessees,
      today,
      takeLesseeKey,
    )

    lesseesTouched.current = false
    prefilledTarget.current = prefill === null ? null : value
    updateForm({
      target: value,
      contractAddress: contractAddressForTarget(value, properties),
      lessees: prefill ?? [newContractLessee(takeLesseeKey())],
    })
  }

  const updateLessor = (field: keyof Party, value: string) => {
    clearFeedback()
    setForm((current) => ({
      ...current,
      lessor: { ...current.lessor, [field]: value },
    }))
  }

  const updateLessee = (index: number, field: keyof Party, value: string) => {
    lesseesTouched.current = true
    clearFeedback()
    setForm((current) => ({
      ...current,
      lessees: current.lessees.map((lessee, row) =>
        row === index ? { ...lessee, [field]: value } : lessee,
      ),
    }))
  }

  const addLessee = () => {
    lesseesTouched.current = true
    const lessee = newContractLessee(takeLesseeKey())

    clearFeedback()
    setForm((current) => ({
      ...current,
      lessees: [...current.lessees, lessee],
    }))
  }

  const removeLessee = (index: number) => {
    if (form.lessees.length <= 1) return

    lesseesTouched.current = true
    clearFeedback()
    setForm((current) => ({
      ...current,
      lessees: current.lessees.filter((_, row) => row !== index),
    }))
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setDownloadFailure(null)
    setDownloadMessage(null)

    const checked = validateContractForm(form, properties)

    if (!checked.ok) {
      setErrors(checked.errors)
      const firstError = Object.keys(checked.errors).at(0)

      if (firstError !== undefined) {
        document.getElementById(contractFieldId(firstError))?.focus()
      }
      return
    }

    setErrors({})
    setIsPreparing(true)

    try {
      const { downloadRentalContractPdf } =
        await import('#/rental-contracts/contractPdf.ts')
      await downloadRentalContractPdf(checked.value, checked.target)
      setDownloadMessage('Contract downloaded.')
    } catch {
      setDownloadFailure(DOWNLOAD_FAILURE)
    } finally {
      setIsPreparing(false)
    }
  }

  return (
    <div className="space-y-5 px-6 py-6 lg:px-9">
      <header>
        <h1 className="text-[17px] font-bold text-ink focus-visible:outline-2 focus-visible:outline-print">
          Contracts
        </h1>
        <p className="mt-1 max-w-[68ch] text-pretty text-sm leading-relaxed text-ink-soft">
          Fill the landlord’s lease agreement for one property or unit. The PDF
          is generated in this browser; the contract details are not saved.
        </p>
      </header>

      <section
        aria-labelledby="rental-contract-heading"
        className="border-y border-rule bg-paper py-5"
      >
        <h2
          id="rental-contract-heading"
          className="px-3 font-sans text-caption font-semibold uppercase tracking-[0.18em] text-ink-soft"
        >
          Rental contract
        </h2>

        {isPending ? (
          <p className="mt-3 px-3 font-mono text-ledger text-ink-soft">
            Loading properties…
          </p>
        ) : unreachable ? (
          <div className="mt-3 px-3">
            <UnreachableState
              surface="properties"
              onRetry={() => void refetch()}
            />
          </div>
        ) : properties.length === 0 ? (
          <div className="mt-3 px-3">
            <p className="font-mono text-ledger text-ink">No properties yet.</p>
            <p className="mt-1 text-pretty font-sans text-caption text-ink-soft">
              Add a property before generating a contract.
            </p>
          </div>
        ) : (
          <form
            id="contract-form"
            aria-labelledby="rental-contract-heading"
            noValidate
            onSubmit={handleSubmit}
            className="mt-4 space-y-5"
          >
            <section aria-labelledby="contract-target-heading" className="px-3">
              <h3 id="contract-target-heading" className={sectionHeading}>
                Contract target
              </h3>
              <div className="mt-2 max-w-xl">
                <Label htmlFor="contract-target" className={fieldLabel}>
                  Property or unit
                </Label>
                <Select
                  value={form.target === '' ? undefined : form.target}
                  onValueChange={updateTarget}
                >
                  <SelectTrigger
                    id="contract-target"
                    aria-invalid={
                      errors.target === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.target === undefined
                        ? undefined
                        : 'contract-target-error'
                    }
                  >
                    <SelectValue placeholder="Select a property or unit" />
                  </SelectTrigger>
                  <SelectContent>
                    {targetOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError
                  id="contract-target-error"
                  message={errors.target}
                />
              </div>
              <div className="mt-3 max-w-xl">
                <Label htmlFor="contract-address" className={fieldLabel}>
                  Contract address
                </Label>
                <Input
                  id="contract-address"
                  value={form.contractAddress}
                  onChange={(event) =>
                    updateForm({ contractAddress: event.target.value })
                  }
                  autoComplete="off"
                  aria-invalid={
                    errors.contractAddress === undefined ? undefined : true
                  }
                  aria-describedby={
                    errors.contractAddress === undefined
                      ? undefined
                      : 'contract-address-error'
                  }
                  className={fieldInput}
                />
                <FieldError
                  id="contract-address-error"
                  message={errors.contractAddress}
                />
              </div>
            </section>

            <section aria-labelledby="contract-lessor-heading" className="px-3">
              <h3 id="contract-lessor-heading" className={sectionHeading}>
                Lessor
              </h3>
              <div className="mt-2">
                <PartyFields
                  idPrefix="contract-lessor"
                  fieldPrefix="lessor"
                  labelPrefix="Lessor"
                  party={form.lessor}
                  errors={errors}
                  onChange={updateLessor}
                />
              </div>
            </section>

            <section
              aria-labelledby="contract-lessees-heading"
              className="px-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 id="contract-lessees-heading" className={sectionHeading}>
                  Lessees
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 rounded-[2px]"
                  onClick={addLessee}
                >
                  Add Lessee
                </Button>
              </div>

              {lesseesNotice !== null && (
                <p
                  role="status"
                  className="mt-2 rounded-[2px] border border-rule bg-print-wash px-3 py-2 font-sans text-sm text-ink"
                >
                  {lesseesNotice}
                </p>
              )}
              {lesseesNotice === null && lesseesLoading && (
                <p
                  role="status"
                  className="mt-2 font-sans text-caption text-ink-soft"
                >
                  Loading saved lessees…
                </p>
              )}

              <div className="mt-2 space-y-3">
                {form.lessees.map((lessee: ContractPartyDraft, index) => (
                  <div
                    key={lessee.key}
                    role="group"
                    aria-label={`Lessee ${index + 1}`}
                    className="rounded-[2px] border border-rule p-3"
                  >
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold text-ink">
                        Lessee {index + 1}
                      </p>
                      <button
                        type="button"
                        className={removeControl}
                        onClick={() => removeLessee(index)}
                        disabled={form.lessees.length <= 1}
                        aria-label={`Remove Lessee ${index + 1}`}
                      >
                        Remove Lessee
                      </button>
                    </div>
                    <PartyFields
                      idPrefix={`contract-lessee-${index}`}
                      fieldPrefix={`lessees.${index}`}
                      labelPrefix={`Lessee ${index + 1}`}
                      party={lessee}
                      errors={errors}
                      onChange={(field, value) =>
                        updateLessee(index, field, value)
                      }
                    />
                  </div>
                ))}
              </div>
            </section>

            <section aria-labelledby="contract-term-heading" className="px-3">
              <h3 id="contract-term-heading" className={sectionHeading}>
                Term and rent
              </h3>
              <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <Label htmlFor="contract-year-from" className={fieldLabel}>
                    Year from
                  </Label>
                  <Input
                    id="contract-year-from"
                    value={form.yearFrom}
                    onChange={(event) =>
                      updateForm({ yearFrom: event.target.value })
                    }
                    inputMode="numeric"
                    placeholder="YYYY"
                    autoComplete="off"
                    aria-invalid={
                      errors.yearFrom === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.yearFrom === undefined
                        ? undefined
                        : 'contract-year-from-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-year-from-error"
                    message={errors.yearFrom}
                  />
                </div>
                <div>
                  <Label htmlFor="contract-year-to" className={fieldLabel}>
                    Year to
                  </Label>
                  <Input
                    id="contract-year-to"
                    value={form.yearTo}
                    onChange={(event) =>
                      updateForm({ yearTo: event.target.value })
                    }
                    inputMode="numeric"
                    placeholder="YYYY"
                    autoComplete="off"
                    aria-invalid={
                      errors.yearTo === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.yearTo === undefined
                        ? undefined
                        : 'contract-year-to-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-year-to-error"
                    message={errors.yearTo}
                  />
                </div>
                <div>
                  <Label htmlFor="contract-start-month" className={fieldLabel}>
                    Start month
                  </Label>
                  <Input
                    id="contract-start-month"
                    value={form.startMonth}
                    onChange={(event) =>
                      updateForm({ startMonth: event.target.value })
                    }
                    inputMode="numeric"
                    placeholder="1–12"
                    autoComplete="off"
                    aria-invalid={
                      errors.startMonth === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.startMonth === undefined
                        ? undefined
                        : 'contract-start-month-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-start-month-error"
                    message={errors.startMonth}
                  />
                </div>
                <div>
                  <Label htmlFor="contract-end-month" className={fieldLabel}>
                    End month
                  </Label>
                  <Input
                    id="contract-end-month"
                    value={form.endMonth}
                    onChange={(event) =>
                      updateForm({ endMonth: event.target.value })
                    }
                    inputMode="numeric"
                    placeholder="1–12"
                    autoComplete="off"
                    aria-invalid={
                      errors.endMonth === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.endMonth === undefined
                        ? undefined
                        : 'contract-end-month-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-end-month-error"
                    message={errors.endMonth}
                  />
                </div>
                <div>
                  <Label
                    htmlFor="contract-monthly-rental-amount"
                    className={fieldLabel}
                  >
                    Monthly rental amount (PHP)
                  </Label>
                  <Input
                    id="contract-monthly-rental-amount"
                    value={form.monthlyRentalAmount}
                    onChange={(event) =>
                      updateForm({ monthlyRentalAmount: event.target.value })
                    }
                    inputMode="decimal"
                    placeholder="e.g. 15000.00"
                    autoComplete="off"
                    aria-invalid={
                      errors.monthlyRentalAmount === undefined
                        ? undefined
                        : true
                    }
                    aria-describedby={
                      errors.monthlyRentalAmount === undefined
                        ? undefined
                        : 'contract-monthly-rental-amount-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-monthly-rental-amount-error"
                    message={errors.monthlyRentalAmount}
                  />
                </div>
              </div>
            </section>

            <section aria-labelledby="contract-rates-heading" className="px-3">
              <h3 id="contract-rates-heading" className={sectionHeading}>
                Percentages
              </h3>
              <p className="mt-1 max-w-[68ch] text-pretty font-sans text-caption text-ink-soft">
                Deposit, escalation amount, escalation start, and attorney-fee
                minimum are computed from the rent and these rates.
              </p>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                <div>
                  <Label
                    htmlFor="contract-arrears-interest-percent"
                    className={fieldLabel}
                  >
                    Arrears interest percent
                  </Label>
                  <Input
                    id="contract-arrears-interest-percent"
                    value={form.arrearsInterestPercent}
                    onChange={(event) =>
                      updateForm({
                        arrearsInterestPercent: event.target.value,
                      })
                    }
                    inputMode="decimal"
                    placeholder="3"
                    autoComplete="off"
                    aria-invalid={
                      errors.arrearsInterestPercent === undefined
                        ? undefined
                        : true
                    }
                    aria-describedby={
                      errors.arrearsInterestPercent === undefined
                        ? undefined
                        : 'contract-arrears-interest-percent-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-arrears-interest-percent-error"
                    message={errors.arrearsInterestPercent}
                  />
                </div>
                <div>
                  <Label
                    htmlFor="contract-escalation-percent"
                    className={fieldLabel}
                  >
                    Escalation percent
                  </Label>
                  <Input
                    id="contract-escalation-percent"
                    value={form.escalationPercent}
                    onChange={(event) =>
                      updateForm({ escalationPercent: event.target.value })
                    }
                    inputMode="decimal"
                    placeholder="6"
                    autoComplete="off"
                    aria-invalid={
                      errors.escalationPercent === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.escalationPercent === undefined
                        ? undefined
                        : 'contract-escalation-percent-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-escalation-percent-error"
                    message={errors.escalationPercent}
                  />
                </div>
                <div>
                  <Label
                    htmlFor="contract-attorney-fee-percent"
                    className={fieldLabel}
                  >
                    Attorney fee percent
                  </Label>
                  <Input
                    id="contract-attorney-fee-percent"
                    value={form.attorneyFeePercent}
                    onChange={(event) =>
                      updateForm({ attorneyFeePercent: event.target.value })
                    }
                    inputMode="decimal"
                    placeholder="25"
                    autoComplete="off"
                    aria-invalid={
                      errors.attorneyFeePercent === undefined ? undefined : true
                    }
                    aria-describedby={
                      errors.attorneyFeePercent === undefined
                        ? undefined
                        : 'contract-attorney-fee-percent-error'
                    }
                    className={`${fieldInput} font-mono tabular-nums`}
                  />
                  <FieldError
                    id="contract-attorney-fee-percent-error"
                    message={errors.attorneyFeePercent}
                  />
                </div>
              </div>
            </section>

            <div className="space-y-2 px-3">
              {hasErrors && (
                <p
                  role="alert"
                  className="rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2 font-sans text-sm font-semibold text-stamp"
                >
                  Fix the highlighted fields before downloading.
                </p>
              )}
              {downloadFailure !== null && (
                <p
                  role="alert"
                  className="rounded-[2px] border-[1.5px] border-stamp bg-paper px-3 py-2 font-sans text-sm font-semibold text-stamp"
                >
                  {downloadFailure}
                </p>
              )}
              {downloadMessage !== null && (
                <p
                  role="status"
                  className="font-sans text-sm font-semibold text-ink"
                >
                  {downloadMessage}
                </p>
              )}
              <Button
                type="submit"
                className="h-9 rounded-[2px]"
                disabled={isPreparing}
                aria-busy={isPreparing}
              >
                {isPreparing ? 'Preparing PDF…' : 'Download PDF'}
              </Button>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}
