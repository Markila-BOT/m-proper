// web/src/properties/lesseeStatus.ts
// Current/future/past is derived from the stored local calendar strings and
// the browser's local today; no stored flag and no UTC instant (design
// decision 2).
import type { PropertyLessee } from '../lib/domain.ts'

export type LesseeStatus = 'current' | 'future' | 'past'

export type LesseeDateRange = Pick<PropertyLessee, 'leaseStart' | 'leaseEnd'>

export function lesseeStatus(
  lessee: LesseeDateRange,
  today: string,
): LesseeStatus {
  if (lessee.leaseStart > today) return 'future'
  if (lessee.leaseEnd !== null && lessee.leaseEnd < today) return 'past'
  return 'current'
}

export type LesseeGroups = {
  current: PropertyLessee[]
  history: PropertyLessee[]
}

/** Splits one scope's lessees into current-first and the kept lease history. */
export function splitLesseesByStatus(
  lessees: readonly PropertyLessee[],
  today: string,
): LesseeGroups {
  const current: PropertyLessee[] = []
  const history: PropertyLessee[] = []

  for (const lessee of lessees) {
    if (lesseeStatus(lessee, today) === 'current') current.push(lessee)
    else history.push(lessee)
  }

  return { current, history }
}

/** The lessees attached to one property-level or unit-level scope. */
export function lesseesForScope(
  lessees: readonly PropertyLessee[],
  propertyId: string,
  unitId: string | null,
): PropertyLessee[] {
  return lessees.filter(
    (lessee) => lessee.propertyId === propertyId && lessee.unitId === unitId,
  )
}

export function leasePeriodLabel(lessee: LesseeDateRange): string {
  return lessee.leaseEnd === null
    ? `${lessee.leaseStart} – open-ended`
    : `${lessee.leaseStart} – ${lessee.leaseEnd}`
}

export type LesseeDetailLine = { label: string; value: string }

/** The present lessee details, omitting blank optional contact/address lines. */
export function lesseeDetailLines(
  lessee: Pick<
    PropertyLessee,
    | 'idType'
    | 'idNumber'
    | 'contactNumber'
    | 'previousAddress'
    | 'leaseStart'
    | 'leaseEnd'
  >,
): LesseeDetailLine[] {
  const lines: LesseeDetailLine[] = [
    { label: 'ID type', value: lessee.idType },
    { label: 'ID number', value: lessee.idNumber },
  ]
  const optional: Array<[string, string | null]> = [
    ['Contact number', lessee.contactNumber],
    ['Previous address', lessee.previousAddress],
  ]

  for (const [label, raw] of optional) {
    const value = raw?.trim() ?? ''

    if (value !== '') lines.push({ label, value })
  }

  lines.push({ label: 'Lease period', value: leasePeriodLabel(lessee) })

  return lines
}
