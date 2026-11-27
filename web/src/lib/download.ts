// web/src/lib/download.ts
// The browser's file download, in one place: a CSV string becomes a Blob, a
// temporary object URL, and a click on an anchor the document never shows.
// Both the ledger's own export and the one-time legacy export write through
// this, so the download dance exists once.
export function downloadCSV(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}
