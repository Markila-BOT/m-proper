// web/src/rental-contracts/template.ts
// The landlord-supplied lease agreement, transcribed once as versioned blocks
// with fixed {{token}} placeholders. Values are substituted as plain text in a
// single pass; nothing inserted is scanned again.
import type { ContractTemplateData, Party } from './contract.ts'
import { MONTH_LABELS } from './contract.ts'

export type ContractBlock =
  | { type: 'title'; text: string }
  | { type: 'heading'; text: string; align?: 'left' | 'center' }
  | {
      type: 'paragraph'
      text: string
      align?: 'left' | 'center' | 'justify'
    }
  | { type: 'listItem'; text: string; level?: 0 | 1 }
  | { type: 'signature'; role: string; name: string }
  | { type: 'spacer'; height?: number }

export type ContractTemplate = {
  version: string
  blocks: ContractBlock[]
}

export type ResolvedContract = ContractTemplate

export const REQUIRED_TOKENS = [
  'property.name',
  'property.address',
  'property.unit',
  'lessor.name',
  'lessor.idType',
  'lessor.idNumber',
  'lessee.name',
  'lessee.idType',
  'lessee.idNumber',
  'yearFrom',
  'yearTo',
  'startMonth',
  'endMonth',
  'monthlyRentalAmount',
  'arrearsInterestPercent',
  'escalationPercent',
  'attorneyFeePercent',
  'depositAmount',
  'escalationAmount',
  'escalationStartMonth',
  'escalationStartYear',
  'attorneyFeeMinimum',
] as const

export const REQUIRED_TEMPLATE_PLACEHOLDERS: readonly string[] = [
  ...REQUIRED_TOKENS.map((token) => `{{${token}}}`),
  '{{#each lessees}}',
  '{{/each}}',
]

export type TemplateValidationResult =
  { ok: true } | { ok: false; missing: string[]; message: string }

