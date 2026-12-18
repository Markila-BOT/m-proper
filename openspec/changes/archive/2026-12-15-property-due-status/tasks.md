## 1. Due-status derivation

- [x] 1.1 Add `web/src/properties/dueStatus.ts` with the `DueReading` type and a pure per-property derivation over reminder summaries (`propertyId`, `labelName`, `nextDueDate`) and the local today string.
- [x] 1.2 Implement nearest pending selection (earliest `nextDueDate`, stable label tie-break), local-calendar overdue comparison (`< today`), overdue count, ordinal day-of-month, and the empty reasons `no-reminders` vs `nothing-pending`.
- [x] 1.3 Add unit tests covering upcoming, delayed, multiple reminders, due today, no reminders, no pending dates, another property's reminders excluded, tie-break stability, and day parsing without UTC shifts.

## 2. Properties register rendering

- [x] 2.1 Add a Due column to `web/src/components/PropertiesList.tsx` between Units and Net, adjust the register min-width/column budget, and render the four states: due, delayed, empty, and loading/unavailable.
- [x] 2.2 Render the due state as the ordinal day with the reminder label and formatted next date; render the delayed state with a stamp-colored `FiAlertCircle` (aria-hidden), visible "Delayed", the day, and `N missed`; distinguish empty reasons accessibly.
- [x] 2.3 Wire `usePaymentReminders()` into the register, group reminders by property in a `useMemo`, and make a reminders error override any stale cached data with "Due dates unavailable" in every due cell while leaving the register/money columns intact; make loading show "Loading due dates…".
- [x] 2.4 Give each due cell a full accessible name (day, label, next date or delayed count) and confirm the icon/color is never the only signal; keep the frozen-name and horizontal-scroll behavior.

## 3. Tests and acceptance

- [x] 3.1 Add or update component tests for the Due cell states and accessible names, and verify `PropertiesList` does not regress existing loading/error/delete behavior.
- [x] 3.2 Update `acceptance-tests/pages/properties-view.js` with due-cell helpers and add step definitions/scenarios for upcoming, due today, delayed with count, multiple reminders, no reminders, and reminders-unavailable states using existing reminder fixtures.
- [x] 3.3 Run `pnpm --filter web test:unit`, `pnpm --filter web build`, `pnpm lint:specs`, `pnpm test:specs`, and `openspec validate property-due-status --type change --strict`; fix failures.

> **Verification note:** `pnpm --filter web test:unit` (1021 pass), `pnpm --filter web build`, `pnpm lint:specs`, and change-scoped live acceptance (`HARNESS_CHANGE=property-due-status`, 11/11 scenarios / 77/77 steps) ran green; `openspec validate` reports 0 errors (existing-style warnings only). Full `pnpm test:specs` was not separately run because the suite's git-clean self-checks cannot pass on the uncommitted workspace.
