import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestContext } from 'node:test'

import { downloadBlob, downloadCSV } from './download.ts'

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

test('downloadBlob clicks an anchor for the blob and revokes its URL', (t) => {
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
  const blob = new Blob(['%PDF-1.4'], { type: 'application/pdf' })

  downloadBlob(blob, 'rental-contract-one-2026-2027.pdf')

  assert.equal(created.length, 1)
  assert.equal(created[0], blob)
  assert.equal(anchors.length, 1)
  assert.equal(anchors[0].href, 'blob:contract')
  assert.equal(anchors[0].download, 'rental-contract-one-2026-2027.pdf')
  assert.equal(anchors[0].clicks, 1)
  assert.deepEqual(revoked, ['blob:contract'])
})

test('downloadCSV still downloads a text/csv blob under its filename', async (t) => {
  const created: Blob[] = []
  const revoked: string[] = []

  t.mock.method(URL, 'createObjectURL', (blob: Blob) => {
    created.push(blob)
    return 'blob:ledger'
  })
  t.mock.method(URL, 'revokeObjectURL', (url: string) => {
    revoked.push(url)
  })

  const anchors = installFakeDocument(t)

  downloadCSV('date,amount\n2026-01-01,100', 'landlord-ledger.csv')

  assert.equal(created.length, 1)
  assert.equal(created[0].type, 'text/csv')
  assert.equal(await created[0].text(), 'date,amount\n2026-01-01,100')
  assert.equal(anchors[0].download, 'landlord-ledger.csv')
  assert.equal(anchors[0].clicks, 1)
  assert.deepEqual(revoked, ['blob:ledger'])
})
