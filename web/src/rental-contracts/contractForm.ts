// web/src/rental-contracts/contractForm.ts
// Pure form-state helpers for the Contracts view: target option values, the
// string draft to RentalContractInput conversion, and the field-keyed
// validation the form renders.
import type { Property, PropertyLessee } from '../lib/domain.ts'
import {
  lesseesForScope,
  splitLesseesByStatus,
} from '../properties/lesseeStatus.ts'
import {
  CONTRACT_PERCENT_DEFAULTS,
  findContractTarget,
  validateRentalContract,
} from './contract.ts'
import type {
  ContractFieldErrors,
  ContractTarget,
  Party,
  RentalContractInput,
} from './contract.ts'

export type ContractTargetChoice = {
  propertyId: string
  unitId: string | null
}

export type ContractTargetOption = {
  value: string
  label: string
}

export type ContractPartyDraft = Party & { key: string }

export type ContractFormState = {
  target: string
  contractAddress: string
  lessor: Party
  lessees: ContractPartyDraft[]
  yearFrom: string
  yearTo: string
  startMonth: string
  endMonth: string
  monthlyRentalAmount: string
  arrearsInterestPercent: string
  escalationPercent: string
  attorneyFeePercent: string
}

export type ContractFormValidation =
  | { ok: true; value: RentalContractInput; target: ContractTarget }
  | { ok: false; errors: ContractFieldErrors }

const FIELD_IDS: Partial<Record<string, string>> = {
  target: 'contract-target',
  contractAddress: 'contract-address',
  'lessor.name': 'contract-lessor-name',
  'lessor.idType': 'contract-lessor-id-type',
  'lessor.idNumber': 'contract-lessor-id-number',
  yearFrom: 'contract-year-from',
  yearTo: 'contract-year-to',
  startMonth: 'contract-start-month',
  endMonth: 'contract-end-month',
  monthlyRentalAmount: 'contract-monthly-rental-amount',
  arrearsInterestPercent: 'contract-arrears-interest-percent',
  escalationPercent: 'contract-escalation-percent',
  attorneyFeePercent: 'contract-attorney-fee-percent',
}

export function newContractLessee(key: string): ContractPartyDraft {
  return { key, name: '', idType: '', idNumber: '' }
}

export const CONTRACT_LESSEES_LOAD_FAILURE_MESSAGE =
  'Saved lessees could not be loaded. You can still enter Lessee details manually.'

/** The non-blocking notice shown when the saved lessees fetch fails. */
export function contractLesseesNotice({
  error,
  loading,
}: {
  error: unknown
  loading: boolean
}): string | null {
  if (loading || error === null || error === undefined) return null
  return CONTRACT_LESSEES_LOAD_FAILURE_MESSAGE
}

/** Current saved lessees for the exact property or unit target and local today. */
export function contractLesseesForTarget(
  target: string,
  lessees: readonly PropertyLessee[],
  today: string,
): PropertyLessee[] {
  const choice = parseContractTargetValue(target)

  if (choice === null) return []

  return splitLesseesByStatus(
    lesseesForScope(lessees, choice.propertyId, choice.unitId),
    today,
  ).current
}

/** Maps saved lessees to contract Lessee rows, identity fields only. */
export function contractLesseeRows(
  lessees: readonly PropertyLessee[],
  keyFor: (index: number) => string,
): ContractPartyDraft[] {
  return lessees.map((lessee, index) => ({
    key: keyFor(index),
    name: lessee.fullName,
    idType: lessee.idType,
    idNumber: lessee.idNumber,
  }))
}

/**
 * The prefill rows for a target: null while data has not arrived, otherwise
 * the target's current lessees or one blank row when none are current.
 */
export function contractLesseePrefill(
  target: string,
  lessees: readonly PropertyLessee[] | undefined,
  today: string,
  keyFor: (index: number) => string,
): ContractPartyDraft[] | null {
  if (lessees === undefined) return null

  const current = contractLesseesForTarget(target, lessees, today)

  if (current.length === 0) return [newContractLessee(keyFor(0))]

  return contractLesseeRows(current, keyFor)
}

