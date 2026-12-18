# property-accounts

## Why

A landlord keeping utility and tax records in m-proper currently has only a free-form property name, address, type, and unit count; there is nowhere to record which Meralco or Maynilad account, internet account, or Tax Declaration Number belongs to a property or to one of its units. Those identifiers are needed when paying bills, filing property tax, or transferring an account, and for a multi-unit property they differ per unit.

## What Changes

- **BREAKING** Replace the integer `units` count on a property with explicit **Property unit** rows (id, name). Existing counts are backfilled as "Unit 1" … "Unit N"; the old count column stops being read or written and is removed by a follow-up contract migration (ADR-0013 release compatibility).
- Add owner-scoped **Property account** rows attached to either a property or one of its units. Each account holds a free-text label (for example "Electricity", "Water", "Internet", "Property Tax"), an optional provider (for example "Meralco", "Maynilad"), account number, meter number, and notes, so any utility or tax identifier fits without fixed per-utility columns.
- **BREAKING** Extend the properties API: list returns each property with its units and accounts; create may include initial units and accounts atomically; add PATCH for property fields plus create/update/delete routes for units and accounts. Every query remains owner-scoped; a foreign row answers 404; a unit must belong to the same property.
- Add RLS policies and grant revokes for the two new tables, matching the existing owner-scoped security layer.
- Extend the Properties UI: create and edit a property, add/rename/delete its units, add/edit/delete accounts at property or unit level, and view the account details on the register/record.
- Deleting a property cascades to its units and all of its accounts (property-level and unit-level); deleting a unit cascades to accounts attached to that unit. The delete confirmation names the unit and account loss.

## Capabilities

### New Capabilities

- `property-accounts`: owner-scoped property units and the flexible account list attached to a property or unit — API contract, validation, cascade rules, RLS defense, and the web surfaces for viewing and editing them.

### Modified Capabilities

- `properties`: the property wire shape replaces the numeric `units` count with explicit units and includes accounts; adds property update; deletion cascades to units and accounts.
- `web-app`: property creation becomes a create/edit flow with unit and account management, and the property surface displays the recorded account details.

## Impact

- **Schema and migration** — new `property_units` and `property_accounts` tables, owner-scoped composite foreign keys, checks, indexes, RLS policies and grant revokes; backfill of existing `properties.units` counts into unit rows; legacy `units` column retained until a follow-up contract migration.
- **API** — `web/src/lib/api/properties.ts`, new property-unit and property-account route modules and TanStack server routes, `web/src/lib/domain.ts`, `web/src/lib/api-client.ts`, validation and route tests, integration tests.
- **Web UI** — `PropertyModal`, `PropertiesList`, `PropertySidebar`, hooks for units/accounts, query invalidation.
- **Acceptance** — new scenarios and step definitions for accounts, units, owner isolation, cascades, and the UI flow; existing property specs and step definitions updated for the new `units` shape and `PATCH`.
- **Dependencies** — none new expected.

## Non-goals

- No per-utility fixed columns or provider integrations (no Meralco/Maynilad/Internet API calls, no bill scraping or payment initiation).
- No sharing of properties, units, or account records with tenants, co-owners, or accountants.
- No re-enabling of the Supabase Data API; the routes remain the only writer.
- No recovery or encryption/secret-vault feature for account numbers beyond existing owner-scoped access and RLS defense.
- No importing accounts from spreadsheets or another system.
- No reordering/drag-and-drop or bulk editing of units and accounts in this change.
