import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CONTRACT_PERCENT_DEFAULTS,
  MONTH_LABELS,
  contractDerivedValues,
  contractTemplateData,
  findContractTarget,
  validateRentalContract,
} from './contract.ts'
import type { Party, RentalContractInput } from './contract.ts'
import type { Property } from '../lib/domain.ts'

const PROPERTY_ID = 'property-one'
const UNIT_ID = 'unit-one'
const OTHER_UNIT_ID = 'unit-two'

function party(overrides: Partial<Party> = {}): Party {
  return {
    name: 'Maria Santos',
    idType: 'Passport',
    idNumber: 'P1234567A',
    ...overrides,
  }
}

function property(): Property {
  return {
    id: PROPERTY_ID,
    name: 'Kasunduan 3rd Floor',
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
      {
        id: OTHER_UNIT_ID,
        propertyId: PROPERTY_ID,
        name: '2nd Floor',
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
    accounts: [],
    isActive: true,
    createdAt: '2026-11-26T00:00:00.000Z',
  }
}

function input(
  overrides: Partial<RentalContractInput> = {},
): RentalContractInput {
  return {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    contractAddress: 'Blk 2 Lot 11 Kasunduan St., Quezon City',
    lessor: party(),
    lessees: [party({ name: 'Ada Reyes', idNumber: 'P7654321B' })],
    yearFrom: 2026,
    yearTo: 2027,
    startMonth: 6,
    endMonth: 12,
    monthlyRentalAmount: 15000,
    ...CONTRACT_PERCENT_DEFAULTS,
    ...overrides,
  }
}

function errorsFor(overrides: Partial<RentalContractInput>) {
  const result = validateRentalContract(input(overrides))

  if (result.ok) assert.fail('expected the contract fields to be rejected')

  return result.errors
}

test('a complete contract is accepted with trimmed party and target fields', () => {
  const result = validateRentalContract(
    input({
      propertyId: ` ${PROPERTY_ID} `,
      unitId: ` ${UNIT_ID} `,
      lessor: {
        name: '  Maria Santos ',
        idType: ' Passport ',
        idNumber: ' P1234567A ',
      },
      lessees: [
        party({
          name: ' Ada Reyes ',
          idType: ' PhilHealth ',
          idNumber: ' 10-251728552-5 ',
        }),
        party({
          name: ' Ben Cruz ',
          idType: ' Driver ',
          idNumber: ' D-9 ',
        }),
      ],
    }),
  )

  assert.deepEqual(result, {
    ok: true,
    value: {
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
        { name: 'Ben Cruz', idType: 'Driver', idNumber: 'D-9' },
      ],
      yearFrom: 2026,
      yearTo: 2027,
      startMonth: 6,
      endMonth: 12,
      monthlyRentalAmount: 15000,
      ...CONTRACT_PERCENT_DEFAULTS,
    },
  })
})

test('a blank unit id means the whole property is the target', () => {
  const result = validateRentalContract(input({ unitId: '   ' }))

  if (!result.ok) assert.fail('expected the unit target to be valid')
  assert.equal(result.value.unitId, null)
})

test('the contract address is required and trimmed', () => {
  const errors = errorsFor({ contractAddress: '   ' })

  assert.match(errors.contractAddress ?? '', /contract address is required/i)

  const result = validateRentalContract(
    input({ contractAddress: ' 1 Override Street, Quezon City ' }),
  )

  if (!result.ok) assert.fail('expected the overridden address to be valid')
  assert.equal(result.value.contractAddress, '1 Override Street, Quezon City')
})

test('the target property is required', () => {
  const errors = errorsFor({ propertyId: '   ' })

  assert.match(errors.propertyId ?? '', /target property is required/i)
})

test('blank lessor fields are rejected by field', () => {
  const errors = errorsFor({
    lessor: { name: '  ', idType: ' ', idNumber: '\t' },
  })

  assert.match(errors['lessor.name'] ?? '', /lessor full name is required/i)
  assert.match(errors['lessor.idType'] ?? '', /lessor id type is required/i)
  assert.match(errors['lessor.idNumber'] ?? '', /lessor id number is required/i)
})

test('at least one lessee is required', () => {
  const errors = errorsFor({ lessees: [] })

  assert.match(errors.lessees ?? '', /at least one lessee is required/i)
})