export const CONTRACT_TEMPLATE: ContractTemplate = {
  version: '1.1.0',
  blocks: [
    { type: 'title', text: 'LEASE AGREEMENT' },
    {
      type: 'paragraph',
      text: 'KNOW ALL MEN BY THESE PRESENTS:',
      align: 'justify',
    },
    {
      type: 'paragraph',
      text: '{{lessor.name}} of legal age, married, and presently residing at ______________________________ to be hereinafter known as the LESSOR.',
      align: 'justify',
    },
    { type: 'paragraph', text: 'AND', align: 'center' },
    {
      type: 'paragraph',
      text: '{{#each lessees}}{{lessee.name}} to be hereinafter known as the LESSEE.{{/each}}',
      align: 'justify',
    },
    {
      type: 'paragraph',
      text: 'For and in consideration of the mutual covenants and stipulations hereinafter provided, the parties hereto agreed as they do hereby agree to the following terms and conditions, to wit:',
      align: 'justify',
    },
    {
      type: 'listItem',
      text: 'That the LESSEE desires to lease the {{property.name}} {{property.unit}} located at {{property.address}}. LESSEE shall use the premises for residential purposes only.',
    },
    {
      type: 'listItem',
      text: 'The lease shall be from {{startMonth}} {{yearFrom}} up to {{endMonth}} {{yearTo}} in the event the LESSEE does not intend to renew the lease contract.',
    },
    {
      type: 'listItem',
      text: 'That the LESSEE agrees to pay in advance a monthly rental of {{monthlyRentalAmount}} for the lease of the premises to be paid on or before the __8th__ day of each month at the address of the {{lessor.name}}. However, upon signing this contract, the LESSEE shall deposit the sum of {{depositAmount}} for the equivalent of one month’s deposit and one month’s advance which shall be applied to any obligations to be incurred for non-compliance with the succeeding paragraphs of this Agreement. “No Rights” is charged to LESSEE.',
    },
    {
      type: 'listItem',
      text: 'In case of failure to pay the monthly rent per item 3 hereof, without prejudice to the exercise of the LESSOR’S right item 18, the LESSEE shall pay the LESSOR the additional amount equivalent to {{arrearsInterestPercent}} of the rent in arrears as interest on the unpaid amount. These additional amounts are computed on a cumulative basis.',
    },
    {
      type: 'listItem',
      text: 'The LESSEE agrees to pay an increase of {{escalationAmount}} or {{escalationPercent}} of the agreed rent cost for every two (2) years starting {{escalationStartMonth}} {{escalationStartYear}} for maintenance if they plan to continue the contract for another year',
    },
    {
      type: 'listItem',
      text: 'The remodeling and improvement of said premises shall be done without the written consent and approval of the LESSOR through his representative. Any improvement made by the LESSEE shall belong to the LESSOR without any obligation to reimburse the LESEE for an amount spent upon termination of this lease contract.',
    },
    {
      type: 'listItem',
      text: 'That the LESSEE shall at his own expense maintain the leased premises in a clean and sanitary condition, including electrical and plumbing fixtures (replacement, if necessary) and keep all facilities suitable for the use to which it has been intended, and shall observe and comply on its account with all ordinances and regulations of local and national authorities relating to leased properties. The LESSEE shall see to it that the leased premises are always in good condition and any untoward incident that may occur during the period of this lease shall not be the responsibility of the LESSOR.',
    },
    {
      type: 'listItem',
      text: 'That the LESSEE shall pay for electricity, water, gas, telephone, internal, communication, security, janitorial, and other common services or utilities enjoyed in the premise.',
    },
    {
      type: 'listItem',
      text: 'That the LESSEE shall not store in the premises in flammable materials or explosives and the event of the breach of this covenant, the LESSEE shall be responsible for any damage which may be caused to the properties of any part thereof. eg. gas leakage from tank, firecrackers, etc.',
    },
    {
      type: 'listItem',
      text: 'That the LESSEE agrees not to sub-lease the leased premises or transfer or assign rights as LESSEE thereof, or change the use of the premises leased without the prior written consent of the LESSOR shall have the right to inspect the premises during all hours in which the said premises shall be open.',
    },
    {
      type: 'listItem',
      text: 'It is mutually agreed that in case extraordinary deflation of the currency stipulated should occur during the term of the lease, the basis of payment shall be the value of the currency at the time each particular rent is due.',
    },
    {
      type: 'listItem',
      text: 'That in the event the time will come when the LESSOR will need the leased premises a notice to this effect be sent to the LESSEE, at least (60) days and/or a reasonable time, whereby the LESSEE hereby agrees to peacefully vacate the said premises.',
    },
    {
      type: 'listItem',
      text: 'That this contract of lease shall be rescinded whenever because of minor or major calamity, and/or force majored, shall have totally or partially destroyed said premises and the LESSOR shall not at any time be responsible to the LESSEE from any of the said causes.',
    },
    {
      type: 'listItem',
      text: 'That this contract shall terminate and/or cancel any prior contract of lease over the same subject matter between the said parties. In case of litigation, due process will be filed in the proper courts of law.',
    },
    {
      type: 'listItem',
      text: 'The premises shall be occupied by only the following individuals:',
    },
    {
      type: 'listItem',
      level: 1,
      text: '{{#each lessees}}{{lessee.name}}{{/each}}',
    },
    {
      type: 'listItem',
      text: 'In that case, LESSEE vacates the leased premises less than the period stipulated in this Agreement, the LESSOR shall forfeit in his favor the deposited amount of {{depositAmount}} and the LESSEE agrees to this forfeiture.',
    },
    {
      type: 'listItem',
      text: 'That if the LESSEE abandons the premises or otherwise leaves the same unoccupied for at least ten (10) consecutive days and said LESSEE is in arrears in the payment of rentals, the LESSOR shall have the on its discretion:',
    },
    {
      type: 'listItem',
      level: 1,
      text: 'To enter the premises by breaking the locks and doors, if necessary',
    },
    {
      type: 'listItem',
      level: 1,
      text: 'To remove the LESSEE’S properties and hold the same to answer for the rentals due and',
    },
    {
      type: 'listItem',
      level: 1,
      text: 'To make the premises available for occupancy to another party desiring to lease the same',
    },
    {
      type: 'paragraph',
      text: 'The right herein granted for the LESSOR shall be without prejudice to such other rights and remedies the LESSOR may have against the LESSEE for the latter’s violation of this contract.',
      align: 'justify',
    },
    {
      type: 'listItem',
      text: 'That the failure of the LESSOR to insist upon strict performance of any of the terms, conditions, and covenants hereof shall not be deemed a relinquishment or waiver of any right that said LESSOR may have nor shall it be construed as waiver of any breach default of the terms, conditions and covenants herein contained, but the same shall continue to be full force and effect. No waiver by the LESSOR shall be deemed to have been made unless expressed in writing and signed by the LESSOR.',
    },
    {
      type: 'listItem',
      text: 'Should the LESSOR be compelled to seek judicial relief against the LESSEE, the latter shall pay an amount equivalent to {{attorneyFeePercent}} of the amount claimed in the complaint as Attorney’s fee with a minimum of {{attorneyFeeMinimum}} aside from the cost of litigation and other expenses which the law may entitle the LESSOR to recover from the LESSEE.',
    },
    {
      type: 'paragraph',
      text: 'IN WITNESS WHEREOF, the LESSOR of parties stated above have signed this',
      align: 'justify',
    },
    {
      type: 'paragraph',
      text: 'Agreement on this ______________________ day of ______________________ {{yearFrom}} at Quezon City, Philippines.',
      align: 'justify',
    },
    { type: 'spacer', height: 18 },
    { type: 'signature', role: 'LESSOR', name: '{{lessor.name}}' },
    {
      type: 'signature',
      role: 'LESSEE',
      name: '{{#each lessees}}{{lessee.name}}{{/each}}',
    },
    { type: 'spacer', height: 12 },
    { type: 'heading', text: 'WITNESSES      –', align: 'center' },
    { type: 'signature', role: '', name: '' },
    { type: 'signature', role: '', name: '' },
    { type: 'spacer', height: 12 },
    {
      type: 'heading',
      text: 'A C K N O W L E D G E M E N T',
      align: 'center',
    },
    { type: 'paragraph', text: 'REPUBLIC OF THE PHILIPPINES' },
    { type: 'paragraph', text: 'QUEZON CITY, METRO MANILA' },
    {
      type: 'paragraph',
      text: 'Before me, Notary Public, for and in the City/Municipality of Quezon, appeared Mr. {{lessor.name}} with {{lessor.idType}} No. {{lessor.idNumber}} issued on ______________________ at ______________________, {{#each lessees}}{{lessee.name}} with {{lessee.idType}} No. {{lessee.idNumber}}, {{/each}} all know to me and to me known to be the same persons who executed the preceding LEASE AGREEMENT and they acknowledged before me that the same is their free and voluntary acts and deeds as well as the free and voluntary acts of the party represented.',
      align: 'justify',
    },
    {
      type: 'paragraph',
      text: 'This LEASE AGREEMENT consists of five (5) pages including this page wherein the continuation of Notial Acknowledgement is indicated.',
      align: 'justify',
    },
    {
      type: 'paragraph',
      text: 'WITNESS MY HAND AND SEAL this _______________ day of _________________________________ at Quezon City, Philippines.',
      align: 'justify',
    },
    { type: 'spacer', height: 12 },
    { type: 'paragraph', text: 'Doc. No. _______________' },
    { type: 'paragraph', text: 'Page No. ______________' },
    { type: 'paragraph', text: 'Book No. _____________' },
    { type: 'paragraph', text: 'Series of _____________' },
  ],
}

