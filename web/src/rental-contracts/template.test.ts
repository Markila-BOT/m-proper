import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  CONTRACT_TEMPLATE,
  REQUIRED_TEMPLATE_PLACEHOLDERS,
  REQUIRED_TOKENS,
  formatMonthName,
  formatMonthlyRentalAmount,
  formatPercentage,
  resolveContractTemplate,
  templateSource,
  validateTemplatePlaceholders,
} from './template.ts'
import type { ContractTemplate } from './template.ts'
import type { ContractTemplateData } from './contract.ts'

function data(
  overrides: Partial<ContractTemplateData> = {},
): ContractTemplateData {
  return {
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
        idType: 'PhilHealth',
        idNumber: '10-251728552-5',
      },
      {
        name: 'Ben Cruz',
        idType: 'Driver',
        idNumber: 'D-9',
      },
    ],
    yearFrom: 2026,
    yearTo: 2027,
    startMonth: 6,
    endMonth: 12,
    monthlyRentalAmount: 15000,
    arrearsInterestPercent: 3,
    escalationPercent: 6,
    attorneyFeePercent: 25,
    depositAmount: 30000,
    escalationAmount: 900,
    escalationStartMonth: 7,
    escalationStartYear: 2026,
    attorneyFeeMinimum: 15000,
    ...overrides,
  }
}

function customTemplate(text: string): ContractTemplate {
  return { version: 'test', blocks: [{ type: 'paragraph', text }] }
}

test('the template manifest covers every required token and repeat block', () => {
  const source = templateSource(CONTRACT_TEMPLATE)

  for (const token of REQUIRED_TOKENS) {
    assert.ok(
      source.includes(`{{${token}}}`),
      `template is missing {{${token}}}`,
    )
  }

  assert.ok(source.includes('{{#each lessees}}'))
  assert.ok(source.includes('{{/each}}'))
  assert.notEqual(CONTRACT_TEMPLATE.version, '')
  assert.deepEqual(validateTemplatePlaceholders(CONTRACT_TEMPLATE), {
    ok: true,
  })
  assert.ok(REQUIRED_TEMPLATE_PLACEHOLDERS.includes('{{monthlyRentalAmount}}'))
})

test('the transcribed template keeps the supplied static lease terms', () => {
  const source = templateSource(CONTRACT_TEMPLATE)

  for (const phrase of [
    'LEASE AGREEMENT',
    'KNOW ALL MEN BY THESE PRESENTS:',
    'for every two (2) years',
    'WITNESSES',
    'A C K N O W L E D G E M E N T',
    'Notial Acknowledgement',
    'Doc. No.',
    'Series of',
  ]) {
    assert.ok(source.includes(phrase), `template is missing "${phrase}"`)
  }

  for (const exampleValue of [
    'P24,000.00',
    'P720.00',
    'TWENTY FOUR-five percent',
    'starting August 2026',
  ]) {
    assert.equal(
      source.includes(exampleValue),
      false,
      `template still has the static example "${exampleValue}"`,
    )
  }
})

test('every dynamic field is substituted into the contract', () => {
  const resolved = resolveContractTemplate(data())
  const source = templateSource(resolved)

  for (const value of [
    'Kasunduan 3rd Floor',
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
    '2026',
    '2027',
    'December',
    'PHP 15,000.00',
    'PHP 30,000.00',
    'PHP 900.00',
    'July',
    '3%',
    '6%',
    '25%',
  ]) {
    assert.ok(source.includes(value), `contract is missing "${value}"`)
  }

  assert.match(
    source,
    /from June 2026 up to December 2027/,
    'the term uses both months and years',
  )
  assert.match(
    source,
    /starting July 2026 for maintenance/,
    'the escalation starts the month after the contract start',
  )

  assert.equal(
    source.includes('{{'),
    false,
    'no placeholder is left unresolved',
  )
})

