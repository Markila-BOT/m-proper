// web/src/components/LegacyLedgerNotice.tsx
// The one-time notice for the retired browser ledger, mounted inside the
// ledger surface. It reads the old key exactly once, on this load, and says
// what the app can honestly do with it: export the old rows as CSV, then
// discard, or discard after an explicit confirmation. Nothing is imported.
// A payload it cannot read is named as unreadable — never half-read — and
// can still be discarded. The notice is a ruled entry in the passbook, not a
// toast or a dialog; only the discard confirmation is a second inline step.
import { useEffect, useId, useRef, useState } from 'react'

import { localDateString } from '../lib/format'
import { downloadCSV } from '../lib/download'
import { toCSV } from '../transactions'
import {
  LEGACY_LEDGER_KEY,
  canDiscardLegacyLedger,
  readLegacyLedger,
} from '../transactions/legacyLedger'
import type { LegacyDiscardBasis } from '../transactions/legacyLedger'
import type { Property } from '../types/properties'
import type { Transaction } from '../types/transactions'

type LegacyLedgerNoticeState =
  | { kind: 'hidden' }
  | { kind: 'readable'; entries: Transaction[] }
  | { kind: 'malformed' }

type LegacyLedgerNoticeProps = {
  // The ledger's own properties, so the exported CSV names the property of
  // each old row exactly as the old export did.
  properties: Property[]
}

export function LegacyLedgerNotice({ properties }: LegacyLedgerNoticeProps) {
  const [notice, setNotice] = useState<LegacyLedgerNoticeState>({
    kind: 'hidden',
  })
  const [isConfirming, setIsConfirming] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const titleId = useId()
  const discardTriggerRef = useRef<HTMLButtonElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)

  // The old key is read here and nowhere else in the server-backed app.
  // This runs after hydration, once per mount: the absent and empty cases
  // have nothing to offer, so the notice stays out of the page.
  useEffect(() => {
    let raw: string | null = null
    try {
      raw = window.localStorage.getItem(LEGACY_LEDGER_KEY)
    } catch {
      return
    }
    const read = readLegacyLedger(raw)
    if (read.kind === 'readable') {
      setNotice({ kind: 'readable', entries: read.entries })
    } else if (read.kind === 'malformed') {
      setNotice({ kind: 'malformed' })
    }
  }, [])

  // Focus discipline as the delete confirms keep it: Keep receives focus
  // when the confirmation opens, and the trigger gets it back on cancel.
  // The trigger unmounts while confirming, so the return happens after the
  // close renders — never on the notice's first paint.
  useEffect(() => {
    if (isConfirming) {
      wasConfirming.current = true
      keepRef.current?.focus()
      return
    }
    if (wasConfirming.current) discardTriggerRef.current?.focus()
  }, [isConfirming])

  const discard = (basis: LegacyDiscardBasis | null) => {
    if (!canDiscardLegacyLedger(basis)) return
    try {
      window.localStorage.removeItem(LEGACY_LEDGER_KEY)
    } catch {
      setExportError(
        'The old entries could not be cleared from this browser. They are still here.',
      )
      return
    }
    // The key is gone, so the offer can never return after this load.
    setNotice({ kind: 'hidden' })
    setIsConfirming(false)
    setExportError(null)
  }

  const cancelDiscard = () => {
    setIsConfirming(false)
  }

  const exportEntries = (entries: Transaction[]) => {
    setExportError(null)
    try {
      // The old CSV, written by the same RFC-4180 writer as the ledger's
      // own export. The download completes before the key is cleared.
      downloadCSV(
        toCSV(entries, properties),
        `landlord-legacy-ledger-${localDateString()}.csv`,
      )
    } catch {
      setExportError(
        'The export could not be written — the old entries are still in this browser.',
      )
      return
    }
    discard('exported')
  }

  if (notice.kind === 'hidden') return null

  const readableEntries = notice.kind === 'readable' ? notice.entries : null
  const isReadable = readableEntries !== null
  const entryCount = readableEntries?.length ?? 0
  const entryWord = entryCount === 1 ? 'entry' : 'entries'

  return (
    <section
      aria-labelledby={titleId}
      data-legacy-ledger={isReadable ? 'readable' : 'malformed'}
      className="rule-totals rule-hairline py-4"
    >
      <h2
        id={titleId}
        className="font-sans text-caption font-semibold uppercase tracking-[0.16em] text-stamp"
      >
        {isReadable
          ? `Old local ledger · ${entryCount} ${entryWord}`
          : 'Old local ledger · unreadable'}
      </h2>

      {isReadable ? (
        <>
          <p className="mt-1 font-mono text-ledger text-ink">
            {entryCount === 1
              ? '1 old entry is still in this browser.'
              : `${entryCount} old entries are still in this browser.`}{' '}
            They are not imported into the server ledger.
          </p>
          <p className="mt-1 text-pretty font-sans text-caption text-ink-soft">
            Export writes them to a CSV file, then removes them from this
            browser. Continuing without exporting discards them here — they will
            not reach the ledger.
          </p>
        </>
      ) : (
        <>
          <p className="mt-1 font-mono text-ledger text-ink">
            The old data cannot be read.
          </p>
          <p className="mt-1 text-pretty font-sans text-caption text-ink-soft">
            It is not imported into the server ledger, and nothing in this
            browser has been changed. There is nothing to export; discarding
            clears the unreadable data.
          </p>
        </>
      )}

      {exportError !== null && (
        <p role="alert" className="mt-2 font-sans text-caption text-stamp">
          {exportError}
        </p>
      )}

      {isConfirming ? (
        <div
          role="group"
          aria-label={
            isReadable ? 'Discard the old entries?' : 'Discard the old data?'
          }
          onKeyDown={(event) => {
            if (event.key === 'Escape') cancelDiscard()
          }}
          className="mt-3 flex flex-wrap items-center gap-2.5 rounded-[2px] border border-rule px-2.5 py-1.5"
        >
          <span className="inline-block -rotate-2 rounded-[2px] border-[1.5px] border-stamp px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.18em] text-stamp">
            {isReadable
              ? `Discard ${entryCount} old ${entryWord}?`
              : 'Discard the unreadable data?'}
          </span>
          <span className="font-sans text-caption text-ink-soft">
            {isReadable
              ? 'No copy is kept in this browser after the discard.'
              : 'Nothing can be exported from it.'}
          </span>
          <button
            type="button"
            onClick={() => discard('confirmed')}
            className="rounded-[2px] bg-stamp px-2 py-0.5 font-sans text-caption font-semibold text-paper transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-print"
          >
            {isReadable ? 'Discard old entries' : 'Discard the old data'}
          </button>
          <button
            ref={keepRef}
            type="button"
            onClick={cancelDiscard}
            className="rounded-[2px] border border-rule px-2 py-0.5 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-print"
          >
            {isReadable ? 'Keep them' : 'Keep it'}
          </button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {readableEntries !== null && (
            <button
              type="button"
              onClick={() => exportEntries(readableEntries)}
              className="rounded-[2px] border border-print px-2.5 py-1 font-sans text-caption font-semibold text-ink transition-colors hover:bg-print-wash focus-visible:outline-2 focus-visible:outline-print"
            >
              Export old entries (CSV)
            </button>
          )}
          <button
            ref={discardTriggerRef}
            type="button"
            onClick={() => setIsConfirming(true)}
            className="rounded-[2px] border border-rule px-2.5 py-1 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-stamp focus-visible:outline-2 focus-visible:outline-print"
          >
            {isReadable ? 'Continue without exporting' : 'Discard the old data'}
          </button>
        </div>
      )}
    </section>
  )
}