export function emptyContractForm(): ContractFormState {
  return {
    target: '',
    contractAddress: '',
    lessor: { name: '', idType: '', idNumber: '' },
    lessees: [newContractLessee('lessee-1')],
    yearFrom: '',
    yearTo: '',
    startMonth: '',
    endMonth: '',
    monthlyRentalAmount: '',
    arrearsInterestPercent: String(
      CONTRACT_PERCENT_DEFAULTS.arrearsInterestPercent,
    ),
    escalationPercent: String(CONTRACT_PERCENT_DEFAULTS.escalationPercent),
    attorneyFeePercent: String(CONTRACT_PERCENT_DEFAULTS.attorneyFeePercent),
  }
}

export function contractTargetValue(target: ContractTargetChoice): string {
  return target.unitId === null
    ? `property:${target.propertyId}`
    : `unit:${target.propertyId}:${target.unitId}`
}

export function parseContractTargetValue(
  value: string,
): ContractTargetChoice | null {
  const parts = value.split(':')

  if (parts.length === 2 && parts[0] === 'property' && parts[1] !== '') {
    return { propertyId: parts[1], unitId: null }
  }

  if (
    parts.length === 3 &&
    parts[0] === 'unit' &&
    parts[1] !== '' &&
    parts[2] !== ''
  ) {
    return { propertyId: parts[1], unitId: parts[2] }
  }

  return null
}

/** The editable contract address a new target prefills. */
export function contractAddressForTarget(
  value: string,
  properties: readonly Property[],
): string {
  const choice = parseContractTargetValue(value)

  if (choice === null) return ''

  return (
    properties
      .find((property) => property.id === choice.propertyId)
      ?.address.trim() ?? ''
  )
}

export function contractTargetOptions(
  properties: readonly Property[],
): ContractTargetOption[] {
  const options: ContractTargetOption[] = []

  for (const property of properties) {
    options.push({
      value: contractTargetValue({ propertyId: property.id, unitId: null }),
      label: `${property.name} — Whole property`,
    })

    for (const unit of property.units) {
      options.push({
        value: contractTargetValue({
          propertyId: property.id,
          unitId: unit.id,
        }),
        label: `${property.name} — ${unit.name}`,
      })
    }
  }

  return options
}

export function contractInputFromForm(
  form: ContractFormState,
): RentalContractInput {
  const target = parseContractTargetValue(form.target)

  return {
    propertyId: target?.propertyId ?? '',
    unitId: target?.unitId ?? null,
    contractAddress: form.contractAddress,
    lessor: { ...form.lessor },
    lessees: form.lessees.map((lessee) => ({
      name: lessee.name,
      idType: lessee.idType,
      idNumber: lessee.idNumber,
    })),
    yearFrom: Number(form.yearFrom),
    yearTo: Number(form.yearTo),
    startMonth: Number(form.startMonth),
    endMonth: Number(form.endMonth),
    monthlyRentalAmount: Number(form.monthlyRentalAmount),
    arrearsInterestPercent: Number(form.arrearsInterestPercent),
    escalationPercent: Number(form.escalationPercent),
    attorneyFeePercent: Number(form.attorneyFeePercent),
  }
}

export function validateContractForm(
  form: ContractFormState,
  properties: readonly Property[],
): ContractFormValidation {
  const choice = parseContractTargetValue(form.target)
  const input = contractInputFromForm(form)
  const result = validateRentalContract(input)
  const target = choice === null ? null : findContractTarget(properties, choice)
  const errors: ContractFieldErrors = {}

  if (choice === null) {
    errors.target = 'Select a property or unit for this contract.'
  } else if (target === null) {
    errors.target =
      'That property or unit is no longer available. Choose another target.'
  }

  if (!result.ok) {
    for (const [field, message] of Object.entries(result.errors)) {
      if (field === 'propertyId' || message === undefined) continue
      errors[field] = message
    }
  }

  if (target === null || !result.ok) return { ok: false, errors }

  return { ok: true, value: result.value, target }
}

/** The input id for a validation field, used to focus its first error. */
export function contractFieldId(field: string): string {
  const lessee = /^lessees\.(\d+)\.(name|idType|idNumber)$/.exec(field)

  if (lessee !== null) {
    const suffix =
      lessee[2] === 'idType'
        ? 'id-type'
        : lessee[2] === 'idNumber'
          ? 'id-number'
          : 'name'

    return `contract-lessee-${lessee[1]}-${suffix}`
  }

  return FIELD_IDS[field] ?? 'contract-form'
}
