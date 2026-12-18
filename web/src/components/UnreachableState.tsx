// web/src/components/UnreachableState.tsx
// The one shared unreachable state. Three surfaces once printed the
// silent zero when the properties fetch rejected — an empty rail, an
// empty register, ₱0.00 totals, indistinguishable from an empty ledger
// while the fetch failed saying nothing. One state now names what
// happened at all three mounts: an ink status line in the caption idiom,
// part of the page itself (never a modal, never a toast that vanishes),
// naming the problem and the recovery. It is a status condition, not a
// state mark — the ink voice, never stamp red.
//
// Every mount renders this same component, so `data-unreachable` keys it
// structurally and role="status" lets assistive tech announce it; the
// acceptance suite asserts that marker, never the prose, leaving the
// exact words to the voice. The ledger's own mounts (the sheet and the
// totals strip) carry `surface="transactions"`, because a failed ledger
// fetch is a different fact from a failed property fetch.

type UnreachableSurface =
  'properties' | 'transactions' | 'labels' | 'reminders' | 'lessees'

type UnreachableStateProps = {
  // The mount's own placement (the totals strip passes ml-auto so the
  // state takes the scope-note slot); the voice stays the component's.
  className?: string
  // Which fetch failed — the structural marker the suite keys on.
  surface?: UnreachableSurface
  // The ledger's mounts offer the retry the ledger's failure state names;
  // the properties mounts keep their reload wording.
  onRetry?: () => void
}

const PROSE: Record<UnreachableSurface, string> = {
  properties: 'The ledger server is unreachable — start the API, then reload.',
  transactions:
    'The ledger server is unreachable — the entries cannot be shown. Start the API, then try again.',
  labels:
    'The reminders server is unreachable — the payment labels cannot be shown. Start the API, then try again.',
  reminders:
    'The reminders server is unreachable — the reminders and their payment history cannot be shown. Start the API, then try again.',
  lessees:
    'The lessees server is unreachable — the lessees cannot be shown. Start the API, then try again.',
}

export function UnreachableState({
  className = '',
  surface = 'properties',
  onRetry,
}: UnreachableStateProps) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${className}`}>
      <p
        role="status"
        data-unreachable={surface}
        className="font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink"
      >
        {PROSE[surface]}
      </p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-[2px] border border-rule px-2 py-0.5 font-sans text-caption font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-print"
        >
          Try again
        </button>
      ) : null}
    </div>
  )
}

export default UnreachableState
