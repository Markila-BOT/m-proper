import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'

import {
  contractFilenameSlug,
  contractPdfFilename,
  downloadRentalContractPdf,
  generateRentalContractPdf,
} from './contractPdf.ts'
import { findContractTarget } from './contract.ts'
import type { ContractTarget, RentalContractInput } from './contract.ts'
import { templateSource } from './template.ts'
import type { Property } from '../lib/domain.ts'

const PROPERTY_ID = 'property-one'
const UNIT_ID = 'unit-one'

function property(overrides: Partial<Property> = {}): Property {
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
    ...overrides,
  }
}

function input(
  overrides: Partial<RentalContractInput> = {},
): RentalContractInput {
  return {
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
    arrearsInterestPercent: 3,
    escalationPercent: 6,
    attorneyFeePercent: 25,
    ...overrides,
  }
}

function targetFor(
  contract: RentalContractInput,
  source = property(),
): ContractTarget {
  const target = findContractTarget([source], contract)

  if (target === null) throw new Error('test fixture target was not found')

  return target
}

type FakeAnchor = {
  href: string
  download: string
  clicks: number
  click: () => void
}

function installFakeDocument(t: TestContext): FakeAnchor[] {
  const anchors: FakeAnchor[] = []
  const fakeDocument = {
    createElement: (tag: string) => {
      assert.equal(tag, 'a')

      const anchor: FakeAnchor = {
        href: '',
        download: '',
        clicks: 0,
        click() {
          this.clicks += 1
        },
      }

      anchors.push(anchor)
      return anchor
    },
  }

  Object.defineProperty(globalThis, 'document', {
    value: fakeDocument,
    configurable: true,
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document')
  })

  return anchors
}

function installNoStorageBoundary(t: TestContext): void {
  const refuse = () => {
    throw new Error('browser storage was read during contract generation')
  }

  Object.defineProperty(globalThis, 'localStorage', {
    get: refuse,
    configurable: true,
  })
  Object.defineProperty(globalThis, 'sessionStorage', {
    get: refuse,
    configurable: true,
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'localStorage')
    Reflect.deleteProperty(globalThis, 'sessionStorage')
  })
}

test('the filename is built from the property, unit, and years only', () => {
  assert.equal(
    contractPdfFilename(targetFor(input()), input()),
    'rental-contract-kasunduan-3rd-floor-2026-2027.pdf',
  )

  const wholeProperty = property({ name: 'Riverside Duplex', units: [] })
  const wholeInput = input({ unitId: null })

  assert.equal(
    contractPdfFilename(targetFor(wholeInput, wholeProperty), wholeInput),
    'rental-contract-riverside-duplex-2026-2027.pdf',
  )
})

