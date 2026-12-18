# property-accounts — Design

## Context

`properties` currently stores `name`, `address`, `type`, `units` (a nullable integer count), and `isActive`. There is no property update route; the Properties UI creates and deletes only. The app is one TanStack Start server over Supabase Postgres, with Drizzle owning the schema and migrations and hand-authored SQL keeping the security layer (ADR-0011). The app connects as the table owner, and every route scopes by the verified owner from the session cookie (ADR-0008, ADR-0010). New tables must also carry owner-scoped RLS policies and `anon`/`authenticated` grant revokes as **RLS defense**.

The product needs to record utility and tax identifiers for a property and for each of its units: electricity (for example Meralco), water (for example Maynilad with contract account and meter number), internet, property tax (TDN), and any similar account. These identifiers are sensitive financial-adjacent records, so owner isolation and closed direct Data API access matter.

Relevant in-force ADRs: ADR-0001 dependency policy, ADR-0002 executable specs, ADR-0003 URL as state, ADR-0004 glass material policy, ADR-0005 payment reminders, ADR-0006 property deletion cascade, ADR-0008 per-landlord ownership, ADR-0009 server ledger, ADR-0010 TanStack server routes, ADR-0011 Drizzle owns schema, ADR-0013 release branch and forward-only migrations, ADR-0014 free-tier connections. ADR-0015 is proposed, not yet accepted, and does not constrain this design.

## Goals / Non-Goals

**Goals**

- Represent units as explicit owner-scoped rows, replacing the numeric count.
- Store a flexible, ordered list of property accounts attached to a property or to one of its units.
- Expose owner-scoped create/list/update/delete routes with the existing JSON envelope, validation, and 404-for-foreign semantics.
- Keep units and accounts isolated per owner and closed to the direct Data API.
- Support creating a property with initial units/accounts, editing property fields, and managing units/accounts from the Properties UI.
- Keep migrations forward-only and compatible with the previous deployment during release (ADR-0013).

**Non-Goals**

- No fixed per-utility columns, provider integrations, or bill/payment automation.
- No sharing with tenants, co-owners, or accountants.
- No Data API access, no secret vault/encryption product beyond owner-scoped access and RLS defense.
- No drag-and-drop ordering, bulk editing, import, or attachments.

## Container View

```mermaid
flowchart LR
  B[Landlord browser]
  subgraph App[TanStack Start app]
    UI[Properties UI<br/>create/edit dialogs, register details]
    R[Server routes<br/>/api/properties, /api/property-units, /api/property-accounts]
    A[Session identity<br/>cookie + JWKS verification]
  end
  DB[(Supabase Postgres<br/>properties, property_units, property_accounts)]

  B -->|session cookie| UI
  UI -->|JSON envelope| R
  R -->|verified owner| A
  R -->|Drizzle over postgres, owner predicate| DB
```

- The browser talks only to the app's own origin routes; the routes own every read/write.
- The verified owner from the session cookie is attached to every query and insert; the client-supplied owner is ignored.
- `property_units` and `property_accounts` reference `properties` through same-owner composite keys, so cross-owner references fail at the database as well as the route.

## Decisions

### 1. Normalized `property_units` and `property_accounts` tables, not fixed columns or JSONB

Use two tables:

- `property_units`: `id uuid pk`, `owner_id uuid not null` → `auth.users` cascade, `property_id uuid not null`, `name text not null`, `created_at`, `updated_at`, unique `(owner_id, id)`, unique `(property_id, lower(name))`, unique `(id, property_id, owner_id)` as the target for account scope, check `length(btrim(name)) > 0`, composite FK `(property_id, owner_id)` → `properties(id, owner_id)` cascade, indexes on `owner_id` and `property_id`.
- `property_accounts`: `id uuid pk`, `owner_id uuid not null` → `auth.users` cascade, `property_id uuid not null`, `unit_id uuid null`, `label text not null`, `provider text`, `account_number text`, `meter_number text`, `notes text`, `created_at`, `updated_at`, check `length(btrim(label)) > 0`, composite FK `(property_id, owner_id)` → `properties(id, owner_id)` cascade, composite FK `(unit_id, property_id, owner_id)` → `property_units(id, property_id, owner_id)` cascade, unique `(owner_id, id)`, indexes on `owner_id`, `property_id`, and `unit_id`.

**Why:** the flexible list needs any number of accounts (multiple meters, water and electricity, tax) with optional fields; foreign keys and cascades keep integrity; per-row ownership matches every other table; RLS policies stay simple owner predicates. **Alternatives:** fixed per-utility columns (rejected: cannot express multiple accounts, provider variation like Meralco/Maynilad, or per-unit replication); a JSONB array on `properties` (rejected: no referential integrity, no unit-scoped cascade, validation lives only in route code, harder RLS).

The composite unit reference uses Postgres `MATCH SIMPLE`: when `unit_id` is null the three-column FK is skipped and the separate `(property_id, owner_id)` FK still enforces ownership; when `unit_id` is present, all three must match one unit row, so the unit must belong to the same property and owner.

### 2. Units replace the numeric count; expand/contract migration

Backfill every existing property's numeric `units` into rows named `Unit 1` … `Unit N` using `generate_series(1, units)` for `units > 0`. Keep the legacy `properties.units` column nullable and untouched in this change's migration so the previous deployed code can still read/write it during the release window (ADR-0013). The new code stops selecting or writing `properties.units`, and the API rejects a numeric `units` value as invalid.