test('the repeated Lessees block renders each lessee once', () => {
  const resolved = resolveContractTemplate(data())
  const blocks = resolved.blocks

  const partyParagraphs = blocks.filter(
    (block) =>
      block.type === 'paragraph' &&
      block.text.includes('to be hereinafter known as the LESSEE'),
  )
  assert.deepEqual(
    partyParagraphs.map((block) =>
      block.type === 'paragraph' ? block.text : '',
    ),
    [
      'Ada Reyes to be hereinafter known as the LESSEE.',
      'Ben Cruz to be hereinafter known as the LESSEE.',
    ],
  )

  const occupants = blocks.filter(
    (block): block is typeof block & { type: 'listItem' } =>
      block.type === 'listItem' &&
      block.level === 1 &&
      data().lessees.some((lessee) => lessee.name === block.text),
  )
  assert.deepEqual(
    occupants.map((block) => block.text),
    ['Ada Reyes', 'Ben Cruz'],
  )

  const signatures = blocks.filter(
    (block): block is typeof block & { type: 'signature' } =>
      block.type === 'signature',
  )
  assert.deepEqual(
    signatures
      .filter((block) => block.role === 'LESSEE')
      .map((block) => block.name),
    ['Ada Reyes', 'Ben Cruz'],
  )
  assert.deepEqual(
    signatures
      .filter((block) => block.role === 'LESSOR')
      .map((block) => block.name),
    ['Maria Santos'],
  )
})

test('the acknowledgment lists every lessee name and ID as an inline block', () => {
  const resolved = resolveContractTemplate(data())
  const acknowledgment = resolved.blocks.find(
    (block) =>
      block.type === 'paragraph' &&
      block.text.includes('Before me, Notary Public'),
  )

  assert.notEqual(acknowledgment, undefined)
  if (acknowledgment?.type !== 'paragraph') return

  assert.match(acknowledgment.text, /Maria Santos with Passport No\. P1234567A/)
  assert.match(
    acknowledgment.text,
    /Ada Reyes with PhilHealth No\. 10-251728552-5/,
  )
  assert.match(acknowledgment.text, /Ben Cruz with Driver No\. D-9/)
})

test('an empty property unit does not leave an empty parenthetical', () => {
  const resolved = resolveContractTemplate(
    data({ property: { ...data().property, unit: '' } }),
  )
  const source = templateSource(resolved)

  assert.equal(source.includes('{{property.unit}}'), false)
  assert.equal(source.includes('()'), false)
  assert.ok(source.includes('Kasunduan 3rd Floor'))
})

test('the month and amount formatters use English and en-PH formatting', () => {
  assert.equal(formatMonthName(1), 'January')
  assert.equal(formatMonthName(6), 'June')
  assert.equal(formatMonthName(12), 'December')
  assert.throws(() => formatMonthName(0), /month/i)
  assert.throws(() => formatMonthName(13), /month/i)
  assert.throws(() => formatMonthName(6.5), /month/i)

  assert.equal(formatMonthlyRentalAmount(1234.56), 'PHP 1,234.56')
  assert.equal(formatMonthlyRentalAmount(15000), 'PHP 15,000.00')
  assert.equal(formatMonthlyRentalAmount(0.5), 'PHP 0.50')
  assert.equal(formatMonthlyRentalAmount(1234567.89), 'PHP 1,234,567.89')
  assert.throws(() => formatMonthlyRentalAmount(Number.NaN), /amount/i)

  assert.equal(formatPercentage(0), '0%')
  assert.equal(formatPercentage(3), '3%')
  assert.equal(formatPercentage(3.25), '3.25%')
  assert.equal(formatPercentage(100), '100%')
  assert.throws(() => formatPercentage(-1), /percentage/i)
  assert.throws(() => formatPercentage(101), /percentage/i)
  assert.throws(() => formatPercentage(Number.NaN), /percentage/i)
})

