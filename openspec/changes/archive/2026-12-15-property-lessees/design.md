# property-lessees — Design

## Context

The app stores owner-scoped properties, a server ledger, payment reminders, and (through the archived `property-accounts` change) explicit **Property unit** rows. It can generate a rental contract PDF from a form, but it has nowhere to record who currently rents a property or unit. The landlord wants current lessees with their ID, contact, and previous-address details available on each property/unit, with lease dates deciding who is current, and wants the contract form to reuse that data.

This change builds on the archived `property-accounts` change for explicit units. It adds a new owner-scoped table and API; it does not alter the properties contract beyond the `property-accounts` shape, and it does not store generated contracts. In-force constraints: ADR-0002 executable specs, ADR-0003 URL as state, ADR-0004 no glass on content, ADR-0006 property-deletion cascade pattern, ADR-0008 per-landlord ownership, ADR-0010 server routes, ADR-0011 Drizzle + hand-authored security SQL, ADR-0013 forward-only release. ADR-0016 (property units) is still recorded as proposed even though the archived `property-accounts` change is implemented; ADR-0017 (client-side contract, no stored contract) remains true for contracts, not for these lessee records.

## Goals / Non-Goals

**Goals**

- Store multiple lessees per property or unit with name, ID type, ID number, optional contact number and previous address, and lease period.
- Derive current/future/past from the local date; retain history.
- Expose owner-scoped CRUD with validation, 404-for-foreign, RLS defense, and no Data API access.
- Show current lessees and history on the property/unit surface.
- Prefill the contract form's Lessee rows from the selected target's current lessees.

**Non-Goals**

- No tenant accounts, tenant login, invitations, or shared access.
- No ID upload, verification, image capture, renewal automation, notifications, rent invoicing, or deposit tracking.
- No saved rental contract records; the contract form remains download-only.
- No automatic history deletion when a lease ends.

## Container View

```mermaid
flowchart LR
  B[Landlord browser]
  subgraph Web[TanStack Start app]
    P[Property details / unit surface<br/>current lessees + history]
    C[Contracts form<br/>prefill current lessees]
    H[usePropertyLessees hook]
    R[Server routes<br/>/api/property-lessees and /:id]
    I[Session identity<br/>cookie + JWKS]
  end
  DB[(Supabase Postgres<br/>property_lessees + property_units)]

  B --> P
  B --> C
  P --> H
  C --> H
  H --> R
  R --> I
  R -->|Drizzle, owner predicate| DB
```

- Lessee records are read/written only through the app's own origin routes; the browser never queries the table directly.
- Property details and the contract form both consume the same owner-scoped lessee query.
- Units come from the `property-accounts` shape; a unit-less property has only property-level lessees.

## Decisions

### 1. One `property_lessees` table with property/unit scope and lease dates

Create `property_lessees`:

- `id uuid pk`, `owner_id uuid not null` → `auth.users` cascade.
- `property_id uuid not null`, `unit_id uuid null`.
- `full_name text not null`, `id_type text not null`, `id_number text not null`.
- `contact_number text`, `previous_address text` (both optional; blank values normalized to null).
- `lease_start date not null`, `lease_end date null` (open-ended when null).
- `created_at`, `updated_at`.
- Checks: `length(btrim(full_name)) > 0`, `length(btrim(id_type)) > 0`, `length(btrim(id_number)) > 0`, `lease_end is null or lease_end >= lease_start`.
- Composite FK `(property_id, owner_id)` → `properties(id, owner_id)` on delete cascade.
- Composite FK `(unit_id, property_id, owner_id)` → `property_units(id, property_id, owner_id)` on delete cascade; when `unit_id` is null the three-column FK is skipped and the property FK still enforces ownership.
- `unique (owner_id, id)`, indexes on `owner_id`, `property_id`, `unit_id`, and `(property_id, lease_start)`.

**Why:** it mirrors the owner-scoped shape of accounts and reminders, lets the database enforce that a unit belongs to the same property and owner, and gives the contract form and property surface one source for current and historical occupancy. **Alternatives:** store only a current list (rejected: the user chose lease dates and history); a boolean current flag (rejected: it drifts when a lease ends and requires a background update); JSONB on properties (rejected: no unit-scoped cascade, no per-row ownership).

One ID type and one ID number per lessee are stored, matching the contract form. Contact number and previous address are optional free-text fields with no phone or postal-format validation; whitespace-trimmed blank values are stored as null. Multiple lessees may share a lease period (co-lessees); no uniqueness rule prevents that. Duplicate/overlapping records for the same person are allowed and resolved by the landlord editing or deleting the record; a uniqueness rule on ID number is deliberately not added because IDs can be re-entered under a new lease and formatting varies.

### 2. Current/future/past is derived, never stored

Add a pure `web/src/properties/lesseeStatus.ts` module:

```ts
type LesseeStatus = 'current' | 'future' | 'past'
function lesseeStatus(lessee, today: string): LesseeStatus
```

