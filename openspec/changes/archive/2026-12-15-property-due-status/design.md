# property-due-status — Design

## Context

`PropertiesList` is the ruled register at `/properties`: one row per property with type, units, net/income/expenses, Active/Inactive status, and the delete control. Payment reminders already live in the owner-scoped reminders API. `GET /api/payment-reminders` returns each reminder's `propertyId`, `labelName`, `dueDay`, and `nextDueDate`, where `nextDueDate` is the minimum due date among that reminder's `pending` occurrences (paid and skipped excluded). The Reminders history defines **Overdue** as a pending occurrence whose `YYYY-MM-DD` due date is before the browser's local today (the Local-Date Rule, ADR-0002's executable-spec context and the reminders implementation). No server field or flag is needed: the register can derive the due reading from the reminders already fetched for the owner.

Notable in-force ADRs: ADR-0002 executable specs, ADR-0003 URL as state, ADR-0004 bounded glass/no glass on content, ADR-0008 owner scoping, ADR-0010 TanStack server routes, ADR-0011 Drizzle/migrations (untouched), ADR-0013 release (no migration). ADR-0016 is proposed and not in force and does not affect this reading.

## Goals / Non-Goals

**Goals**

- Show the nearest pending due day and its reminder label on each property line.
- Mark a property Delayed with an alert icon, the word, and the past-due reminder count.
- Summarize multiple reminders without widening into a schedule list.
- Stay honest while reminders load or fail, and keep the mark accessible.

**Non-Goals**

- No new rent/due-day property field, reminder creation/editing/mark-paid, notifications, per-unit schedules, or reminder API/schema change.

## Decisions

### 1. A pure per-property derivation over the existing reminders list

Add `web/src/properties/dueStatus.ts` with a pure function:

```ts
type DueReading =
  | { kind: 'empty'; reason: 'no-reminders' | 'nothing-pending' }
  | { kind: 'due'; dueDate: string; dayOfMonth: number; labelName: string; overdueCount: 0 }
  | { kind: 'delayed'; dueDate: string; dayOfMonth: number; labelName: string; overdueCount: number }
```

Inputs: the reminder summaries (`propertyId`, `labelName`, `nextDueDate`), the property id, and the local-day string. Filter to the property and to non-null `nextDueDate`, sort ascending by date then label for stability, take the earliest as the nearest due item, and count items whose date is `< today`. `overdueCount > 0` produces `delayed`; zero produces `due`. No candidates with reminders present produces `nothing-pending`; no reminders at all produces `no-reminders`. `dayOfMonth` is parsed from the stored date's own day part, never a `Date` instant.

**Why:** one tested rule keeps the register's reading consistent with the reminder history and avoids duplicating date logic in JSX. **Alternative:** a server-computed property due status (rejected: needs a new API field/query for a presentation concern and duplicates the existing `nextDueDate` contract); computing in the cell (rejected: untestable and easy to drift).

### 2. Nearest means the earliest pending due date, not the closest future date

For multiple reminders, "nearest" is the earliest pending due date across the property. If anything is overdue, that earliest date is overdue, so the primary item is the most urgent one; the delayed count names how many reminders are past due. A property with only future reminders shows the soonest upcoming one. This matches the request's "day of the month the payment or rent should be done" while keeping the row to one schedule summary.

**Alternative:** show the closest future due plus overdue count separately (rejected: hides the most urgent overdue date and makes the primary reading ambiguous).

### 3. A Due column with an honest four-state cell

Add a `Due` column after `Units`, before the Net money rail, widening the register's fixed budget (min-width 55rem → ~61rem, column ~9rem). The cell renders:

- **Due:** the ordinal day (`15th`) in mono, with `Rent · Jun 15` as the label/date line; the exact date is derived with `formatDate` from the stored calendar string.
- **Delayed:** a stamp-colored `FiAlertCircle` (`aria-hidden`), the visible word **Delayed**, the ordinal day, and `N missed` with the label; e.g. `15th · Delayed` and `Rent · 2 missed`. The count is the number of the property's past-due reminders.
- **Empty:** an em dash `—` with an accessible label distinguishing "No payment reminders" from "No pending payment due"; never a made-up day.
- **Unavailable / loading:** reminders fetch failed → "Due dates unavailable" with a short reason; loading → "Loading due dates…". Neither state renders the empty mark or a Delayed claim.

The cell's accessible name states the full reading, for example "Rent due on the 15th, next due June 15" or "Delayed: 2 payment reminders past due, oldest due June 5". The icon is not the only signal; color is not the only signal.

### 4. Reuse the reminders query and keep failures scoped to the cell

`PropertiesList` calls `usePaymentReminders()` (the existing hook, which already passes local today and invalidates with reminder mutations) and groups reminders by `propertyId` in a `useMemo`. The properties and ledger queries keep their existing loading/error handling. A reminders `error` makes every due cell read unavailable, even if a stale cached list exists, because a failed fetch cannot certify the schedule; a loading reminders query shows the loading state. A reminders failure must not hide the register or the money columns, and it must not read as "no reminders".

### 5. No data, API, or dependency change

No route, Drizzle schema/migration, or package is added. The only changes are the pure module and the register rendering/tests. The due reading is derived client-side from the owner-scoped reminders response, so owner isolation is inherited from the existing route and never broadens what the Properties page reads.

## Risks / Trade-offs

- **Reminder list size grows** → grouping is O(n) over the owner's reminders in a `useMemo`; the register already handles the property list in memory.
- **`nextDueDate` semantics drift** → the derivation consumes the documented minimum-pending date; a reminder API change that redefines it must update this module's tests and spec.
- **Stale cached reminders after a failed refetch** → error state overrides the cell reading; the register names due dates unavailable instead of printing stale days.
- **Row density/wrapping** → the Due column has a fixed budget and two short lines; the register keeps its horizontal scroll on small screens and the frozen name column.
- **Time zone at day boundary** → all comparisons use the local calendar string; no `toISOString` is used for the due reading.

## Migration Plan

No migration or data change. Ship the module, register column, unit tests, and acceptance coverage with the existing release flow. Rollback is a code revert; no stored state changes.

## Open Questions

None blocking. Recorded assumption: "nearest" follows the earliest pending due date, and the delayed count counts reminders (one pending due date per reminder), not individual occurrences.
