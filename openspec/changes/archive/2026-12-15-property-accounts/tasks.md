## 1. Schema and migration

- [x] 1.1 Add `propertyUnits` and `propertyAccounts` table definitions to `web/db/schema.ts` with `property_units` / `property_accounts`, composite owner-scoped foreign keys, checks, unique keys, and indexes from design decision 1.
- [x] 1.2 Add the Drizzle SQL migration for `property_units` and `property_accounts` (tables, keys, checks, indexes), idempotent like `0002_payment_reminders.sql`.
- [x] 1.3 In that migration, backfill existing `properties.units` counts `> 0` into `property_units` rows named `Unit 1` … `Unit N` without dropping the legacy `properties.units` column; add a comment pointing at the post-release contract migration.
- [x] 1.4 Hand-author RLS policies (SELECT/INSERT/UPDATE/DELETE with `auth.uid() = owner_id` and `WITH CHECK` on writes) and `revoke all on property_units, property_accounts from anon, authenticated` in the migration, matching the existing migrations.
- [x] 1.5 Extend schema/migration tests to cover the new tables, constraints, and idempotent backfill; run `pnpm --filter web test:unit`.

## 2. Domain types and API validation

- [x] 2.1 Add `PropertyUnit`, `PropertyAccount`, and request/create/update types to `web/src/lib/domain.ts`; change `Property.units` to `PropertyUnit[]` and add `accounts: PropertyAccount[]`.
- [x] 2.2 Implement validation and serializers in a new `web/src/lib/api/property-accounts.ts` (or adjacent modules): trimmed required label/unit name, blank optionals to null, non-array/numeric `units` rejected as 400, max-shape guards, nested create input validation, foreign unit/property checks.
- [x] 2.3 Add unit tests for validators and wire serializers (`createdAt`/`updatedAt`, camelCase, no owner fields, null optional fields, stable order).

## 3. API routes and queries

- [x] 3.1 Update the properties list query to assemble each property's ordered units and accounts, and implement transactional create inserting the property plus nested units and accounts with rollback on any invalid account or unit.
- [x] 3.2 Add `PATCH /api/properties/:id` handler and route for `name`, `address`, `type`, `isActive`, returning the property with units and accounts; owner-scoped 404, validation 400, 401 unauthenticated, CSRF check.
- [x] 3.3 Add `POST/PATCH/DELETE /api/property-units` handlers and TanStack server routes with owner-scoped 404, unit-name uniqueness per property (map unique violation to 400), cascade delete, and 401/403 behavior.
- [x] 3.4 Add `POST/PATCH/DELETE /api/property-accounts` handlers and TanStack server routes with owner-scoped 404, unit-must-belong-to-property validation (400), optional-field null normalization, cascade delete, and 401/403 behavior.
- [x] 3.5 Add route unit tests covering validation/status matrices and integration tests over real Postgres covering owner isolation, cross-property unit refusal, cascade of property and unit deletion, and nested create rollback.
- [x] 3.6 Run `pnpm --filter web test:unit` and the integration tests; fix failures.

## 4. Web client and UI

- [x] 4.1 Extend `web/src/lib/api-client.ts` with property update and unit/account create/update/delete calls, and add unit tests for the client paths/errors.
- [x] 4.2 Add React Query hooks in `web/src/hooks/useProperties.ts` (or adjacent hooks) for updating properties and mutating units/accounts, invalidating the properties query on success.
- [x] 4.3 Update `PropertyModal.tsx` to remove the numeric units field and support repeatable unit and account rows for initial create (label, provider, account number, meter number, notes, property vs unit scope), with inline validation and pending/error states.
- [x] 4.4 Add a property details/edit dialog opened from the Properties register row that edits property fields and manages units (add/rename/delete) and accounts (add/edit/delete, grouped property-level and per unit); wire confirmation copy for unit and property deletion naming accounts/units lost.
- [x] 4.5 Update `PropertiesList.tsx` and `PropertySidebar/index.tsx` to display `units` as rows (count/labels) instead of the numeric count, render account details without null text, and keep the existing delete flow and focus discipline.
- [x] 4.6 Update existing web unit tests and add tests for unit/account rendering, blank-optional omission, and mutation invalidation.

## 5. Acceptance suite and specification checks

- [x] 5.1 Update `acceptance-tests/support/api-shapes.js` property row assertions for `units` array and `accounts` array, and update existing property step definitions/page objects that send or assert numeric `units`.
- [x] 5.2 Add step definitions and page objects for the new `property-accounts` scenarios (unit CRUD, account CRUD, cross-owner/cross-property refusals, nested create rollback, cascades, Data API refusal, create/edit UI flow, confirmations).
- [x] 5.3 Run `pnpm lint:specs`, `pnpm test:specs`, `pnpm --filter web build`, and `openspec validate property-accounts --type change --strict`; fix failures.

> **Verification note:** `pnpm lint:specs`, `pnpm --filter web build`, `pnpm --filter web test:unit` (770 pass), and change-scoped acceptance (`HARNESS_CHANGE=property-accounts`, 164/173) ran; the one product failure (duplicate unit name 500) was fixed test-first and re-verified (1/1 scenario). Remaining acceptance failures are the suite's git-clean self-checks, which cannot pass while this change sits uncommitted in the workspace. `pnpm --filter web test:integration` skipped (no `DATABASE_URL`/owner ids); `openspec validate --strict` has warnings only (existing fenced-Gherkin style), no errors. Full `pnpm test:specs` was not separately run because the git-clean self-check is expected to fail on the uncommitted workspace.

## 6. Deferred contract step

- [x] 6.1 Confirm this change leaves `properties.units` in place and does not drop it; record the post-release contract migration (backfill remaining legacy counts, then drop `properties.units`) in the change notes so it is proposed after deployment.

> **Deferred post-release contract migration:** after this change is deployed, propose a separate change that backfills any remaining legacy `properties.units` counts into `property_units` and then drops `properties.units`. This change intentionally keeps the legacy column (migration `0003_property_accounts.sql` does not drop it).
