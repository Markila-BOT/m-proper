// web/src/properties/propertyForm.ts
// Pure form-state and payload helpers for the property create and details
// dialogs. Keeping validation, blank-optional normalisation, and display
// omission here makes those rules testable without a DOM.
import type {
  CreatePropertyAccountInput,
  CreatePropertyAccountRequest,
  CreatePropertyLesseeRequest,
  CreatePropertyRequest,
  Property,
  PropertyAccount,
  PropertyLessee,
  PropertyType,
  PropertyUnit,
  UpdatePropertyAccountRequest,
  UpdatePropertyLesseeRequest,
  UpdatePropertyRequest,
} from '../lib/domain.ts'
import { PROPERTY_TYPE } from '../lib/domain.ts'
import { calendarDateIssue, localDateString } from '../lib/format.ts'

export type AccountDraft = {
  key: string
  label: string
  provider: string
  accountNumber: string
  meterNumber: string
  notes: string
}

export type UnitDraft = {
  key: string
  name: string
  accounts: AccountDraft[]
}

export type CreatePropertyFormState = {
  name: string
  address: string
  type: PropertyType
  isActive: boolean
  units: UnitDraft[]
  accounts: AccountDraft[]
}

export type PropertyEditFormState = {
  name: string
  address: string
  type: PropertyType
  isActive: boolean
}

export type FormResult<T> =
  { ok: true; value: T } | { ok: false; message: string }

export function emptyCreatePropertyForm(): CreatePropertyFormState {
  return {
    name: '',
    address: '',
    type: PROPERTY_TYPE.RESIDENTIAL,
    isActive: true,
    units: [],
    accounts: [],
  }
}

export function editFormFromProperty(
  property: Property,
): PropertyEditFormState {
  return {
    name: property.name,
    address: property.address,
    type: property.type,
    isActive: property.isActive,
  }
}

export function newUnitDraft(key: string): UnitDraft {
  return { key, name: '', accounts: [] }
}

export function newAccountDraft(key: string): AccountDraft {
  return {
    key,
    label: '',
    provider: '',
    accountNumber: '',
    meterNumber: '',
    notes: '',
  }
}

export function trimmedOrNull(value: string): string | null {
  const trimmed = value.trim()

  return trimmed === '' ? null : trimmed
}

/** A form account's trimmed optional fields, with blanks stored as null. */
export function accountInputFromDraft(
  draft: AccountDraft,
): CreatePropertyAccountInput {
  return {
    label: draft.label.trim(),
    provider: trimmedOrNull(draft.provider),
    accountNumber: trimmedOrNull(draft.accountNumber),
    meterNumber: trimmedOrNull(draft.meterNumber),
    notes: trimmedOrNull(draft.notes),
  }
}

function accountLabelIssue(
  draft: AccountDraft,
  context: string,
): string | null {
  return draft.label.trim() === ''
    ? `Account label is required${context}.`
    : null
}

/** Validates and builds the nested POST /api/properties payload. */
export function buildCreatePropertyPayload(
  form: CreatePropertyFormState,
): FormResult<CreatePropertyRequest> {
  const name = form.name.trim()
  const address = form.address.trim()

  if (name === '') return { ok: false, message: 'Property name is required.' }
  if (address === '') return { ok: false, message: 'Address is required.' }

  const seenNames = new Set<string>()
  const units: NonNullable<CreatePropertyRequest['units']> = []

  for (const [unitIndex, unit] of form.units.entries()) {
    const unitName = unit.name.trim()

    if (unitName === '') {
      return {
        ok: false,
        message: `Unit ${unitIndex + 1} needs a name. Unit name is required.`,
      }
    }

    const key = unitName.toLowerCase()

    if (seenNames.has(key)) {
      return {
        ok: false,
        message: `Unit names must be unique within a property: "${unitName}" is used more than once.`,
      }
    }

    seenNames.add(key)

    const accounts: CreatePropertyAccountInput[] = []

    for (const draft of unit.accounts) {
      const issue = accountLabelIssue(draft, ` for Unit ${unitIndex + 1}`)

      if (issue !== null) return { ok: false, message: issue }

      accounts.push(accountInputFromDraft(draft))
    }

    units.push(
      accounts.length === 0 ? { name: unitName } : { name: unitName, accounts },
    )
  }

  const accounts: CreatePropertyAccountInput[] = []

  for (const [accountIndex, draft] of form.accounts.entries()) {
    const issue = accountLabelIssue(
      draft,
      ` for property-level account ${accountIndex + 1}`,
    )

    if (issue !== null) return { ok: false, message: issue }

    accounts.push(accountInputFromDraft(draft))
  }

  return {
    ok: true,
    value: {
      name,
      address,
      type: form.type,
      isActive: form.isActive,
      ...(units.length === 0 ? {} : { units }),
      ...(accounts.length === 0 ? {} : { accounts }),
    },
  }
}

export function buildUpdatePropertyPayload(
  form: PropertyEditFormState,
): FormResult<UpdatePropertyRequest> {
  const name = form.name.trim()
  const address = form.address.trim()

  if (name === '') return { ok: false, message: 'Property name is required.' }
  if (address === '') return { ok: false, message: 'Address is required.' }

  return {
    ok: true,
    value: {
      name,
      address,
      type: form.type,
      isActive: form.isActive,
    },
  }
}

