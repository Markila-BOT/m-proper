// web/src/rental-contracts/contract.ts
// The rental contract form model and its validation. The contract is never
// stored, so these rules are the only gate between typed details and a PDF.
import type { Property, PropertyUnit } from '../lib/domain.ts'

export type Party = {
  name: string
  idType: string
  idNumber: string
}

export type RentalContractInput = {
  propertyId: string
  unitId: string | null
  contractAddress: string
  lessor: Party
  lessees: Party[]
  yearFrom: number
  yearTo: number
  startMonth: number
  endMonth: number
  monthlyRentalAmount: number
  arrearsInterestPercent: number
  escalationPercent: number
  attorneyFeePercent: number
}

/** The derived values the template formats; never stored on the input. */
export type ContractDerivedValues = {
  depositAmount: number
  escalationAmount: number
  escalationStartMonth: number
  escalationStartYear: number
  attorneyFeeMinimum: number
}

/** The values the tokenized template substitutes, before formatting. */
export type ContractTemplateData = {
  property: { name: string; address: string; unit: string }
  lessor: Party
  lessees: Party[]
  yearFrom: number
  yearTo: number
  startMonth: number
  endMonth: number
  monthlyRentalAmount: number
  arrearsInterestPercent: number
  escalationPercent: number
  attorneyFeePercent: number
  depositAmount: number
  escalationAmount: number
  escalationStartMonth: number
  escalationStartYear: number
  attorneyFeeMinimum: number
}

export type ContractTarget = {
  property: Property
  unit: PropertyUnit | null
}

export type ContractFieldErrors = Partial<Record<string, string>>

export type ContractValidationResult =
  | { ok: true; value: RentalContractInput }
  | { ok: false; errors: ContractFieldErrors }

export const MONTH_LABELS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

export const CONTRACT_PERCENT_DEFAULTS = {
  arrearsInterestPercent: 3,
  escalationPercent: 6,
  attorneyFeePercent: 25,
} as const

function trimmedParty(party: Party): Party {
  return {
    name: party.name.trim(),
    idType: party.idType.trim(),
    idNumber: party.idNumber.trim(),
  }
}

function requireParty(
  party: Party,
  label: string,
  fieldPrefix: string,
  errors: Record<string, string>,
): Party {
  const trimmed = trimmedParty(party)

  if (trimmed.name === '') {
    errors[`${fieldPrefix}.name`] = `${label} full name is required.`
  }
  if (trimmed.idType === '') {
    errors[`${fieldPrefix}.idType`] = `${label} ID type is required.`
  }
  if (trimmed.idNumber === '') {
    errors[`${fieldPrefix}.idNumber`] = `${label} ID number is required.`
  }

  return trimmed
}

function isFourDigitYear(value: number): boolean {
  return Number.isInteger(value) && value >= 1900 && value <= 9999
}

function hasAtMostTwoDecimals(value: number): boolean {
  return Number(value.toFixed(2)) === value
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/**
 * Deposit/advance, escalation, its start, and the attorney-fee minimum,
 * computed from the validated rent, percentage, and start month.
 */
export function contractDerivedValues(
  input: Pick<
    RentalContractInput,
    'monthlyRentalAmount' | 'escalationPercent' | 'startMonth' | 'yearFrom'
  >,
): ContractDerivedValues {
  return {
    depositAmount: roundCurrency(input.monthlyRentalAmount * 2),
    escalationAmount: roundCurrency(
      (input.monthlyRentalAmount * input.escalationPercent) / 100,
    ),
    escalationStartMonth: input.startMonth === 12 ? 1 : input.startMonth + 1,
    escalationStartYear:
      input.startMonth === 12 ? input.yearFrom + 1 : input.yearFrom,
    attorneyFeeMinimum: roundCurrency(input.monthlyRentalAmount),
  }
}

function percentageIssue(label: string, value: number): string | null {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    return `${label} must be a percentage from 0 to 100.`
  }
  if (!hasAtMostTwoDecimals(value)) {
    return `${label} must have at most two decimal places.`
  }

  return null
}

