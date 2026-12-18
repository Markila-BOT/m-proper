# 0016 Property units and accounts are normalized owner-scoped tables

- Status: proposed
- Date: 2026-12-15
- Supersedes: none

## Context and Problem Statement

`properties` stores only a nullable integer `units` count and no place for utility or tax identifiers. Landlords need to record per-property and per-unit details such as an electricity account (provider, account number, meter number), a water contract account and meter number, an internet account, or a property tax Declaration Number (TDN). The identifiers are sensitive, owner-scoped records, and the product must support any number and mix of accounts rather than a fixed set of columns. The existing property list contract exposes `units` as a number.

## Considered Options

- **Fixed per-utility columns on `properties`**: simple scalar reads; cannot represent per-unit accounts, multiple meters, or providers that vary by landlord, and grows a column per utility.
- **A JSONB account array on `properties`**: flexible shape; no foreign keys, no unit-scoped cascade, validation only in route code, and awkward ownership/RLS handling.
- **Normalized `property_units` and `property_accounts` tables with owner-scoped composite keys**: explicit unit rows, flexible labelled accounts attached to a property or one of its units, database-enforced cascades and same-owner references, and owner predicates for RLS defense.

## Decision Outcome

Chosen option: "Normalized `property_units` and `property_accounts` tables", because it gives each account an identity, keeps cascades and owner isolation in the database, and lets the label/provider/account/meter/notes shape cover electricity, water, internet, property tax, and future identifiers without schema churn.

Rules:

- `property_units` holds one row per unit with a non-empty name unique per property (case-insensitive) and cascades from `properties`. Existing numeric `units` counts are backfilled as `Unit 1` … `Unit N`; the legacy column stays during the expand release and is dropped by a follow-up contract migration.
- `property_accounts` holds `property_id`, nullable `unit_id`, required `label`, and optional `provider`, `account_number`, `meter_number`, `notes`. Composite same-owner foreign keys enforce that the property and any unit belong to the verified owner, and that a unit belongs to the same property; deleting a property deletes its accounts, and deleting a unit deletes only its unit-level accounts.
- New tables carry owner-scoped RLS policies and `revoke all … from anon, authenticated`; the app routes remain the only writer and scope every query by the verified owner.
- The property list and create responses expose units and accounts as camelCase arrays with no owner field; property edits use owner-scoped `PATCH /api/properties/:id`, and units/accounts use dedicated collection and `/:id` routes.

### Consequences

- Good, because per-unit utility accounts are first-class rows with referential integrity and cascade rules.
- Good, because new account kinds need no migration and every account shares one owner-isolation model.
- Good, because the expand/contract migration keeps the previous deployment working during release.
- Trade-off: the properties read path now assembles nested units and accounts, and the create flow must validate and insert them in one transaction.
- Trade-off: account identifiers are sensitive; they rely on owner-scoped routes, RLS defense, and not logging request bodies.
