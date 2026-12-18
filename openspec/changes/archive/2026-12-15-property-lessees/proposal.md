# property-lessees

## Why

The app can generate a rental contract but cannot answer the everyday question "who is renting this property or unit right now, and what ID did they present?" That information currently lives outside m-proper, so the landlord has to re-enter it for every contract and has no record when a unit changes hands. Storing current and past **Property lessee**s per property or unit makes occupancy a durable, owner-scoped record.

## What Changes

- Add owner-scoped **Property lessee** rows attached to a property or one of its units, carrying full name, ID type, ID number, optional contact number, optional previous address, lease start date, and an optional lease end date (open-ended when absent).
- Derive **current** lessees from the lease period against the browser's local today: `leaseStart <= today` and (`leaseEnd` is null or `>= today`). Past and future leases remain stored and visible as history; there is no stored current flag.
- Add owner-scoped create/list/update/delete routes for lessees, with validation, 404-for-foreign rows, and the existing JSON envelope. A lessee must name a property and, when unit-scoped, a unit belonging to the same property and landlord.
- Add RLS policies and `anon`/`authenticated` grant revokes for the new table, matching the existing owner-scoped security layer.
- Extend the property details surface with a Lessees section for the property and each unit: current lessees with name, ID type/number, contact number, previous address, and lease period; add/edit/delete; and the past/future lease history.
- Prefill the rental contract form's Lessee rows and ID details from the selected property/unit's current lessees. The prefilled values remain editable for that contract, and generation still stores no contract record.
- Deleting a property cascades to its lessees; deleting a unit cascades to lessees attached to that unit and leaves property-level lessees intact.

**Dependency:** this change builds on the archived `property-accounts` change, which provides explicit **Property unit** rows; verify the `property_units` table/migration is present before adding unit-scoped lessees. Without it, there is no unit target to attach a lessee to.

## Capabilities

### New Capabilities

- `property-lessees`: owner-scoped lessee records per property/unit (name, ID, optional contact number and previous address, lease period), lease-period validation, current-vs-history derivation under the Local-Date Rule, CRUD API, cascades, RLS defense, and the property/unit UI for managing them.

### Modified Capabilities

- `rental-contracts`: the contract form preloads the selected property/unit's current lessees and ID details from the saved lessee records, while still generating without saving a contract.

## Impact

- **Schema and migration** — new `property_lessees` table after `property_units`, with owner/property/unit composite foreign keys, checks, indexes, RLS policies, and grant revokes; unit scope depends on the `property-accounts` migration.
- **API** — `web/src/lib/api/property-lessees.ts`, a TanStack server route collection and `/:id` item, validation/tests, `web/src/lib/domain.ts`, and `web/src/lib/api-client.ts`.
- **Web UI** — property details Lessees section per property/unit, lessee form, current/history readings, data hooks and query invalidation; contract form prefill and its error/empty states.
- **Acceptance** — scenarios for owner isolation, lease-period validation, optional contact/previous-address normalization, current derivation, past history, unit/property cascade, RLS/Data API closure, property/unit UI, and contract prefill.
- **Dependencies** — none new expected. Requires the archived `property-accounts` migration for explicit units.

## Non-goals

- No tenant portal, tenant login, or sharing properties or lessee records with lessees.
- No ID verification, document upload, image capture, or government-ID validation.
- No automated lease renewal, expiry notification, or rent invoicing; editing lease dates and deleting records remain manual.
- No saved rental contract or contract history; the contract generator still downloads on demand.
- No encryption/secrets product beyond owner-scoped access and RLS defense; ID numbers, contact numbers, and previous addresses remain sensitive and are never logged.
- No phone-number or postal-address format validation; contact number and previous address are optional trimmed text.
- No per-lessee rent amount, payment ledger link, or security deposit tracking in this change.
