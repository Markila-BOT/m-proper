import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  accountDetailLines,
  accountInputFromDraft,
  buildAccountChanges,
  buildAccountRequest,
  buildCreateLesseeRequest,
  buildCreatePropertyPayload,
  buildUpdateLesseeRequest,
  buildUpdatePropertyPayload,
  editFormFromProperty,
  emptyCreatePropertyForm,
  lesseeDraftFromLessee,
  newAccountDraft,
  newLesseeDraft,
  newUnitDraft,
  unitCountLabel,
  unitsSummary,
  validateUnitName,
} from './propertyForm.ts'
import type {
  Property,
  PropertyAccount,
  PropertyLessee,
  PropertyUnit,
} from '../lib/domain.ts'

const PROPERTY_ID = 'property-one'
const UNIT_ID = 'unit-one'

function property(): Property {
  return {
    id: PROPERTY_ID,
    name: 'Riverside Duplex',
    address: '12 River Road',
    type: 'residential',
    units: [
      {
        id: UNIT_ID,
        propertyId: PROPERTY_ID,
        name: 'Unit 1',
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
    accounts: [],
    isActive: true,
    createdAt: '2026-11-26T00:00:00.000Z',
  }
}

function account(overrides: Partial<PropertyAccount> = {}): PropertyAccount {
  return {
    id: 'account-one',
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
    label: 'Water',
    provider: 'Maynilad',
    accountNumber: '68544368',
    meterNumber: 'AJP-15',
    notes: 'beside the gate',
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
    ...overrides,
  }
}

test('an empty create form has no units or accounts and is active', () => {
  assert.deepEqual(emptyCreatePropertyForm(), {
    name: '',
    address: '',
    type: 'residential',
    isActive: true,
    units: [],
    accounts: [],
  })
})

test('blank unit and account drafts start empty', () => {
  assert.deepEqual(newUnitDraft('unit-key'), {
    key: 'unit-key',
    name: '',
    accounts: [],
  })
  assert.deepEqual(newAccountDraft('account-key'), {
    key: 'account-key',
    label: '',
    provider: '',
    accountNumber: '',
    meterNumber: '',
    notes: '',
  })
})

test('builds a create payload with nested unit accounts and property-level accounts', () => {
  const result = buildCreatePropertyPayload({
    name: '  Riverside Duplex  ',
    address: ' 12 River Road ',
    type: 'residential',
    isActive: false,
    units: [
      {
        key: 'u1',
        name: ' Unit 1 ',
        accounts: [
          {
            key: 'a1',
            label: ' Water ',
            provider: ' Maynilad ',
            accountNumber: ' 68544368 ',
            meterNumber: '   ',
            notes: '  ',
          },
        ],
      },
      { key: 'u2', name: 'Unit 2', accounts: [] },
    ],
    accounts: [
      {
        key: 'a2',
        label: ' Electricity ',
        provider: ' Meralco ',
        accountNumber: '',
        meterNumber: '',
        notes: ' main ',
      },
    ],
  })

  assert.deepEqual(result, {
    ok: true,
    value: {
      name: 'Riverside Duplex',
      address: '12 River Road',
      type: 'residential',
      isActive: false,
      units: [
        {
          name: 'Unit 1',
          accounts: [
            {
              label: 'Water',
              provider: 'Maynilad',
              accountNumber: '68544368',
              meterNumber: null,
              notes: null,
            },
          ],
        },
        { name: 'Unit 2' },
      ],
      accounts: [
        {
          label: 'Electricity',
          provider: 'Meralco',
          accountNumber: null,
          meterNumber: null,
          notes: 'main',
        },
      ],
    },
  })
})

test('omits empty units and accounts arrays from a simple property payload', () => {
  const result = buildCreatePropertyPayload({
    ...emptyCreatePropertyForm(),
    name: 'Lot',
    address: '1 Main St',
    type: 'lot',
  })

  assert.deepEqual(result, {
    ok: true,
    value: {
      name: 'Lot',
      address: '1 Main St',
      type: 'lot',
      isActive: true,
    },
  })
})

for (const field of ['name', 'address'] as const) {
  test(`rejects a blank create ${field}`, () => {
    const result = buildCreatePropertyPayload({
      ...emptyCreatePropertyForm(),
      name: field === 'name' ? '   ' : 'One',
      address: field === 'address' ? '  ' : '1 Main St',
    })

    assert.equal(result.ok, false)
    if (!result.ok) assert.match(result.message, new RegExp(field, 'i'))
  })
}

test('rejects a blank unit name', () => {
  const result = buildCreatePropertyPayload({
    ...emptyCreatePropertyForm(),
    name: 'One',
    address: '1 Main St',
    units: [newUnitDraft('u1')],
  })

  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.message, /unit name is required/i)
})

test('rejects duplicate unit names ignoring case', () => {
  const result = buildCreatePropertyPayload({
    ...emptyCreatePropertyForm(),
    name: 'One',
    address: '1 Main St',
    units: [
      { key: 'u1', name: 'Unit 1', accounts: [] },
      { key: 'u2', name: '  unit 1 ', accounts: [] },
    ],
  })

  assert.equal(result.ok, false)
  if (!result.ok) assert.match(result.message, /unique/i)
})

test('rejects a blank nested or property-level account label', () => {
  const nested = buildCreatePropertyPayload({
    ...emptyCreatePropertyForm(),
    name: 'One',
    address: '1 Main St',
    units: [
      {
        key: 'u1',
        name: 'Unit 1',
        accounts: [newAccountDraft('a1')],
      },
    ],
  })
  const topLevel = buildCreatePropertyPayload({
    ...emptyCreatePropertyForm(),
    name: 'One',
    address: '1 Main St',
    accounts: [newAccountDraft('a2')],
  })

  assert.equal(nested.ok, false)
  if (!nested.ok) assert.match(nested.message, /account label is required/i)
  assert.equal(topLevel.ok, false)
  if (!topLevel.ok) assert.match(topLevel.message, /account label is required/i)
})

test('builds a minimal edit form and validates an update payload', () => {
  const form = editFormFromProperty(property())
  assert.deepEqual(form, {
    name: 'Riverside Duplex',
    address: '12 River Road',
    type: 'residential',
    isActive: true,
  })
  assert.deepEqual(
    buildUpdatePropertyPayload({
      name: '  New Name ',
      address: ' New Address ',
      type: 'commercial',
      isActive: false,
    }),
    {
      ok: true,
      value: {
        name: 'New Name',
        address: 'New Address',
        type: 'commercial',
        isActive: false,
      },
    },
  )
  const invalid = buildUpdatePropertyPayload({
    ...form,
    type: 'lot',
    name: '  ',
  })
  assert.equal(invalid.ok, false)
})

test('turns account drafts into trimmed inputs with null blanks', () => {
  assert.deepEqual(
    accountInputFromDraft({
      key: 'a1',
      label: ' Water ',
      provider: '  ',
      accountNumber: ' 68544368 ',
      meterNumber: '',
      notes: '  ',
    }),
    {
      label: 'Water',
      provider: null,
      accountNumber: '68544368',
      meterNumber: null,
      notes: null,
    },
  )

  const create = buildAccountRequest(PROPERTY_ID, UNIT_ID, {
    key: 'a1',
    label: ' Water ',
    provider: ' Maynilad ',
    accountNumber: '',
    meterNumber: '  ',
    notes: ' gate ',
  })
  assert.deepEqual(create, {
    ok: true,
    value: {
      propertyId: PROPERTY_ID,
      unitId: UNIT_ID,
      label: 'Water',
      provider: 'Maynilad',
      accountNumber: null,
      meterNumber: null,
      notes: 'gate',
    },
  })

  const changes = buildAccountChanges(null, {
    key: 'a1',
    label: ' Electricity ',
    provider: '',
    accountNumber: ' 1234 ',
    meterNumber: '',
    notes: '',
  })
  assert.deepEqual(changes, {
    ok: true,
    value: {
      unitId: null,
      label: 'Electricity',
      provider: null,
      accountNumber: '1234',
      meterNumber: null,
      notes: null,
    },
  })

  const invalid = buildAccountRequest(PROPERTY_ID, null, {
    ...newAccountDraft('a2'),
    label: '   ',
  })
  assert.equal(invalid.ok, false)
  if (!invalid.ok) assert.match(invalid.message, /account label is required/i)
})

test('validates unit names for add and rename actions', () => {
  assert.deepEqual(validateUnitName('  Ground Floor  '), {
    ok: true,
    value: 'Ground Floor',
  })
  const blank = validateUnitName('   ')
  assert.equal(blank.ok, false)
  if (!blank.ok) assert.match(blank.message, /unit name is required/i)
})

test('omits blank optional account details from display lines', () => {
  assert.deepEqual(accountDetailLines(account()), [
    { label: 'Provider', value: 'Maynilad' },
    { label: 'Account number', value: '68544368' },
    { label: 'Meter number', value: 'AJP-15' },
    { label: 'Notes', value: 'beside the gate' },
  ])
  assert.deepEqual(
    accountDetailLines(
      account({
        provider: null,
        accountNumber: '   ',
        meterNumber: null,
        notes: '',
      }),
    ),
    [],
  )
})

test('renders honest unit labels and counts', () => {
  const units: PropertyUnit[] = [
    {
      id: 'u1',
      propertyId: PROPERTY_ID,
      name: 'Unit 1',
      createdAt: '2026-11-26T00:00:00.000Z',
      updatedAt: '2026-11-26T00:00:00.000Z',
    },
    {
      id: 'u2',
      propertyId: PROPERTY_ID,
      name: 'Unit 2',
      createdAt: '2026-11-26T00:00:00.000Z',
      updatedAt: '2026-11-26T00:00:00.000Z',
    },
  ]

  assert.equal(unitsSummary([]), '—')
  assert.equal(unitsSummary(units), 'Unit 1, Unit 2')
  assert.equal(unitCountLabel([]), '0 units')
  assert.equal(unitCountLabel(units.slice(0, 1)), '1 unit')
  assert.equal(unitCountLabel(units), '2 units')
})

function lessee(overrides: Partial<PropertyLessee> = {}): PropertyLessee {
  return {
    id: 'lessee-one',
    propertyId: PROPERTY_ID,
    unitId: UNIT_ID,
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

test('blank lessee drafts start empty and map an existing lessee into draft fields', () => {
  assert.deepEqual(newLesseeDraft('lessee-key'), {
    key: 'lessee-key',
    fullName: '',
    idType: '',
    idNumber: '',
    contactNumber: '',
    previousAddress: '',
    leaseStart: '',
    leaseEnd: '',
  })
  assert.deepEqual(
    lesseeDraftFromLessee(
      lessee({ contactNumber: null, previousAddress: null, leaseEnd: null }),
    ),
    {
      key: 'lessee-one',
      fullName: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: '',
      previousAddress: '',
      leaseStart: '2026-01-01',
      leaseEnd: '',
    },
  )
})

test('builds a create lessee request with trimmed fields and null blanks', () => {
  assert.deepEqual(
    buildCreateLesseeRequest(PROPERTY_ID, UNIT_ID, {
      key: 'new-lessee',
      fullName: ' Ada Reyes ',
      idType: ' Passport ',
      idNumber: ' P1234567A ',
      contactNumber: ' +63 917 555 0100 ',
      previousAddress: '   ',
      leaseStart: ' 2026-01-01 ',
      leaseEnd: ' 2026-12-31 ',
    }),
    {
      ok: true,
      value: {
        propertyId: PROPERTY_ID,
        unitId: UNIT_ID,
        fullName: 'Ada Reyes',
        idType: 'Passport',
        idNumber: 'P1234567A',
        contactNumber: '+63 917 555 0100',
        previousAddress: null,
        leaseStart: '2026-01-01',
        leaseEnd: '2026-12-31',
      },
    },
  )

  const propertyLevel = buildCreateLesseeRequest(PROPERTY_ID, null, {
    key: 'new-lessee',
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '  ',
    previousAddress: '',
    leaseStart: '2026-01-01',
    leaseEnd: '   ',
  })
  assert.deepEqual(propertyLevel, {
    ok: true,
    value: {
      propertyId: PROPERTY_ID,
      unitId: null,
      fullName: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: null,
      previousAddress: null,
      leaseStart: '2026-01-01',
      leaseEnd: null,
    },
  })
})

function assertFormRejected(
  result:
    | ReturnType<typeof buildCreateLesseeRequest>
    | ReturnType<typeof buildUpdateLesseeRequest>,
  pattern: RegExp,
) {
  if (result.ok) {
    assert.fail('expected the lessee form validation to reject')
  }
  assert.match(result.message, pattern)
}

test('rejects unusable lessee form fields and lease periods', () => {
  const base = {
    key: 'new-lessee',
    fullName: 'Ada Reyes',
    idType: 'Passport',
    idNumber: 'P1234567A',
    contactNumber: '',
    previousAddress: '',
    leaseStart: '2026-05-01',
    leaseEnd: '',
  }

  for (const [field, pattern] of [
    ['fullName', /full name is required/i],
    ['idType', /id type is required/i],
    ['idNumber', /id number is required/i],
  ] as const) {
    assertFormRejected(
      buildCreateLesseeRequest(PROPERTY_ID, null, {
        ...base,
        [field]: '   ',
      }),
      pattern,
    )
  }

  for (const leaseStart of ['', '   ', '2026-02-30', '15/02/2026']) {
    assertFormRejected(
      buildCreateLesseeRequest(PROPERTY_ID, null, { ...base, leaseStart }),
      /lease start date/i,
    )
  }

  for (const leaseEnd of ['2026-02-30', '15/02/2026']) {
    assertFormRejected(
      buildCreateLesseeRequest(PROPERTY_ID, null, { ...base, leaseEnd }),
      /lease end date/i,
    )
  }

  assertFormRejected(
    buildCreateLesseeRequest(PROPERTY_ID, null, {
      ...base,
      leaseStart: '2026-05-01',
      leaseEnd: '2026-04-30',
    }),
    /lease end date.*on or after/i,
  )
})

test('builds a lessee update request with trimmed fields, cleared blanks, and scope', () => {
  assert.deepEqual(
    buildUpdateLesseeRequest(UNIT_ID, {
      key: 'lessee-one',
      fullName: ' Ada Reyes-Lim ',
      idType: ' Driver ',
      idNumber: ' D-9 ',
      contactNumber: '   ',
      previousAddress: ' 5 New St ',
      leaseStart: '2026-02-01',
      leaseEnd: '   ',
    }),
    {
      ok: true,
      value: {
        unitId: UNIT_ID,
        fullName: 'Ada Reyes-Lim',
        idType: 'Driver',
        idNumber: 'D-9',
        contactNumber: null,
        previousAddress: '5 New St',
        leaseStart: '2026-02-01',
        leaseEnd: null,
      },
    },
  )

  assertFormRejected(
    buildUpdateLesseeRequest(null, {
      key: 'lessee-one',
      fullName: 'Ada Reyes',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: '',
      previousAddress: '',
      leaseStart: '2026-05-01',
      leaseEnd: '2026-04-30',
    }),
    /lease end date.*on or after/i,
  )
})
