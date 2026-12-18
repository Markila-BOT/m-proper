# property-due-status

## Why

The Properties register answers what each property earns, but a landlord still has to open Reminders and scan rows to know when the next payment or rent is due and whether one has already slipped. The due day and the missed state should be visible where the property is read, using the payment reminders the landlord already maintains.

## What Changes

- Add a **Due status** reading to each Properties register line, derived from that property's existing **Payment reminder**s: the nearest pending due date (shown as the day of the month) and the reminder label it belongs to.
- Mark a property **Delayed** when any of its reminders has a pending occurrence due before the browser's local today; show a stamp-colored alert icon, the word "Delayed", and the count of missed reminders alongside the nearest due day.
- When a property has multiple reminders, show the nearest due item and any overdue count rather than listing every schedule; when a property has no pending reminder, show an honest empty mark rather than a fabricated due day.
- Keep the reading honest when the reminders fetch fails: name that due dates are unavailable instead of showing "no due" or a zero/dash that claims the schedule is empty.
- No API, schema, migration, or reminder-creation changes: the existing owner-scoped reminders list already returns `nextDueDate`, `dueDay`, and the property id.

## Capabilities

### New Capabilities

- `property-due-status`: the Properties register's due-day reading, nearest-due selection, delayed/overdue derivation under the Local-Date Rule, multiple-reminder summary, empty/loading/unreachable states, and accessible display of the day and delay.

### Modified Capabilities

- None. The properties HTTP contract, payment-reminders API, reminder lifecycle, and existing property management behavior are unchanged.

## Impact

- **Web UI** — `PropertiesList` gains a Due column and delayed mark; a pure derivation module under `web/src/properties/` turns the reminders list into per-property due readings; `usePaymentReminders` is reused for data.
- **Tests** — unit tests for nearest-due/overdue/count/empty/error derivations; acceptance scenarios on the Properties register for upcoming, delayed, multiple-reminder, and reminders-unavailable states; page object updates for the new cell.
- **Backend/data/dependencies** — none; no route, table, migration, or package change.

## Non-goals

- No new rent schedule, rent amount, or due-day field on properties; rent is represented by a payment reminder as it is today.
- No editing, marking paid, or creating reminders from the Properties register; those stay on Reminders.
- No notification, email, SMS, or push reminder.
- No changes to how Overdue is defined on the Reminders history (pending occurrence due before local today).
- No per-unit due schedule on the Properties register in this change.