Rules using the stored `YYYY-MM-DD` strings and the browser's local today: `leaseStart > today` → future; `leaseEnd !== null && leaseEnd < today` → past; otherwise current (start <= today and end is null or >= today). The API returns dates; the client derives the status for display and contract prefill. A lease that ends today is current. No `toISOString` or UTC instant is used.

### 3. Owner-scoped API contract

Routes:

- `GET /api/property-lessees` — the owner's lessees, ordered by property, unit, lease start; each row exposes id, propertyId, unitId (or null), fullName, idType, idNumber, contactNumber (or null), previousAddress (or null), leaseStart, leaseEnd (or null), createdAt, updatedAt; never `ownerId`.
- `POST /api/property-lessees` — `{ propertyId, unitId?, fullName, idType, idNumber, contactNumber?, previousAddress?, leaseStart, leaseEnd? }`.
- `PATCH /api/property-lessees/:id` — any of `fullName`, `idType`, `idNumber`, `contactNumber`, `previousAddress`, `leaseStart`, `leaseEnd`, and `unitId`; partial update, empty update 400.
- `DELETE /api/property-lessees/:id` — owner-scoped delete.

Validation trims required strings; blank optional `leaseEnd`, `contactNumber`, and `previousAddress` become null; non-string optional text is rejected with 400; dates must be real calendar dates; `leaseEnd >= leaseStart`; the property must belong to the owner; a unit must belong to the same property and owner. Missing identity → 401; mutating requests keep the existing same-origin CSRF check; foreign/unknown ids → 404; invalid unit/property relation → 400. Query clients use the shared `usePropertyLessees` hook with query keys and invalidation on mutations.

### 4. Property/unit UI and history

Extend the property details surface introduced by `property-accounts`: a Lessees section for the property and, when the property has units, each unit. The section shows **Current lessees** first (name, ID type/number, contact number and previous address when present, lease period) and a **Lease history** list for past and future records. Controls add, edit, and delete a lessee; the form accepts name, ID type, ID number, optional contact number, optional previous address, start date, and optional end date, with inline validation and accessible labels. Blank optional contact/previous-address fields are omitted from display rather than rendered as null text. A property/unit with no current lessee says so; a fetch failure names the connection and recovery rather than showing an empty list. Deleting a lessee is an explicit action; ending a lease is an edit of the end date, not a deletion. Property/unit delete confirmations add the lessee loss to the existing warnings.

### 5. Contract form prefill without contract persistence

The Contracts form consumes the same lessee query. When the selected target changes, it filters that property/unit's lessees to current and maps them to the form's Lessee rows (full name, ID type, ID number). Contact number and previous address are not part of the contract form or template tokens and are not prefilled. Prefilled rows remain editable and removable for that download. No current lessees → one blank row. A lessee fetch failure shows a notice but does not block manual entry. Generating still keeps state in memory only (ADR-0017); the new persisted thing is the lessee record, not the contract.

### 6. RLS defense, privacy, and cascade

The migration enables RLS on `property_lessees`, adds owner policies for SELECT/INSERT/UPDATE/DELETE with `auth.uid() = owner_id` and `WITH CHECK` on writes, and revokes all from `anon` and `authenticated`; these are hand-authored in the Drizzle SQL migration (ADR-0011). Routes never log ID numbers, contact numbers, previous addresses, or request bodies and never return the owner id. Property deletion cascades to all of its lessees; unit deletion cascades to that unit's lessees only; property-level lessees and other units' lessees remain.

## Risks / Trade-offs

- **PII storage (names, ID numbers, contact numbers, previous addresses)** → owner-scoped routes, RLS defense, closed Data API, no logging; retention is the landlord's explicit edit/delete, and history is never auto-purged.
- **Lost unit dependency** → this change requires the archived `property-accounts` implementation; verify the `property_units` table/migration exists and the properties response has `units` before wiring unit selection.
- **Time-zone boundary** → local calendar strings are compared directly; tests cover start/end today and one day either side.
- **Duplicate or overlapping records** → multiple co-lessees are valid; duplicate person records are allowed and resolved manually rather than blocked by a fragile ID-uniqueness rule.
- **Stale prefill** → the contract form re-filters on target change and query invalidation follows lessee mutations; manual editing remains possible.
- **Delete cascades erase history** → property/unit deletion confirmations name lessees; the UI warns before deletion, as with ledger and reminders.
- **Larger property details surface** → lessees are grouped property/unit with current-first ordering; the register itself is not widened.

## Migration Plan

1. The archived `property-accounts` change supplies the `property_units` migration and table; verify it is applied before this change's migration.
2. Add the `property_lessees` migration (table, keys, checks, indexes, RLS, grant revokes); no backfill exists because no lessee data is stored yet.
3. Deploy the API, property details Lessees section, and contract prefill together; old code ignores the additive table.
4. Rollback is code-only; no destructive schema change. The release `pg_dump` remains the backup.

## Open Questions

None blocking. Recorded assumptions: one ID type + ID number per lessee; contact number and previous address are optional trimmed text stored as null when blank, with no phone/address format validation; multiple co-lessees with the same lease period are allowed; past/future records stay until explicitly deleted; id numbers are stored as entered (trimmed), with no format validation beyond non-empty.
