// web/src/properties/dueStatus.ts
// The Properties register's due reading: derived from the owner's payment
// reminder summaries and the browser's local calendar day, never a stored
// flag or a UTC instant (design decisions 1 and 2).
import { formatDate } from '../lib/format.ts'

export type ReminderDueSummary = {
  propertyId: string
  labelName: string
  nextDueDate: string | null
}

export type DueReading =
  | { kind: 'empty'; reason: 'no-reminders' | 'nothing-pending' }
  | {
      kind: 'due'
      dueDate: string
      dayOfMonth: number
      labelName: string
      overdueCount: 0
    }
  | {
      kind: 'delayed'
      dueDate: string
      dayOfMonth: number
      labelName: string
      overdueCount: number
    }

/** The day named by a stored 'YYYY-MM-DD' string, never a UTC instant. */
export function calendarDayOfMonth(date: string): number {
  return Number(date.split('-')[2])
}

export function deriveDueReading(
  reminders: readonly ReminderDueSummary[],
  propertyId: string,
  today: string,
): DueReading {
  const own = reminders.filter((item) => item.propertyId === propertyId)
  if (own.length === 0) return { kind: 'empty', reason: 'no-reminders' }

  const pending = own
    .filter(
      (
        item,
      ): item is ReminderDueSummary & {
        nextDueDate: string
      } => item.nextDueDate !== null,
    )
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => {
      if (a.nextDueDate !== b.nextDueDate) {
        return a.nextDueDate < b.nextDueDate ? -1 : 1
      }
      if (a.labelName !== b.labelName) {
        return a.labelName < b.labelName ? -1 : 1
      }
      return a.index - b.index
    })

  if (pending.length === 0) {
    return { kind: 'empty', reason: 'nothing-pending' }
  }

  const nearest = pending[0]
  const overdueCount = pending.filter((item) => item.nextDueDate < today).length
  const reading = {
    dueDate: nearest.nextDueDate,
    dayOfMonth: calendarDayOfMonth(nearest.nextDueDate),
    labelName: nearest.labelName,
  }

  return overdueCount > 0
    ? { kind: 'delayed', ...reading, overdueCount }
    : { kind: 'due', ...reading, overdueCount: 0 }
}

export function ordinalDay(day: number): string {
  const mod100 = day % 100
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? 'th'
      : day % 10 === 1
        ? 'st'
        : day % 10 === 2
          ? 'nd'
          : day % 10 === 3
            ? 'rd'
            : 'th'
  return `${day}${suffix}`
}

export type DueCellInput =
  | { status: 'loading' }
  | { status: 'unavailable'; reason?: string }
  | { status: 'ready'; reading: DueReading }

export type DueCellPresentation = {
  kind: 'due' | 'delayed' | 'empty' | 'loading' | 'unavailable'
  primary: string
  secondary: string | null
  accessibleLabel: string
  title: string
}

const UNAVAILABLE_REASON = 'Payment reminders could not be loaded.'

export function dueCellPresentation(input: DueCellInput): DueCellPresentation {
  if (input.status === 'loading') {
    return {
      kind: 'loading',
      primary: 'Loading due dates…',
      secondary: null,
      accessibleLabel: 'Loading due dates…',
      title: 'Loading due dates…',
    }
  }

  if (input.status === 'unavailable') {
    const reason = input.reason?.trim() || UNAVAILABLE_REASON
    const accessibleLabel = `Due dates unavailable: ${reason}`
    return {
      kind: 'unavailable',
      primary: 'Due dates unavailable',
      secondary: reason,
      accessibleLabel,
      title: accessibleLabel,
    }
  }

  const { reading } = input
  if (reading.kind === 'empty') {
    const label =
      reading.reason === 'no-reminders'
        ? 'No payment reminders'
        : 'No pending payment due'
    return {
      kind: 'empty',
      primary: '—',
      secondary: null,
      accessibleLabel: label,
      title: label,
    }
  }

  const day = ordinalDay(reading.dayOfMonth)
  const nextDate = formatDate(reading.dueDate)
  if (reading.kind === 'delayed') {
    const reminders = reading.overdueCount === 1 ? 'reminder' : 'reminders'
    const accessibleLabel = `Delayed: ${reading.labelName} due on the ${day}, ${reading.overdueCount} payment ${reminders} past due, oldest due ${nextDate}`
    return {
      kind: 'delayed',
      primary: `${day} · Delayed`,
      secondary: `${reading.labelName} · ${reading.overdueCount} missed`,
      accessibleLabel,
      title: accessibleLabel,
    }
  }

  const accessibleLabel = `${reading.labelName} due on the ${day}, next due ${nextDate}`
  return {
    kind: 'due',
    primary: day,
    secondary: `${reading.labelName} · ${nextDate}`,
    accessibleLabel,
    title: accessibleLabel,
  }
}