test('every lessee row requires a name, id type, and id number', () => {
  const errors = errorsFor({
    lessees: [
      party({ name: 'Ada Reyes' }),
      { name: '  ', idType: '', idNumber: ' ' },
    ],
  })

  assert.equal(errors['lessees.0.name'], undefined)
  assert.match(
    errors['lessees.1.name'] ?? '',
    /lessee 2 full name is required/i,
  )
  assert.match(
    errors['lessees.1.idType'] ?? '',
    /lessee 2 id type is required/i,
  )
  assert.match(
    errors['lessees.1.idNumber'] ?? '',
    /lessee 2 id number is required/i,
  )
})

test('both contract years must be four-digit years within 1900 to 9999', () => {
  for (const yearFrom of [202, 20260, 1899, 10000, 2026.5, Number.NaN]) {
    const errors = errorsFor({ yearFrom })

    assert.match(
      errors.yearFrom ?? '',
      /contract year from must be a four-digit year/i,
    )
  }

  for (const yearTo of [202, 20260, 1899, 10000, 2027.5, Number.NaN]) {
    const errors = errorsFor({ yearTo })

    assert.match(
      errors.yearTo ?? '',
      /contract year to must be a four-digit year/i,
    )
  }

  assert.deepEqual(
    validateRentalContract(input({ yearFrom: 1900, yearTo: 9999 })).ok,
    true,
  )
})

test('the end year cannot be earlier than the start year', () => {
  const errors = errorsFor({ yearFrom: 2027, yearTo: 2026 })

  assert.match(
    errors.yearTo ?? '',
    /contract year to must be on or after year from/i,
  )
})

test('the start month must be a whole month from 1 to 12', () => {
  assert.deepEqual(
    validateRentalContract(input({ startMonth: 1 })).ok,
    true,
    'January is a valid month',
  )
  assert.deepEqual(
    validateRentalContract(input({ startMonth: 12 })).ok,
    true,
    'December is a valid month',
  )

  for (const startMonth of [0, 13, 6.5, Number.NaN]) {
    const errors = errorsFor({ startMonth })

    assert.match(
      errors.startMonth ?? '',
      /start month must be a whole number from 1 to 12/i,
    )
  }
})

test('the end month must be a whole month from 1 to 12', () => {
  assert.equal(validateRentalContract(input({ endMonth: 1 })).ok, true)
  assert.equal(validateRentalContract(input({ endMonth: 12 })).ok, true)

  for (const endMonth of [0, 13, 6.5, Number.NaN]) {
    const errors = errorsFor({ endMonth })

    assert.match(
      errors.endMonth ?? '',
      /end month must be a whole number from 1 to 12/i,
    )
  }
})

