// web/src/rental-contracts/contractPdf.ts
// Generates the rental contract PDF entirely in the browser from the bundled
// template and the in-memory form state. The renderer and document component
// are imported only when the landlord downloads.
import { createElement } from 'react'

import { downloadBlob } from '../lib/download.ts'
import { contractTemplateData, validateRentalContract } from './contract.ts'
import type { ContractTarget, RentalContractInput } from './contract.ts'
import {
  resolveContractTemplate,
  validateTemplatePlaceholders,
} from './template.ts'
import type { ResolvedContract } from './template.ts'

export type GeneratedRentalContractPdf = {
  blob: Blob
  filename: string
  resolved: ResolvedContract
}

/** Lower-case ASCII slug for the filename, empty when nothing usable remains. */
export function contractFilenameSlug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** `rental-contract-<property>[-<unit>]-<yearFrom>-<yearTo>.pdf`. */
export function contractPdfFilename(
  target: ContractTarget,
  input: Pick<RentalContractInput, 'yearFrom' | 'yearTo'>,
): string {
  const property = contractFilenameSlug(target.property.name) || 'property'
  const unit =
    target.unit === null
      ? null
      : contractFilenameSlug(target.unit.name) || 'unit'
  const parts = [
    'rental-contract',
    property,
    ...(unit === null ? [] : [unit]),
    String(input.yearFrom),
    String(input.yearTo),
  ]

  return `${parts.join('-')}.pdf`
}

export async function generateRentalContractPdf(
  input: RentalContractInput,
  target: ContractTarget,
): Promise<GeneratedRentalContractPdf> {
  const validation = validateRentalContract(input)

  if (!validation.ok) {
    throw new Error('Rental contract form is not valid.')
  }

  const value = validation.value
  const targetMatches =
    value.propertyId === target.property.id &&
    (value.unitId ?? null) === (target.unit?.id ?? null)

  if (!targetMatches) {
    throw new Error(
      'The selected property or unit does not match the contract target.',
    )
  }

  const placeholders = validateTemplatePlaceholders()

  if (!placeholders.ok) throw new Error(placeholders.message)

  const resolved = resolveContractTemplate(contractTemplateData(target, value))
  const [{ pdf }, { ContractDocument }] = await Promise.all([
    import('@react-pdf/renderer'),
    import('./ContractDocument.ts'),
  ])
  const document = createElement(ContractDocument, { resolved })
  const blob = await pdf(
    document as unknown as Parameters<typeof pdf>[0],
  ).toBlob()

  return {
    blob,
    filename: contractPdfFilename(target, value),
    resolved,
  }
}

export async function downloadRentalContractPdf(
  input: RentalContractInput,
  target: ContractTarget,
): Promise<GeneratedRentalContractPdf> {
  const generated = await generateRentalContractPdf(input, target)
  downloadBlob(generated.blob, generated.filename)
  return generated
}
