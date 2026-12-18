// web/src/rental-contracts/ContractDocument.ts
// Maps the resolved lease blocks to an A4 react-pdf document. The module is
// imported dynamically so the renderer never joins the shell bundle, and it
// uses only built-in PDF fonts (no runtime font fetch).
import { createElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer'

import type { ContractBlock, ResolvedContract } from './template.ts'

type SignatureBlock = Extract<ContractBlock, { type: 'signature' }>

const styles = StyleSheet.create({
  page: {
    paddingTop: 54,
    paddingHorizontal: 54,
    paddingBottom: 70,
    fontFamily: 'Times-Roman',
    fontSize: 10.5,
    lineHeight: 1.45,
    color: '#111111',
  },
  title: {
    fontFamily: 'Times-Bold',
    fontSize: 18,
    textAlign: 'center',
    marginBottom: 18,
    letterSpacing: 1,
  },
  heading: {
    fontFamily: 'Times-Bold',
    fontSize: 12,
    marginTop: 10,
    marginBottom: 8,
  },
  paragraph: {
    marginBottom: 6,
  },
  alignLeft: { textAlign: 'left' },
  alignCenter: { textAlign: 'center' },
  alignJustify: { textAlign: 'justify' },
  listItem: {
    flexDirection: 'row',
    marginBottom: 5,
    paddingRight: 4,
  },
  listItemNested: {
    marginLeft: 20,
  },
  bullet: {
    width: 14,
    fontFamily: 'Times-Roman',
  },
  listText: {
    flex: 1,
  },
  signatureRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: 22,
    marginBottom: 10,
  },
  signature: {
    width: '45%',
    marginBottom: 16,
  },
  signatureRule: {
    borderBottomWidth: 1,
    borderBottomColor: '#111111',
    height: 1,
    marginBottom: 4,
  },
  signatureName: {
    fontFamily: 'Times-Bold',
    fontSize: 10,
    textAlign: 'center',
    marginBottom: 2,
  },
  signatureRole: {
    fontSize: 8,
    textAlign: 'center',
    letterSpacing: 1,
  },
  footer: {
    position: 'absolute',
    bottom: 26,
    left: 54,
    right: 54,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 0.5,
    borderTopColor: '#999999',
    paddingTop: 4,
    fontSize: 8,
    color: '#444444',
  },
})

const alignStyles = {
  left: styles.alignLeft,
  center: styles.alignCenter,
  justify: styles.alignJustify,
}

function renderSignatureGroup(
  blocks: readonly SignatureBlock[],
  key: string,
): ReactElement {
  return createElement(
    View,
    { key, style: styles.signatureRow, wrap: false },
    ...blocks.map((block, index) =>
      createElement(
        View,
        { key: `${key}-${index}`, style: styles.signature },
        createElement(View, { style: styles.signatureRule }),
        createElement(
          Text,
          { style: styles.signatureName },
          block.name === '' ? ' ' : block.name,
        ),
        createElement(
          Text,
          { style: styles.signatureRole },
          block.role === '' ? ' ' : block.role,
        ),
      ),
    ),
  )
}

function renderBlock(block: ContractBlock, key: string): ReactElement {
  switch (block.type) {
    case 'title':
      return createElement(Text, { key, style: styles.title }, block.text)

    case 'heading':
      return createElement(
        Text,
        {
          key,
          style: [
            styles.heading,
            block.align === 'center' ? styles.alignCenter : styles.alignLeft,
          ],
          minPresenceAhead: 30,
        },
        block.text,
      )

    case 'paragraph':
      return createElement(
        Text,
        {
          key,
          style: [styles.paragraph, alignStyles[block.align ?? 'left']],
        },
        block.text,
      )

    case 'listItem':
      return createElement(
        View,
        {
          key,
          style:
            block.level === 1
              ? [styles.listItem, styles.listItemNested]
              : styles.listItem,
        },
        createElement(
          Text,
          { style: styles.bullet },
          block.level === 1 ? '–' : '•',
        ),
        createElement(Text, { style: styles.listText }, block.text),
      )

    case 'signature':
      return renderSignatureGroup([block], key)

    case 'spacer':
      return createElement(View, {
        key,
        style: { height: block.height ?? 8 },
      })
  }
}

function renderBlocks(blocks: readonly ContractBlock[]): ReactNode[] {
  const rendered: ReactNode[] = []
  let index = 0

  while (index < blocks.length) {
    const block = blocks[index]

    if (block.type !== 'signature') {
      rendered.push(renderBlock(block, `block-${index}`))
      index += 1
      continue
    }

    const signatures: SignatureBlock[] = []
    const start = index

    while (index < blocks.length && blocks[index].type === 'signature') {
      signatures.push(blocks[index] as SignatureBlock)
      index += 1
    }

    rendered.push(renderSignatureGroup(signatures, `signatures-${start}`))
  }

  return rendered
}

export function ContractDocument({
  resolved,
}: {
  resolved: ResolvedContract
}): ReactElement {
  return createElement(
    Document,
    { title: 'Lease Agreement', creator: 'm-proper', producer: 'm-proper' },
    createElement(
      Page,
      { size: 'A4', style: styles.page },
      ...renderBlocks(resolved.blocks),
      createElement(
        View,
        { fixed: true, style: styles.footer },
        createElement(Text, null, 'LEASE AGREEMENT'),
        createElement(Text, {
          render: ({
            pageNumber,
            totalPages,
          }: {
            pageNumber: number
            totalPages: number
          }) => `Page ${pageNumber} of ${totalPages}`,
        }),
      ),
    ),
  )
}