test('unknown tokens and blocks fail resolution', () => {
  assert.throws(
    () =>
      resolveContractTemplate(data(), customTemplate('Hello {{bogus.token}}')),
    /unknown template token.*bogus\.token/i,
  )
  assert.throws(
    () =>
      resolveContractTemplate(
        data(),
        customTemplate('{{#each tenants}}{{/each}}'),
      ),
    /unknown template block/i,
  )
  assert.throws(
    () =>
      resolveContractTemplate(
        data(),
        customTemplate('{{#each lessees}}{{lessee.name}}'),
      ),
    /unclosed/i,
  )
  assert.throws(
    () => resolveContractTemplate(data(), customTemplate('{{yearFrom')),
    /unclosed token/i,
  )
  assert.throws(
    () => resolveContractTemplate(data(), customTemplate('{{lessee.name}}')),
    /only valid inside/i,
  )
})

test('a lessee token only resolves inside the repeated Lessees block', () => {
  const resolved = resolveContractTemplate(
    data({
      lessees: [
        { name: 'Ada Reyes', idType: 'PhilHealth', idNumber: '10-1' },
        { name: 'Ben Cruz', idType: 'Driver', idNumber: 'D-9' },
      ],
    }),
    customTemplate(
      'Lessees: {{#each lessees}}{{lessee.name}} ({{lessee.idType}} {{lessee.idNumber}}), {{/each}}',
    ),
  )

  assert.deepEqual(resolved.blocks, [
    {
      type: 'paragraph',
      text: 'Lessees: Ada Reyes (PhilHealth 10-1), Ben Cruz (Driver D-9), ',
    },
  ])
})

test('markup and placeholder-like values stay literal text', () => {
  const resolved = resolveContractTemplate(
    data({
      lessees: [
        {
          name: '<script>alert("x")</script> {{property.name}}',
          idType: '<b>ID</b>',
          idNumber: '{{yearFrom}}',
        },
      ],
    }),
    customTemplate(
      '{{#each lessees}}{{lessee.name}}|{{lessee.idType}}|{{lessee.idNumber}}{{/each}}',
    ),
  )

  assert.deepEqual(resolved.blocks, [
    {
      type: 'paragraph',
      text: '<script>alert("x")</script> {{property.name}}|<b>ID</b>|{{yearFrom}}',
    },
  ])
})

test('a template missing a required placeholder fails validation by name', () => {
  const source = templateSource(CONTRACT_TEMPLATE).replace(
    '{{monthlyRentalAmount}}',
    '',
  )
  const validation = validateTemplatePlaceholders(source)

  if (validation.ok) assert.fail('expected missing placeholders')
  assert.deepEqual(validation.missing, ['{{monthlyRentalAmount}}'])
  assert.match(validation.message, /\{\{monthlyRentalAmount\}\}/)
})

test('a template missing a new derived placeholder fails validation by name', () => {
  const source = templateSource(CONTRACT_TEMPLATE).replaceAll(
    '{{depositAmount}}',
    '',
  )
  const validation = validateTemplatePlaceholders(source)

  if (validation.ok) assert.fail('expected missing placeholders')
  assert.deepEqual(validation.missing, ['{{depositAmount}}'])
  assert.match(validation.message, /\{\{depositAmount\}\}/)
})

test('the contract address token uses the editable override', () => {
  const resolved = resolveContractTemplate(
    data({
      property: {
        name: 'Kasunduan',
        address: '1 Override Street, Quezon City',
        unit: '3rd Floor',
      },
    }),
  )

  assert.ok(templateSource(resolved).includes('1 Override Street, Quezon City'))
})

test('a template missing the repeated Lessees markers fails validation', () => {
  const source = templateSource(CONTRACT_TEMPLATE)
    .replaceAll('{{#each lessees}}', '')
    .replaceAll('{{/each}}', '')
  const validation = validateTemplatePlaceholders(source)

  if (validation.ok) assert.fail('expected missing placeholders')
  assert.ok(validation.missing.includes('{{#each lessees}}'))
  assert.ok(validation.missing.includes('{{/each}}'))
})
