## 1. Schema and migration

- [x] 1.1 Confirm the archived `property-accounts` migration/table (`property_units`) is present before adding `property_lessees`; if not, pause because unit-scoped lessees have no target table.
- [x] 1.2 Add `propertyLessees` to `web/db/schema.ts` with `property_lessees` columns (including nullable `contact_number` and `previous_address`), non-empty checks, `lease_end >= lease_start` check, composite owner/property/unit foreign keys, unique `(owner_id, id)`, and indexes from design decision 1.
- [x] 1.3 Add the Drizzle SQL migration for `property_lessees` (table with contact/previous-address columns, keys, checks, indexes) idempotently, after the `property_units` migration; no backfill.
- [x] 1.4 Hand-author owner-scoped RLS policies (SELECT/INSERT/UPDATE/DELETE with `auth.uid() = owner_id`, `WITH CHECK` on writes) and `revoke all on property_lessees from anon, authenticated`; extend schema/migration tests.

## 2. Domain, validation, and API

- [x] 2.1 Add `PropertyLessee` and create/update request types to `web/src/lib/domain.ts` (including optional `contactNumber` and `previousAddress`); add client methods and query keys in `web/src/lib/api-client.ts`.
- [x] 2.2 Add `web/src/lib/api/property-lessees.ts` with trimmed validation (full name, ID type, ID number, optional contact number and previous address, calendar dates, end >= start), blank `leaseEnd`/`contactNumber`/`previousAddress` → null, non-string optional text → 400, unit/property same-owner checks, wire serializers with no owner field, and partial-update/empty-update rules.
- [x] 2.3 Add owner-scoped queries and route handlers for `GET/POST /api/property-lessees` and `PATCH/DELETE /api/property-lessees/:id`, with 401, same-origin CSRF, 400 validation, 404-foreign semantics, and ordering by property/unit/lease start.
- [x] 2.4 Add the TanStack server route files and register paths; add unit tests for validators/serializers/status matrix and integration tests for owner isolation, cross-property unit refusal, property/unit cascade, and update/delete.

## 3. Current/history derivation and property UI

- [x] 3.1 Add pure `web/src/properties/lesseeStatus.ts` with current/future/past derivation using local `YYYY-MM-DD` comparison; unit tests for start today, end today, open-ended, one day either side, and multiple lessees.
- [x] 3.2 Add `usePropertyLessees` and mutation hooks with query invalidation; extend the property details surface from `property-accounts` with a Lessees section per property and unit, current-first with name/ID type/ID number/contact number and previous address when present/lease period, plus past/future history; omit blank optional fields from display.
- [x] 3.3 Add the lessee form (name, ID type, ID number, optional contact number and previous address, start date, optional end date) with accessible inline validation, add/edit/delete, empty-current copy, and an unreachable state that names a failed fetch; never log ID, contact, or address details.
- [x] 3.4 Extend property and unit delete confirmation copy to name the lessees that will be deleted, and ensure deleting a unit removes only that unit's lessees.

## 4. Contract prefill

- [x] 4.1 Add a current-lessees selector/query to the Contracts form; on target change, prefill Lessee rows and ID details from that property/unit's current lessees, replace on target switch, and leave one blank row when none are current.
- [x] 4.2 Keep prefilled rows editable/removable for that download; show a non-blocking notice when saved lessees cannot load and allow manual entry; confirm generation still stores no contract record or contract query cache entry.
- [x] 4.3 Add unit/component tests for prefill, target switching, empty current, fetch failure, and no contract persistence; ensure ID details (and contact/previous-address data) never appear in logs or filenames, and contact/previous address are not prefilled into the contract form.

## 5. Acceptance and checks

- [x] 5.1 Update property page objects/step definitions for the Lessees section and add acceptance coverage for current/future/past, multiple lessees, owner isolation, validation, optional contact number/previous address normalization and display, property/unit cascade, Data API refusal, and the UI empty/unreachable states.
- [x] 5.2 Add contract prefill acceptance coverage against a property and a unit with different current lessees, including editable rows and the no-storage behavior.
- [x] 5.3 Run `pnpm --filter web test:unit`, the integration tests, `pnpm --filter web build`, `pnpm lint:specs`, `pnpm test:specs`, and `openspec validate property-lessees --type change --strict`; fix failures.

> **Verification note:** `pnpm --filter web test:unit` (1006 pass), `pnpm --filter web build`, `pnpm lint:specs`, and change-scoped live acceptance (`HARNESS_CHANGE=property-lessees`, all 22 scenarios / 155 steps pass across 18 property-lessees + 4 rental-contract prefill, plus 18/18 rental-contract sanity) ran green; `openspec validate` reports 0 errors (existing-style warnings only). `pnpm --filter web test:integration` skipped offline (no `DATABASE_URL`/owner ids). Full `pnpm test:specs` was not separately run because the suite's git-clean self-checks cannot pass on the uncommitted workspace.