A follow-up contract migration, after the new code has been deployed, backfills any remaining legacy counts written during the rollout window and drops the legacy column. The migration is idempotent and forward-only.

**Why:** dropping the column in the same migration that adds the replacement breaks the old deployment between migrate and release completion. **Alternative:** drop immediately (rejected: violates ADR-0013 compatibility); keep the count permanently (rejected: two sources of truth).

### 3. Wire contract and routes

Property list/create responses carry:

- `units: [{ id, propertyId, name, createdAt, updatedAt }]` ordered by `created_at` (stable creation order), and
- `accounts: [{ id, propertyId, unitId, label, provider, accountNumber, meterNumber, notes, createdAt, updatedAt }]` ordered by `created_at`, with blank optionals as `null`.

Routes:

- `PATCH /api/properties/:id` — update `name`, `address`, `type`, `isActive`; returns the property with nested units/accounts.
- `POST /api/property-units` — `{ propertyId, name }`; `PATCH /api/property-units/:id` — `{ name }`; `DELETE /api/property-units/:id`.
- `POST /api/property-accounts` — `{ propertyId, unitId?, label, provider?, accountNumber?, meterNumber?, notes? }`; `PATCH /api/property-accounts/:id` — any of `label`, `provider`, `accountNumber`, `meterNumber`, `notes`, `unitId`; `DELETE /api/property-accounts/:id`.

`POST /api/properties` also accepts optional `units: [{ name, accounts?: [...] }]` and top-level `accounts: [...]`, validated before any write and inserted in one database transaction with the property. All string fields are trimmed; blank optional fields become `null`; blank required fields answer 400. Duplicate unit names within a property answer 400 (route pre-check plus unique-index violation mapping). A foreign or unknown property/unit/account answers 404 on update/delete and is excluded on list/create; an account naming a unit from another property answers 400. Unauthenticated requests answer 401 and mutating requests keep the existing same-origin CSRF check.

**Why separate resources:** payment labels/reminders already follow the collection-plus-`/:id` route pattern; small focused PATCH/DELETE calls avoid whole-property rewrite conflicts during edit. Nested create stays atomic because the create form can submit units and accounts with the property in one step.

### 4. Cascade deletion and honest confirmations

- Deleting a property cascades to `property_units` and `property_accounts` (both direct and through units) via the database foreign keys, alongside existing ledger and payment-record cascades.
- Deleting a unit cascades only its unit-level accounts; property-level accounts and sibling units remain.
- The property delete confirmation names the units and accounts that will be lost using the counts already loaded in the property list. The unit delete confirmation names the accounts attached to that unit.

### 5. Security: RLS defense and no client grants

Both new tables get `ROW LEVEL SECURITY` enabled, owner policies for `SELECT`, `INSERT`, `UPDATE`, and `DELETE` using `auth.uid() = owner_id` with `WITH CHECK` on writes, and `revoke all on property_units, property_accounts from anon, authenticated`. These statements are hand-authored in the Drizzle SQL migration (drizzle-kit cannot model them, ADR-0011). Routes never return `ownerId`, never log account bodies or identifiers, and keep queries scoped by the verified owner predicate. The Data API stays disabled and is re-verified by the acceptance probe.

### 6. UI composition

The Properties register adds a details/edit action per row (the delete control keeps its reserved trailing cell). The property dialog shows the property fields and two sections: Units (add, rename, delete) and Accounts (grouped by property-level and per unit; add/edit/delete with label, provider, account number, meter number, notes, and scope select). The existing Add Property modal keeps property fields and gains repeatable unit and account rows. React Query mutations invalidate the properties query after success. Blank optional fields are not rendered as text; account details are shown in the property details surface rather than widening the ruled register line.

## Risks / Trade-offs

- **Rollout window drops counts from old clients** → legacy column stays during rollout; follow-up contract migration backfills any remaining counts before dropping it.
- **Sensitive identifiers leaked in logs or responses** → no ownerId, no request-body logging, owner-scoped routes, RLS defense, acceptance check for cross-owner invisibility and closed Data API.
- **Duplicate unit name race** → unique index `(property_id, lower(name))`; map unique violation to the same 400 validation response.
- **Cross-owner or cross-property unit reference** → composite same-owner FK plus route validation; acceptance scenarios cover both.
- **Nested create partial write** → single transaction; validation runs before insert; rejected account rolls back the property.
- **Existing specs/step definitions assert numeric units** → update them in the same change; property rows and page objects reflect `units` array and accounts.

## Migration Plan

1. Apply migration adding `property_units` and `property_accounts`, their keys/checks/indexes, RLS policies and grant revokes, and backfilling existing integer `units` counts into `Unit 1` … `Unit N`. Keep legacy `properties.units` column.
2. Deploy the new routes and UI; new code reads/writes the new tables and ignores the legacy column.
3. Rollback is code-only to the previous deployment: the new tables are additive and the legacy column is still present.
4. After release, a follow-up contract migration backfills any remaining legacy counts and drops `properties.units`. Backups follow the existing release `pg_dump` step.

## Open Questions

None blocking. The follow-up contract migration is intentionally a separate task/change so the release stays compatible with the previous deployment; it does not require revisiting an in-force ADR.