test('percentages must be from 0 to 100 with at most two decimals', () => {
  for (const field of [
    'arrearsInterestPercent',
    'escalationPercent',
    'attorneyFeePercent',
  ] as const) {
    for (const value of [-0.01, 100.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      const errors = errorsFor({ [field]: value })

      assert.match(
        errors[field] ?? '',
        /must be a percentage from 0 to 100/i,
        `${field} accepted ${value}`,
      )
    }

    for (const value of [0.001, 3.333]) {
      const errors = errorsFor({ [field]: value })

      assert.match(errors[field] ?? '', /must have at most two decimal places/i)
    }

    for (const value of [0, 3.25, 100]) {
      assert.equal(
        validateRentalContract(input({ [field]: value })).ok,
        true,
        `${field} accepted ${value}`,
      )
    }
  }
})

test('derived values follow the rent, percentages, and contract start', () => {
  assert.deepEqual(
    contractDerivedValues(
      input({
        monthlyRentalAmount: 15000,
        arrearsInterestPercent: 4,
        escalationPercent: 5,
        attorneyFeePercent: 20,
        startMonth: 1,
        yearFrom: 2026,
      }),
    ),
    {
      depositAmount: 30000,
      escalationAmount: 750,
      escalationStartMonth: 2,
      escalationStartYear: 2026,
      attorneyFeeMinimum: 15000,
    },
  )
})

test('escalation starts in January of the next year after a December start', () => {
  assert.deepEqual(
    contractDerivedValues(
      input({ startMonth: 12, yearFrom: 2026, escalationPercent: 6 }),
    ),
    {
      depositAmount: 30000,
      escalationAmount: 900,
      escalationStartMonth: 1,
      escalationStartYear: 2027,
      attorneyFeeMinimum: 15000,
    },
  )
})

test('the default percentages are arrears 3, escalation 6, attorney 25', () => {
  assert.deepEqual(CONTRACT_PERCENT_DEFAULTS, {
    arrearsInterestPercent: 3,
    escalationPercent: 6,
    attorneyFeePercent: 25,
  })
})

test('the monthly amount must be positive with at most two decimals', () => {
  for (const monthlyRentalAmount of [0, -1, Number.NaN]) {
    const errors = errorsFor({ monthlyRentalAmount })

    assert.match(
      errors.monthlyRentalAmount ?? '',
      /monthly rental amount must be greater than zero/i,
    )
  }

  for (const monthlyRentalAmount of [15000.123, 0.001]) {
    const errors = errorsFor({ monthlyRentalAmount })

    assert.match(
      errors.monthlyRentalAmount ?? '',
      /monthly rental amount must have at most two decimal places/i,
    )
  }

  for (const monthlyRentalAmount of [0.01, 15000.5, 15000]) {
    assert.equal(
      validateRentalContract(input({ monthlyRentalAmount })).ok,
      true,
      `${monthlyRentalAmount} is a valid amount`,
    )
  }
})

test('findContractTarget returns the selected owned property and optional unit', () => {
  const properties = [property()]

  const unitTarget = findContractTarget(properties, {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
  })
  const propertyTarget = findContractTarget(properties, {
    propertyId: ` ${PROPERTY_ID} `,
    unitId: null,
  })

  assert.notEqual(unitTarget, null)
  assert.notEqual(propertyTarget, null)
  if (unitTarget === null || propertyTarget === null) return

  assert.equal(unitTarget.property.id, PROPERTY_ID)
  assert.equal(unitTarget.unit?.id, UNIT_ID)
  assert.equal(propertyTarget.property.id, PROPERTY_ID)
  assert.equal(propertyTarget.unit, null)
})

test('findContractTarget refuses unknown or mismatched targets', () => {
  const properties = [property()]

  assert.equal(
    findContractTarget(properties, { propertyId: 'missing', unitId: null }),
    null,
  )
  assert.equal(
    findContractTarget(properties, { propertyId: '   ', unitId: UNIT_ID }),
    null,
  )
  assert.equal(
    findContractTarget(properties, { propertyId: PROPERTY_ID, unitId: 'nope' }),
    null,
  )
  assert.equal(
    findContractTarget(properties, {
      propertyId: 'other-property',
      unitId: UNIT_ID,
    }),
    null,
  )
})

test('contractTemplateData maps the target and trimmed party details', () => {
  const target = findContractTarget([property()], {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
  })

  assert.notEqual(target, null)
  if (target === null) return

  const data = contractTemplateData(
    target,
    input({
      lessor: party({ name: '  Maria Santos ' }),
      lessees: [party({ name: ' Ada Reyes ', idNumber: ' 10-251728552-5 ' })],
    }),
  )

  assert.deepEqual(data, {
    property: {
      name: 'Kasunduan 3rd Floor',
      address: 'Blk 2 Lot 11 Kasunduan St., Quezon City',
      unit: '3rd Floor',
    },
    lessor: {
      name: 'Maria Santos',
      idType: 'Passport',
      idNumber: 'P1234567A',
    },
    lessees: [
      {
        name: 'Ada Reyes',
        idType: 'Passport',
        idNumber: '10-251728552-5',
      },
    ],
    yearFrom: 2026,
    yearTo: 2027,
    startMonth: 6,
    endMonth: 12,
    monthlyRentalAmount: 15000,
    ...CONTRACT_PERCENT_DEFAULTS,
    depositAmount: 30000,
    escalationAmount: 900,
    escalationStartMonth: 7,
    escalationStartYear: 2026,
    attorneyFeeMinimum: 15000,
  })
})

test('contractTemplateData uses the editable contract address override', () => {
  const target = findContractTarget([property()], {
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
  })

  assert.notEqual(target, null)
  if (target === null) return

  const data = contractTemplateData(
    target,
    input({ contractAddress: ' 1 Override Street, Quezon City ' }),
  )

  assert.equal(data.property.address, '1 Override Street, Quezon City')
  assert.equal(data.property.name, 'Kasunduan 3rd Floor')
  assert.equal(data.property.unit, '3rd Floor')
})

test('contractTemplateData leaves the unit empty for a whole-property target', () => {
  const target = findContractTarget([property()], {
    propertyId: PROPERTY_ID,
    unitId: null,
  })

  assert.notEqual(target, null)
  if (target === null) return

  assert.equal(
    contractTemplateData(target, input({ unitId: null })).property.unit,
    '',
  )
})

test('month labels run from January to December', () => {
  assert.deepEqual(MONTH_LABELS, [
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
  ])
})