type TemplateNode =
  | { kind: 'text'; value: string }
  | { kind: 'token'; name: string }
  | { kind: 'each'; children: TemplateNode[] }

const BASE_TOKENS = new Set<string>([
  'property.name',
  'property.address',
  'property.unit',
  'lessor.name',
  'lessor.idType',
  'lessor.idNumber',
  'yearFrom',
  'yearTo',
  'startMonth',
  'endMonth',
  'monthlyRentalAmount',
  'arrearsInterestPercent',
  'escalationPercent',
  'attorneyFeePercent',
  'depositAmount',
  'escalationAmount',
  'escalationStartMonth',
  'escalationStartYear',
  'attorneyFeeMinimum',
])

const LESSEE_TOKENS = new Set<string>([
  'lessee.name',
  'lessee.idType',
  'lessee.idNumber',
])

function parseTemplateNodes(source: string): TemplateNode[] {
  let index = 0

  const parseSection = (
    inLessees: boolean,
    stopAtEndEach: boolean,
  ): { nodes: TemplateNode[]; closed: boolean } => {
    const nodes: TemplateNode[] = []

    while (index < source.length) {
      const open = source.indexOf('{{', index)

      if (open === -1) {
        if (index < source.length) {
          nodes.push({ kind: 'text', value: source.slice(index) })
        }
        index = source.length
        return { nodes, closed: false }
      }

      if (open > index) {
        nodes.push({ kind: 'text', value: source.slice(index, open) })
      }

      const close = source.indexOf('}}', open + 2)

      if (close === -1) {
        throw new Error(
          `Malformed contract template: unclosed token at position ${open}.`,
        )
      }

      const tag = source.slice(open + 2, close).trim()
      index = close + 2

      if (tag === '/each') {
        if (!stopAtEndEach) {
          throw new Error('Unexpected {{/each}} in contract template.')
        }
        return { nodes, closed: true }
      }

      if (tag.startsWith('#each ')) {
        const collection = tag.slice('#each '.length).trim()

        if (collection !== 'lessees') {
          throw new Error(`Unknown template block: {{${tag}}}.`)
        }
        if (inLessees) {
          throw new Error(
            'Nested {{#each lessees}} blocks are not supported in the contract template.',
          )
        }

        const inner = parseSection(true, true)

        if (!inner.closed) {
          throw new Error(
            'Unclosed {{#each lessees}} block in contract template.',
          )
        }

        nodes.push({ kind: 'each', children: inner.nodes })
        continue
      }

      if (tag.startsWith('#') || tag.startsWith('/')) {
        throw new Error(`Unknown template block: {{${tag}}}.`)
      }

      if (tag === '') {
        throw new Error('Malformed contract template: empty {{}} token.')
      }

      if (BASE_TOKENS.has(tag)) {
        nodes.push({ kind: 'token', name: tag })
      } else if (LESSEE_TOKENS.has(tag)) {
        if (!inLessees) {
          throw new Error(
            `Template token {{${tag}}} is only valid inside {{#each lessees}}.`,
          )
        }
        nodes.push({ kind: 'token', name: tag })
      } else {
        throw new Error(`Unknown template token: {{${tag}}}.`)
      }
    }

    return { nodes, closed: false }
  }

  return parseSection(false, false).nodes
}