export function validateRentalContract(
  input: RentalContractInput,
): ContractValidationResult {
  const errors: Record<string, string> = {}
  const propertyId = input.propertyId.trim()

  if (propertyId === '') {
    errors.propertyId = 'Target property is required.'
  }

  const contractAddress = input.contractAddress.trim()

  if (contractAddress === '') {
    errors.contractAddress = 'Contract address is required.'
  }

  const unitId = input.unitId?.trim() ?? ''
  const lessor = requireParty(input.lessor, 'Lessor', 'lessor', errors)

  if (input.lessees.length === 0) {
    errors.lessees = 'At least one Lessee is required.'
  }

  const lessees = input.lessees.map((lessee, index) =>
    requireParty(lessee, `Lessee ${index + 1}`, `lessees.${index}`, errors),
  )

  if (!isFourDigitYear(input.yearFrom)) {
    errors.yearFrom =
      'Contract year from must be a four-digit year from 1900 to 9999.'
  }
  if (!isFourDigitYear(input.yearTo)) {
    errors.yearTo =
      'Contract year to must be a four-digit year from 1900 to 9999.'
  } else if (isFourDigitYear(input.yearFrom) && input.yearTo < input.yearFrom) {
    errors.yearTo = 'Contract year to must be on or after year from.'
  }

  if (
    !Number.isInteger(input.startMonth) ||
    input.startMonth < 1 ||
    input.startMonth > 12
  ) {
    errors.startMonth = 'Start month must be a whole number from 1 to 12.'
  }

  if (
    !Number.isInteger(input.endMonth) ||
    input.endMonth < 1 ||
    input.endMonth > 12
  ) {
    errors.endMonth = 'End month must be a whole number from 1 to 12.'
  }

  if (
    !Number.isFinite(input.monthlyRentalAmount) ||
    input.monthlyRentalAmount <= 0
  ) {
    errors.monthlyRentalAmount =
      'Monthly rental amount must be greater than zero.'
  } else if (!hasAtMostTwoDecimals(input.monthlyRentalAmount)) {
    errors.monthlyRentalAmount =
      'Monthly rental amount must have at most two decimal places.'
  }

  const percentages: Array<[string, string, number]> = [
    [
      'arrearsInterestPercent',
      'Arrears interest percent',
      input.arrearsInterestPercent,
    ],
    ['escalationPercent', 'Escalation percent', input.escalationPercent],
    ['attorneyFeePercent', 'Attorney fee percent', input.attorneyFeePercent],
  ]

  for (const [field, label, value] of percentages) {
    const issue = percentageIssue(label, value)

    if (issue !== null) errors[field] = issue
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      propertyId,
      unitId: unitId === '' ? null : unitId,
      contractAddress,
      lessor,
      lessees,
      yearFrom: input.yearFrom,
      yearTo: input.yearTo,
      startMonth: input.startMonth,
      endMonth: input.endMonth,
      monthlyRentalAmount: input.monthlyRentalAmount,
      arrearsInterestPercent: input.arrearsInterestPercent,
      escalationPercent: input.escalationPercent,
      attorneyFeePercent: input.attorneyFeePercent,
    },
  }
}

/** Finds the one owned property or unit target, or null when it is not there. */
export function findContractTarget(
  properties: readonly Property[],
  target: Pick<RentalContractInput, 'propertyId' | 'unitId'>,
): ContractTarget | null {
  const propertyId = target.propertyId.trim()
  if (propertyId === '') return null

  const property = properties.find((candidate) => candidate.id === propertyId)
  if (property === undefined) return null

  const unitId = target.unitId?.trim() ?? ''
  if (unitId === '') return { property, unit: null }

  const unit = property.units.find((candidate) => candidate.id === unitId)

  return unit === undefined ? null : { property, unit }
}

/** The template values for a target and a valid form input. */
export function contractTemplateData(
  target: ContractTarget,
  input: RentalContractInput,
): ContractTemplateData {
  const derived = contractDerivedValues(input)

  return {
    property: {
      name: target.property.name.trim(),
      address: input.contractAddress.trim(),
      unit: target.unit?.name.trim() ?? '',
    },
    lessor: trimmedParty(input.lessor),
    lessees: input.lessees.map(trimmedParty),
    yearFrom: input.yearFrom,
    yearTo: input.yearTo,
    startMonth: input.startMonth,
    endMonth: input.endMonth,
    monthlyRentalAmount: input.monthlyRentalAmount,
    arrearsInterestPercent: input.arrearsInterestPercent,
    escalationPercent: input.escalationPercent,
    attorneyFeePercent: input.attorneyFeePercent,
    ...derived,
  }
}
