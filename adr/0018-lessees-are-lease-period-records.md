# 0018 Lessees are lease-period records; current status is derived

- Status: proposed
- Date: 2026-12-15
- Supersedes: none

## Context and Problem Statement

A landlord needs to see who currently rents each property or unit, including the lessee's name, ID type, ID number, contact number, previous address, and lease period, and the rental contract form should reuse that data. The app has owner-scoped properties, units (through the archived `property-accounts` change), and payment reminders, but nowhere to record occupancy. A "current lessee" can be modeled as a stored flag, a list that is overwritten when a tenant leaves, or a record with lease dates whose current state is derived. The choice affects history, how the contract form pre-fills, and how the app ages records without a background job.

## Considered Options

- **Stored current flag on a lessee row**: cheap to query; drifts when a lease ends, needs a job or manual toggle, and makes "why is this person still current?" invisible.
- **Current list only, deleted when the lease ends**: simple row shape; loses history, makes the contract form's past reference impossible, and encourages destructive edits.
- **Lease-period rows with derived current/future/past**: durable history, no background job, local-date comparison at read time; requires the UI to separate current from history and the contract form to filter current rows.

## Decision Outcome

Chosen option: "Lease-period rows with derived current/future/past", because the landlord chose lease dates and because a stored current flag is a claim that goes stale the moment a lease ends.

Rules:

- `property_lessees` belongs to one owner, one property, and optionally one unit of that property; full name, ID type, ID number, optional contact number, optional previous address, lease start, and optional lease end are stored; blank optional fields are null, and end is null for open-ended.
- Current when `leaseStart <= local today` and (`leaseEnd` is null or `>= local today`); future when start is after today; past when end is before today. Comparison uses stored `YYYY-MM-DD` calendar strings, never a UTC instant.
- Ending a lease is an edit of the end date, not a deletion; past and future rows remain visible as history until the landlord explicitly deletes them.
- A unit-scoped lessee must belong to the same property and owner, enforced by composite foreign keys; deleting a property removes all its lessees, and deleting a unit removes only that unit's lessees.
- The table carries owner-scoped RLS policies and `anon`/`authenticated` grant revokes; routes never log ID numbers, contact numbers, or previous addresses and never return the owner id.
- The rental contract form preloads current lessees and their ID details for the selected target, while the generated contract remains un-stored (ADR-0017).

### Consequences

- Good, because occupancy history is durable and the contract form reuses real records instead of retyped IDs.
- Good, because current state needs no scheduled job and follows the browser's local day consistently with reminder Overdue.
- Good, because per-property/per-unit cascade and same-owner keys keep the record in the existing ownership model.
- Trade-off: ID numbers, contact numbers, and previous addresses are stored personal data; access relies on owner-scoped routes and RLS defense, with retention controlled by manual edit/delete.
- Trade-off: the UI must separate current from history, and duplicate/overlapping records are allowed rather than blocked by a fragile ID-uniqueness rule.
