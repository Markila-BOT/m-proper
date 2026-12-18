// web/src/lib/download.ts
// The browser's file download, in one place: a Blob becomes a temporary object
// URL and a click on an anchor the document never shows. The ledger's export
// and the rental contract PDF both write through this.
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export function downloadCSV(csvContent: string, filename: string): void {
  downloadBlob(new Blob([csvContent], { type: 'text/csv' }), filename)
}