function tokenValue(
  token: string,
  data: ContractTemplateData,
  lessee: Party | null,
): string {
  switch (token) {
    case 'property.name':
      return data.property.name
    case 'property.address':
      return data.property.address
    case 'property.unit':
      return data.property.unit
    case 'lessor.name':
      return data.lessor.name
    case 'lessor.idType':
      return data.lessor.idType
    case 'lessor.idNumber':
      return data.lessor.idNumber
    case 'yearFrom':
      return String(data.yearFrom)
    case 'yearTo':
      return String(data.yearTo)
    case 'startMonth':
      return formatMonthName(data.startMonth)
    case 'endMonth':
      return formatMonthName(data.endMonth)
    case 'monthlyRentalAmount':
      return formatMonthlyRentalAmount(data.monthlyRentalAmount)
    case 'arrearsInterestPercent':
      return formatPercentage(data.arrearsInterestPercent)
    case 'escalationPercent':
      return formatPercentage(data.escalationPercent)
    case 'attorneyFeePercent':
      return formatPercentage(data.attorneyFeePercent)
    case 'depositAmount':
      return formatMonthlyRentalAmount(data.depositAmount)
    case 'escalationAmount':
      return formatMonthlyRentalAmount(data.escalationAmount)
    case 'escalationStartMonth':
      return formatMonthName(data.escalationStartMonth)
    case 'escalationStartYear':
      return String(data.escalationStartYear)
    case 'attorneyFeeMinimum':
      return formatMonthlyRentalAmount(data.attorneyFeeMinimum)
    default:
      break
  }

  if (lessee !== null) {
    switch (token) {
      case 'lessee.name':
        return lessee.name
      case 'lessee.idType':
        return lessee.idType
      case 'lessee.idNumber':
        return lessee.idNumber
      default:
        break
    }
  }

  throw new Error(`Cannot resolve contract template token: {{${token}}}.`)
}

