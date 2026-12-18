-- 0004_property_lessees.sql
--
-- The property lessees domain for `property-lessees` (design decision 1):
--
--   * `property_lessees` — an owner-scoped lessee attached to a property or one
--     of its units, carrying identity details and a lease period. The nullable
--     `unit_id` uses Postgres `MATCH SIMPLE`: a property-level lessee skips the
--     three-column reference but still has to match `(property_id, owner_id)`,
--     while a unit-level lessee must match one unit belonging to the same
--     property and owner.
--   * no backfill: no lessee data existed before this table.
--
-- `drizzle-kit generate` produced the table, keys, checks, indexes, and foreign
-- keys. The idempotent wrappers, RLS, and grant statements are hand-authored:
-- drizzle-kit cannot model them, and `drizzle-kit push` would drop them
-- (ADR-0011).
--
-- Every statement is idempotent so this file converges against a database that
-- already carries the objects. The journal marks it applied on such a database,
-- so normally only a fresh database executes it.

create table if not exists property_lessees (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null,
    property_id uuid not null,
    unit_id uuid,
    full_name text not null,
    id_type text not null,
    id_number text not null,
    contact_number text,
    previous_address text,
    lease_start date not null,
    lease_end date,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint property_lessees_owner_id_id_key unique (owner_id, id),
    constraint property_lessees_full_name_check check (length(btrim(full_name)) > 0),
    constraint property_lessees_id_type_check check (length(btrim(id_type)) > 0),
    constraint property_lessees_id_number_check check (length(btrim(id_number)) > 0),
    constraint property_lessees_lease_end_check check (lease_end is null or lease_end >= lease_start)
);
--> statement-breakpoint

-- The references are dropped first so a rerun against a table that already
-- carries them is a no-op in effect rather than a duplicate-constraint error.
alter table property_lessees
    drop constraint if exists property_lessees_owner_id_fkey;
--> statement-breakpoint
alter table property_lessees
    add constraint property_lessees_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint
alter table property_lessees
    drop constraint if exists property_lessees_property_id_owner_id_fkey;
--> statement-breakpoint
alter table property_lessees
    add constraint property_lessees_property_id_owner_id_fkey
    foreign key (property_id, owner_id) references properties (id, owner_id) on delete cascade;
--> statement-breakpoint
alter table property_lessees
    drop constraint if exists property_lessees_unit_id_property_id_owner_id_fkey;
--> statement-breakpoint
alter table property_lessees
    add constraint property_lessees_unit_id_property_id_owner_id_fkey
    foreign key (unit_id, property_id, owner_id) references property_units (id, property_id, owner_id) on delete cascade;
--> statement-breakpoint

create index if not exists property_lessees_owner_id_idx
    on property_lessees (owner_id);
--> statement-breakpoint
create index if not exists property_lessees_property_id_idx
    on property_lessees (property_id);
--> statement-breakpoint
create index if not exists property_lessees_unit_id_idx
    on property_lessees (unit_id);
--> statement-breakpoint
create index if not exists property_lessees_property_id_lease_start_idx
    on property_lessees (property_id, lease_start);
--> statement-breakpoint

-- Defence in depth. The app connects as the table owner, which bypasses RLS
-- unless FORCE ROW LEVEL SECURITY is set (it is not), so app-level owner
-- scoping remains the primary control. These policies matter if the Data API
-- path is ever re-enabled.
alter table property_lessees enable row level security;
--> statement-breakpoint
drop policy if exists property_lessees_select_own on property_lessees;
--> statement-breakpoint
create policy property_lessees_select_own on property_lessees
    for select to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_lessees_insert_own on property_lessees;
--> statement-breakpoint
create policy property_lessees_insert_own on property_lessees
    for insert to authenticated
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_lessees_update_own on property_lessees;
--> statement-breakpoint
create policy property_lessees_update_own on property_lessees
    for update to authenticated
    using (owner_id = auth.uid())
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_lessees_delete_own on property_lessees;
--> statement-breakpoint
create policy property_lessees_delete_own on property_lessees
    for delete to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint

revoke all on property_lessees from anon, authenticated;
