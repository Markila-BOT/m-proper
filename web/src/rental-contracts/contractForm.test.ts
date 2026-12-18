import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CONTRACT_LESSEES_LOAD_FAILURE_MESSAGE,
  contractAddressForTarget,
  contractFieldId,
  contractInputFromForm,
  contractLesseePrefill,
  contractLesseesForTarget,
  contractLesseesNotice,
  contractTargetOptions,
  contractTargetValue,
  emptyContractForm,
  newContractLessee,
  parseContractTargetValue,
  validateContractForm,
} from './contractForm.ts'
import type { ContractFormState } from './contractForm.ts'
import type { Property, PropertyLessee } from '../lib/domain.ts'

const PROPERTY_ID = 'property-one'
const UNIT_ID = 'unit-one'

function property(): Property {
  return {
    id: PROPERTY_ID,
    name: 'Kasunduan',
    address: 'Blk 2 Lot 11 Kasunduan St., Quezon City',
    type: 'residential',
    units: [
      {
        id: UNIT_ID,
        propertyId: PROPERTY_ID,
        name: '3rd Floor',
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
    accounts: [],
    isActive: true,
    createdAt: '2026-11-26T00:00:00.000Z',
  }
}

function form(overrides: Partial<ContractFormState> = {}): ContractFormState {
  return {
    ...emptyContractForm(),
    target: contractTargetValue({ propertyId: PROPERTY_ID, unitId: UNIT_ID }),
    contractAddress: 'Blk 2 Lot 11 Kasunduan St., Quezon City',
    lessor: {
      name: 'Maria Santos',
      idType: 'Passport',
      idNumber: 'P1234567A',
    },
    lessees: [
      {
        key: 'lessee-1',
        name: 'Ada Reyes',
        idType: 'PhilHealth',
        idNumber: '10-251728552-5',
      },
    ],
    yearFrom: '2026',
    yearTo: '2027',
    startMonth: '6',
    endMonth: '12',
    monthlyRentalAmount: '15000.50',
    ...overrides,
  }
}

test('an empty form starts fresh with one blank lessee row', () => {
  const first = emptyContractForm()
  const second = emptyContractForm()

  assert.deepEqual(first.lessor, { name: '', idType: '', idNumber: '' })
  assert.deepEqual(first.lessees, [newContractLessee('lessee-1')])
  assert.equal(first.target, '')
  assert.equal(first.contractAddress, '')
  assert.equal(first.yearFrom, '')
  assert.equal(first.yearTo, '')
  assert.equal(first.startMonth, '')
  assert.equal(first.endMonth, '')
  assert.equal(first.monthlyRentalAmount, '')
  assert.equal(first.arrearsInterestPercent, '3')
  assert.equal(first.escalationPercent, '6')
  assert.equal(first.attorneyFeePercent, '25')

  first.lessees[0].name = 'Ada Reyes'
  assert.equal(second.lessees[0].name, '')
  assert.notEqual(first.lessor, second.lessor)
})

test('target selection values carry the property and optional unit', () => {
  assert.equal(
    contractTargetValue({ propertyId: PROPERTY_ID, unitId: null }),
    `property:${PROPERTY_ID}`,
  )
  assert.equal(
    contractTargetValue({ propertyId: PROPERTY_ID, unitId: UNIT_ID }),
    `unit:${PROPERTY_ID}:${UNIT_ID}`,
  )

  assert.deepEqual(parseContractTargetValue(`property:${PROPERTY_ID}`), {
    propertyId: PROPERTY_ID,
    unitId: null,
  })
  assert.deepEqual(parseContractTargetValue(`unit:${PROPERTY_ID}:${UNIT_ID}`), {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
  })

  for (const invalid of [
    '',
    'property:',
    'unit:',
    `unit:${PROPERTY_ID}`,
    'unit::unit-one',
    `other:${PROPERTY_ID}`,
  ]) {
    assert.equal(parseContractTargetValue(invalid), null, invalid)
  }
})

test('target options list every property and its units', () => {
  assert.deepEqual(contractTargetOptions([property()]), [
    { value: `property:${PROPERTY_ID}`, label: 'Kasunduan — Whole property' },
    { value: `unit:${PROPERTY_ID}:${UNIT_ID}`, label: 'Kasunduan — 3rd Floor' },
  ])
})

test('a target selection prefills its contract address and keeps units optional', () => {
  const properties = [property()]

  assert.equal(
    contractAddressForTarget(`unit:${PROPERTY_ID}:${UNIT_ID}`, properties),
    'Blk 2 Lot 11 Kasunduan St., Quezon City',
  )
  assert.equal(
    contractAddressForTarget(`property:${PROPERTY_ID}`, properties),
    'Blk 2 Lot 11 Kasunduan St., Quezon City',
  )
  assert.equal(contractAddressForTarget('', properties), '')
})

test('the form converts to the contract input without its row keys', () => {
  assert.deepEqual(contractInputFromForm(form()), {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    contractAddress: 'Blk 2 Lot 11 Kasunduan St., Quezon City',
    lessor: {
      name: 'Maria Santos',
      idType: 'Passport',
      idNumber: 'P1234567A',
    },
    lessees: [
      {
        name: 'Ada Reyes',
        idType: 'PhilHealth',
        idNumber: '10-251728552-5',
      },
    ],
    yearFrom: 2026,
    yearTo: 2027,
    startMonth: 6,
    endMonth: 12,
    monthlyRentalAmount: 15000.5,
    arrearsInterestPercent: 3,
    escalationPercent: 6,
    attorneyFeePercent: 25,
  })
})

test('a complete form validates to its owned target', () => {
  const result = validateContractForm(form(), [property()])

  if (!result.ok) assert.fail('expected the complete form to validate')
  assert.equal(result.target.property.id, PROPERTY_ID)
  assert.equal(result.target.unit?.id, UNIT_ID)
  assert.equal(result.value.monthlyRentalAmount, 15000.5)
})

test('a missing target is the first error and maps to the selector', () => {
  const result = validateContractForm(
    form({ target: '', lessor: { name: '', idType: '', idNumber: '' } }),
    [property()],
  )

  if (result.ok) assert.fail('expected the target to be refused')
  assert.equal(Object.keys(result.errors)[0], 'target')
  assert.match(result.errors.target ?? '', /select a property or unit/i)
  assert.match(result.errors['lessor.name'] ?? '', /lessor full name/i)
  assert.equal(result.errors.propertyId, undefined)
})

test('a target that is no longer owned is refused', () => {
  const result = validateContractForm(
    form({ target: `unit:${PROPERTY_ID}:missing` }),
    [property()],
  )

  if (result.ok) assert.fail('expected the stale target to be refused')
  assert.match(result.errors.target ?? '', /no longer available/i)
})

test('invalid terms, month, rent, and later lessee rows keep field-specific errors', () => {
  const result = validateContractForm(
    form({
      lessees: [
        {
          key: 'lessee-1',
          name: 'Ada Reyes',
          idType: 'PhilHealth',
          idNumber: '10-251728552-5',
        },
        { key: 'lessee-2', name: ' ', idType: '', idNumber: '' },
      ],
      yearFrom: '2027',
      yearTo: '2026',
      startMonth: '13',
      monthlyRentalAmount: '15000.123',
    }),
    [property()],
  )

  if (result.ok) assert.fail('expected invalid fields to be refused')
  assert.match(result.errors['lessees.1.name'] ?? '', /lessee 2 full name/i)
  assert.match(result.errors['lessees.1.idType'] ?? '', /lessee 2 id type/i)
  assert.match(result.errors['lessees.1.idNumber'] ?? '', /lessee 2 id number/i)
  assert.match(result.errors.yearTo ?? '', /on or after year from/i)
  assert.match(result.errors.startMonth ?? '', /whole number from 1 to 12/i)
  assert.match(
    result.errors.monthlyRentalAmount ?? '',
    /at most two decimal places/i,
  )
})

test('the contract address, end month, and percentages are validated by field', () => {
  const result = validateContractForm(
    form({
      contractAddress: '   ',
      endMonth: '13',
      arrearsInterestPercent: '100.01',
      escalationPercent: '3.333',
      attorneyFeePercent: '-1',
    }),
    [property()],
  )

  if (result.ok) assert.fail('expected the new fields to be refused')
  assert.match(
    result.errors.contractAddress ?? '',
    /contract address is required/i,
  )
  assert.match(
    result.errors.endMonth ?? '',
    /end month must be a whole number/i,
  )
  assert.match(
    result.errors.arrearsInterestPercent ?? '',
    /percentage from 0 to 100/i,
  )
  assert.match(
    result.errors.escalationPercent ?? '',
    /at most two decimal places/i,
  )
  assert.match(
    result.errors.attorneyFeePercent ?? '',
    /percentage from 0 to 100/i,
  )
})

test('validation reads the form without changing it', () => {
  const current = form()
  const before = structuredClone(current)

  validateContractForm(current, [property()])

  assert.deepEqual(current, before)
})

test('field keys map to stable input ids for focus', () => {
  assert.equal(contractFieldId('target'), 'contract-target')
  assert.equal(contractFieldId('contractAddress'), 'contract-address')
  assert.equal(contractFieldId('lessor.name'), 'contract-lessor-name')
  assert.equal(contractFieldId('lessees.1.idType'), 'contract-lessee-1-id-type')
  assert.equal(contractFieldId('endMonth'), 'contract-end-month')
  assert.equal(
    contractFieldId('monthlyRentalAmount'),
    'contract-monthly-rental-amount',
  )
  assert.equal(
    contractFieldId('arrearsInterestPercent'),
    'contract-arrears-interest-percent',
  )
  assert.equal(
    contractFieldId('escalationPercent'),
    'contract-escalation-percent',
  )
  assert.equal(
    contractFieldId('attorneyFeePercent'),
    'contract-attorney-fee-percent',
  )
  assert.equal(contractFieldId('unknown'), 'contract-form')
})

const CONTRACT_TODAY = '2026-06-15'
const PROPERTY_TARGET = `property:${PROPERTY_ID}`
const UNIT_TARGET = `unit:${PROPERTY_ID}:${UNIT_ID}`

function savedLessee(overrides: Partial<PropertyLessee> = {}): PropertyLessee {
  return {
    id: 'lessee-one',
    propertyId: PROPERTY_ID,
    unitId: null,
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '+63 917 555 0100',
    previousAddress: '12 Old Road',
    leaseStart: '2026-01-01',
    leaseEnd: null,
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
    ...overrides,
  }
}

const savedLessees = [
  savedLessee({ id: 'property-current', fullName: 'Ada Reyes' }),
  savedLessee({
    id: 'property-current-ending-today',
    fullName: 'Ben Cruz',
    leaseEnd: CONTRACT_TODAY,
  }),
  savedLessee({
    id: 'property-past',
    fullName: 'Past Lessee',
    leaseEnd: '2026-06-14',
  }),
  savedLessee({
    id: 'property-future',
    fullName: 'Future Lessee',
    leaseStart: '2026-06-16',
  }),
  savedLessee({
    id: 'unit-current',
    unitId: UNIT_ID,
    fullName: 'Unit Lessee',
    idType: 'Driver License',
    idNumber: 'D-9',
  }),
  savedLessee({
    id: 'other-property-current',
    propertyId: 'property-two',
    fullName: 'Other Property Lessee',
  }),
]

// Prefill selects the exact target scope (property-level vs one unit), keeps
// only current leases under the local today, and maps identity fields only.

test('prefill selects only current lessees for the exact property or unit scope', () => {
  assert.deepEqual(
    contractLesseesForTarget(PROPERTY_TARGET, savedLessees, CONTRACT_TODAY).map(
      (lessee) => lessee.id,
    ),
    ['property-current', 'property-current-ending-today'],
  )
  assert.deepEqual(
    contractLesseesForTarget(UNIT_TARGET, savedLessees, CONTRACT_TODAY).map(
      (lessee) => lessee.id,
    ),
    ['unit-current'],
  )
  assert.deepEqual(
    contractLesseesForTarget('', savedLessees, CONTRACT_TODAY),
    [],
  )
})

test('a lease ending today is preloaded while past and future leases are excluded', () => {
  const targeted = contractLesseePrefill(
    PROPERTY_TARGET,
    savedLessees,
    CONTRACT_TODAY,
    (index) => `key-${index + 1}`,
  )

  assert.deepEqual(targeted, [
    {
      key: 'key-1',
      name: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
    },
    {
      key: 'key-2',
      name: 'Ben Cruz',
      idType: 'Passport',
      idNumber: 'P1234567A',
    },
  ])
})

test('prefill maps multiple current lessees without contact or previous address', () => {
  const rows = contractLesseePrefill(
    PROPERTY_TARGET,
    [
      savedLessee({
        id: 'one',
        fullName: 'Ada Reyes',
        idType: 'Passport',
        idNumber: 'P1234567A',
        contactNumber: '+63 917 555 0100',
        previousAddress: '12 Old Road',
      }),
      savedLessee({
        id: 'two',
        fullName: 'Ben Cruz',
        idType: 'Driver License',
        idNumber: 'D-9',
        contactNumber: '+63 917 555 0101',
        previousAddress: '5 New St',
      }),
    ],
    CONTRACT_TODAY,
    (index) => `key-${index + 1}`,
  )

  assert.deepEqual(rows, [
    {
      key: 'key-1',
      name: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
    },
    {
      key: 'key-2',
      name: 'Ben Cruz',
      idType: 'Driver License',
      idNumber: 'D-9',
    },
  ])
  for (const row of rows) {
    assert.deepEqual(Object.keys(row).sort(), [
      'idNumber',
      'idType',
      'key',
      'name',
    ])
  }
  const serialized = JSON.stringify(rows)
  assert.doesNotMatch(serialized, /917 555 0100|917 555 0101/)
  assert.doesNotMatch(serialized, /Old Road|New St/)
})

test('a target with no current lessee preloads one blank Lessee row', () => {
  assert.deepEqual(
    contractLesseePrefill(
      UNIT_TARGET,
      [savedLessee({ unitId: UNIT_ID, leaseEnd: '2026-06-14' })],
      CONTRACT_TODAY,
      () => 'lessee-blank',
    ),
    [newContractLessee('lessee-blank')],
  )
})

test('switching the target returns only the newly selected target lessees', () => {
  const propertyRows = contractLesseePrefill(
    PROPERTY_TARGET,
    savedLessees,
    CONTRACT_TODAY,
    (index) => `property-${index + 1}`,
  )
  const unitRows = contractLesseePrefill(
    UNIT_TARGET,
    savedLessees,
    CONTRACT_TODAY,
    (index) => `unit-${index + 1}`,
  )

  assert.deepEqual(
    propertyRows?.map((row) => row.name),
    ['Ada Reyes', 'Ben Cruz'],
  )
  assert.deepEqual(
    unitRows?.map((row) => row.name),
    ['Unit Lessee'],
  )
  assert.equal(
    contractLesseePrefill(UNIT_TARGET, undefined, CONTRACT_TODAY, () => 'k'),
    null,
  )
})

test('a failed lessee fetch yields a notice without blocking manual lessee entry', () => {
  assert.match(CONTRACT_LESSEES_LOAD_FAILURE_MESSAGE, /could not be loaded/i)
  assert.match(CONTRACT_LESSEES_LOAD_FAILURE_MESSAGE, /manually/i)
  assert.equal(
    contractLesseesNotice({
      error: new Error('offline'),
      loading: false,
    }),
    CONTRACT_LESSEES_LOAD_FAILURE_MESSAGE,
  )
  assert.equal(contractLesseesNotice({ error: null, loading: false }), null)
  assert.equal(
    contractLesseesNotice({ error: new Error('offline'), loading: true }),
    null,
  )

  const prefill = contractLesseePrefill(
    UNIT_TARGET,
    undefined,
    CONTRACT_TODAY,
    () => 'manual-blank',
  )
  assert.deepEqual(prefill ?? [newContractLessee('manual-blank')], [
    newContractLessee('manual-blank'),
  ])
  assert.equal(prefill, null)
})

test('prefilled rows convert to contract input without extra saved fields or storage', () => {
  const rows = contractLesseePrefill(
    UNIT_TARGET,
    savedLessees,
    CONTRACT_TODAY,
    (index) => `key-${index + 1}`,
  )

  assert.ok(rows !== null)
  const contractForm = form({ lessees: rows })
  const input = contractInputFromForm(contractForm)

  assert.deepEqual(input.lessees, [
    { name: 'Unit Lessee', idType: 'Driver License', idNumber: 'D-9' },
  ])
  assert.doesNotMatch(JSON.stringify(input), /contactNumber|previousAddress/)
})