function evaluateNodes(
  nodes: readonly TemplateNode[],
  data: ContractTemplateData,
  lessee: Party | null,
): string {
  let value = ''

  for (const node of nodes) {
    if (node.kind === 'text') {
      value += node.value
    } else if (node.kind === 'token') {
      value += tokenValue(node.name, data, lessee)
    } else {
      for (const party of data.lessees) {
        value += evaluateNodes(node.children, data, party)
      }
    }
  }

  return value
}

function soleEach(
  nodes: readonly TemplateNode[],
): Extract<TemplateNode, { kind: 'each' }> | null {
  const first = nodes[0]

  return nodes.length === 1 && first.kind === 'each' ? first : null
}

function resolveBlock(
  block: ContractBlock,
  data: ContractTemplateData,
): ContractBlock[] {
  if (block.type === 'spacer') return [block]

  if (block.type === 'signature') {
    const nodes = parseTemplateNodes(block.name)
    const each = soleEach(nodes)

    if (each === null) {
      return [{ ...block, name: evaluateNodes(nodes, data, null) }]
    }

    return data.lessees.map((lessee) => ({
      ...block,
      name: evaluateNodes(each.children, data, lessee),
    }))
  }

  const nodes = parseTemplateNodes(block.text)
  const each = soleEach(nodes)

  if (each === null) {
    return [{ ...block, text: evaluateNodes(nodes, data, null) }]
  }

  return data.lessees.map((lessee) => ({
    ...block,
    text: evaluateNodes(each.children, data, lessee),
  }))
}

export function resolveContractTemplate(
  data: ContractTemplateData,
  template: ContractTemplate = CONTRACT_TEMPLATE,
): ResolvedContract {
  return {
    version: template.version,
    blocks: template.blocks.flatMap((block) => resolveBlock(block, data)),
  }
}

/** Every token-bearing string in a template, for the required-placeholder check. */
export function templateSource(template: ContractTemplate): string {
  return template.blocks
    .map((block) => {
      switch (block.type) {
        case 'spacer':
          return ''
        case 'signature':
          return `${block.role}\n${block.name}`
        default:
          return block.text
      }
    })
    .join('\n')
}

/** Fails when the template cannot fill one of the fixed dynamic fields. */
export function validateTemplatePlaceholders(
  template: ContractTemplate | string = CONTRACT_TEMPLATE,
): TemplateValidationResult {
  const source =
    typeof template === 'string' ? template : templateSource(template)
  const missing = REQUIRED_TEMPLATE_PLACEHOLDERS.filter(
    (placeholder) => !source.includes(placeholder),
  )

  if (missing.length === 0) return { ok: true }

  return {
    ok: false,
    missing,
    message: `Contract template is missing required placeholder(s): ${missing.join(', ')}.`,
  }
}

/** The English month name for a valid 1–12 start month. */
export function formatMonthName(month: number): string {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError('Month must be a whole number from 1 to 12.')
  }

  return MONTH_LABELS[month - 1]
}

/** `3%`, `3.25%`, `100%` — a validated contract percentage. */
export function formatPercentage(value: number): string {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError('Percentage must be from 0 to 100.')
  }

  const formatted = new Intl.NumberFormat('en-PH', {
    maximumFractionDigits: 2,
  }).format(value)

  return `${formatted}%`
}

/** `PHP 1,234.56`, grouped with en-PH digits and always two decimals. */
export function formatMonthlyRentalAmount(amount: number): string {
  if (!Number.isFinite(amount)) {
    throw new RangeError('Monthly rental amount must be a finite number.')
  }

  const formatted = new Intl.NumberFormat('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)

  return `PHP ${formatted}`
}