test('the filename strips unsafe characters and keeps a sensible fallback', () => {
  const unsafe = property({
    name: 'Casa / Del Sol #2',
    units: [
      {
        id: UNIT_ID,
        propertyId: PROPERTY_ID,
        name: 'Unit (A)',
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
  })

  assert.equal(contractFilenameSlug('  Casa / Del Sol #2  '), 'casa-del-sol-2')
  assert.equal(contractFilenameSlug('Café — Ünit'), 'cafe-unit')
  assert.equal(contractFilenameSlug('***'), '')
  assert.equal(
    contractPdfFilename(targetFor(input(), unsafe), input()),
    'rental-contract-casa-del-sol-2-unit-a-2026-2027.pdf',
  )

  const blank = property({
    name: '***',
    units: [
      {
        id: UNIT_ID,
        propertyId: PROPERTY_ID,
        name: '***',
        createdAt: '2026-11-26T00:00:00.000Z',
        updatedAt: '2026-11-26T00:00:00.000Z',
      },
    ],
  })

  assert.equal(
    contractPdfFilename(targetFor(input(), blank), input()),
    'rental-contract-property-unit-2026-2027.pdf',
  )
})

test('party names and ID numbers never appear in the filename', () => {
  const filename = contractPdfFilename(targetFor(input()), input())

  for (const privateValue of [
    'maria',
    'santos',
    'ada',
    'reyes',
    'ben',
    'cruz',
    'p1234567a',
    '10-251728552-5',
    'd-9',
  ]) {
    assert.equal(filename.includes(privateValue), false)
  }
})

test('a valid model produces a non-empty A4 PDF with every dynamic field', async (t) => {
  const realFetch = globalThis.fetch
  const fetchCalls: string[] = []

  t.mock.method(
    globalThis,
    'fetch',
    (request: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof request === 'string'
          ? request
          : request instanceof URL
            ? request.href
            : request.url

      fetchCalls.push(url)

      if (!url.startsWith('data:')) {
        throw new Error(
          `network fetch was called during contract generation: ${url}`,
        )
      }

      return realFetch(request, init)
    },
  )
  const logs = [
    t.mock.method(console, 'log', () => {}),
    t.mock.method(console, 'info', () => {}),
    t.mock.method(console, 'warn', () => {}),
    t.mock.method(console, 'error', () => {}),
  ]
  installNoStorageBoundary(t)

  const result = await generateRentalContractPdf(input(), targetFor(input()))
  const bytes = Buffer.from(await result.blob.arrayBuffer())
  const raw = bytes.toString('latin1')
  const source = templateSource(result.resolved)

  assert.ok(result.blob.size > 0)
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  assert.match(raw, /MediaBox\s*\[0 0 595\.28/)
  assert.ok((raw.match(/\/Type\s*\/Page[^s]/g) ?? []).length > 0)
  assert.ok(
    fetchCalls.every((url) => url.startsWith('data:')),
    `unexpected network fetch: ${fetchCalls.join(', ')}`,
  )
  assert.deepEqual(
    logs.map((log) => log.mock.callCount()),
    [0, 0, 0, 0],
  )

  for (const value of [
    'Kasunduan',
    'Blk 2 Lot 11 Kasunduan St., Quezon City',
    '3rd Floor',
    'Maria Santos',
    'Passport',
    'P1234567A',
    'Ada Reyes',
    'PhilHealth',
    '10-251728552-5',
    'Ben Cruz',
    'Driver',
    'D-9',
    'June',
    'December',
    '2026',
    '2027',
    'PHP 15,000.00',
    'PHP 30,000.00',
    'PHP 900.00',
    'July',
    '3%',
    '6%',
    '25%',
  ]) {
    assert.ok(source.includes(value), `resolved contract is missing "${value}"`)
  }
})

test('downloadRentalContractPdf downloads the generated blob under its filename', async (t) => {
  const created: Blob[] = []
  const revoked: string[] = []

  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    created.push(blob)
    return 'blob:contract'
  })
  t.mock.method(URL, 'revokeObjectURL', (url: string) => {
    revoked.push(url)
  })

  const anchors = installFakeDocument(t)
  const result = await downloadRentalContractPdf(input(), targetFor(input()))

  assert.equal(created.length, 1)
  assert.equal(created[0], result.blob)
  assert.equal(result.blob.type, 'application/pdf')
  assert.equal(anchors.length, 1)
  assert.equal(anchors[0].href, 'blob:contract')
  assert.equal(anchors[0].download, result.filename)
  assert.equal(anchors[0].clicks, 1)
  assert.deepEqual(revoked, ['blob:contract'])
})

test('the generated document uses the edited contract address override', async () => {
  const overridden = input({
    contractAddress: '1 Override Street, Quezon City',
  })
  const result = await generateRentalContractPdf(
    overridden,
    targetFor(overridden),
  )
  const source = templateSource(result.resolved)

  assert.ok(source.includes('1 Override Street, Quezon City'))
  assert.equal(source.includes(property().address), false)
})

test('markup and placeholder-like names stay literal in the generated document', async () => {
  const marked = input({
    lessees: [
      {
        name: '<script>alert("x")</script> {{property.name}}',
        idType: '<b>ID</b>',
        idNumber: '{{yearFrom}}',
      },
    ],
  })
  const result = await generateRentalContractPdf(marked, targetFor(marked))
  const source = templateSource(result.resolved)
  const partyLine = result.resolved.blocks.find(
    (block) =>
      block.type === 'paragraph' && block.text.includes('<script>alert("x")'),
  )

  assert.ok(source.includes('<script>alert("x")</script> {{property.name}}'))
  assert.ok(source.includes('<b>ID</b>'))
  assert.ok(source.includes('{{yearFrom}}'))
  assert.equal(
    partyLine?.type === 'paragraph' ? partyLine.text : '',
    '<script>alert("x")</script> {{property.name}} to be hereinafter known as the LESSEE.',
  )
})

test('an invalid form or mismatched target is refused before rendering', async () => {
  await assert.rejects(
    generateRentalContractPdf(
      input({ monthlyRentalAmount: 0 }),
      targetFor(input()),
    ),
    /not valid/i,
  )

  const wholePropertyTarget = targetFor(
    input({ unitId: null }),
    property({ units: [] }),
  )

  await assert.rejects(
    generateRentalContractPdf(input(), wholePropertyTarget),
    /does not match/i,
  )
})