export function validateUnitName(value: string): FormResult<string> {
  const name = value.trim()

  return name === ''
    ? { ok: false, message: 'Unit name is required.' }
    : { ok: true, value: name }
}

export function buildAccountRequest(
  propertyId: string,
  unitId: string | null,
  draft: AccountDraft,
): FormResult<CreatePropertyAccountRequest> {
  const label = draft.label.trim()

  if (label === '') return { ok: false, message: 'Account label is required.' }

  return {
    ok: true,
    value: {
      propertyId,
      unitId,
      ...accountInputFromDraft(draft),
    },
  }
}

export function buildAccountChanges(
  unitId: string | null,
  draft: AccountDraft,
): FormResult<UpdatePropertyAccountRequest> {
  const label = draft.label.trim()

  if (label === '') return { ok: false, message: 'Account label is required.' }

  const input = accountInputFromDraft(draft)

  return {
    ok: true,
    value: {
      unitId,
      ...input,
    },
  }
}

export type AccountDetailLine = { label: string; value: string }

/** Only the present optional account details, ready for display. */
export function accountDetailLines(
  account: Pick<
    PropertyAccount,
    'provider' | 'accountNumber' | 'meterNumber' | 'notes'
  >,
): AccountDetailLine[] {
  const candidates: Array<[string, string | null]> = [
    ['Provider', account.provider],
    ['Account number', account.accountNumber],
    ['Meter number', account.meterNumber],
    ['Notes', account.notes],
  ]
  const lines: AccountDetailLine[] = []

  for (const [label, raw] of candidates) {
    const value = raw?.trim() ?? ''

    if (value !== '') lines.push({ label, value })
  }

  return lines
}

/** The register's Units column: unit names, or an em dash when none. */
export function unitsSummary(units: readonly PropertyUnit[]): string {
  return units.length === 0 ? '—' : units.map((unit) => unit.name).join(', ')
}

/** The sidebar's unit count sentence. */
export function unitCountLabel(units: readonly PropertyUnit[]): string {
  return `${units.length} ${units.length === 1 ? 'unit' : 'units'}`
}

export type LesseeDraft = {
  key: string
  fullName: string
  idType: string
  idNumber: string
  contactNumber: string
  previousAddress: string
  leaseStart: string
  leaseEnd: string
}

export function newLesseeDraft(key: string): LesseeDraft {
  return {
    key,
    fullName: '',
    idType: '',
    idNumber: '',
    contactNumber: '',
    previousAddress: '',
    leaseStart: '',
    leaseEnd: '',
  }
}

export function lesseeDraftFromLessee(lessee: PropertyLessee): LesseeDraft {
  return {
    key: lessee.id,
    fullName: lessee.fullName,
    idType: lessee.idType,
    idNumber: lessee.idNumber,
    contactNumber: lessee.contactNumber ?? '',
    previousAddress: lessee.previousAddress ?? '',
    leaseStart: lessee.leaseStart,
    leaseEnd: lessee.leaseEnd ?? '',
  }
}

function buildLesseeFields(draft: LesseeDraft): FormResult<{
  fullName: string
  idType: string
  idNumber: string
  contactNumber: string | null
  previousAddress: string | null
  leaseStart: string
  leaseEnd: string | null
}> {
  const fullName = draft.fullName.trim()
  if (fullName === '') return { ok: false, message: 'Full name is required.' }

  const idType = draft.idType.trim()
  if (idType === '') return { ok: false, message: 'ID type is required.' }

  const idNumber = draft.idNumber.trim()
  if (idNumber === '') return { ok: false, message: 'ID number is required.' }

  const leaseStart = draft.leaseStart.trim()
  const startIssue = calendarDateIssue(leaseStart, { required: true })

  if (startIssue === 'required') {
    return { ok: false, message: 'Lease start date is required.' }
  }
  if (startIssue !== null) {
    return {
      ok: false,
      message: `The lease start date must be a real calendar day in YYYY-MM-DD form (for example ${localDateString()}).`,
    }
  }

  const leaseEnd = draft.leaseEnd.trim()
  const endIssue = calendarDateIssue(leaseEnd, { min: leaseStart })

  if (endIssue === 'before') {
    return {
      ok: false,
      message: `The lease end date must be a real calendar day on or after the lease start date ${leaseStart}, or empty.`,
    }
  }
  if (endIssue !== null) {
    return {
      ok: false,
      message:
        'The lease end date must be a real calendar day in YYYY-MM-DD form, or empty.',
    }
  }

  return {
    ok: true,
    value: {
      fullName,
      idType,
      idNumber,
      contactNumber: trimmedOrNull(draft.contactNumber),
      previousAddress: trimmedOrNull(draft.previousAddress),
      leaseStart,
      leaseEnd: leaseEnd === '' ? null : leaseEnd,
    },
  }
}

export function buildCreateLesseeRequest(
  propertyId: string,
  unitId: string | null,
  draft: LesseeDraft,
): FormResult<CreatePropertyLesseeRequest> {
  const built = buildLesseeFields(draft)

  if (!built.ok) return built

  return {
    ok: true,
    value: {
      propertyId,
      unitId,
      ...built.value,
    },
  }
}

export function buildUpdateLesseeRequest(
  unitId: string | null,
  draft: LesseeDraft,
): FormResult<UpdatePropertyLesseeRequest> {
  const built = buildLesseeFields(draft)

  if (!built.ok) return built

  return {
    ok: true,
    value: {
      unitId,
      ...built.value,
    },
  }
}
