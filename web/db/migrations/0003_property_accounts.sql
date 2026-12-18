-- 0003_property_accounts.sql
--
-- The property units and accounts domain for `property-accounts` (design
-- decision 1):
--
--   * `property_units` — explicit unit rows replacing the numeric
--     `properties.units` count. A unit is pinned to the same owner as its
--     property through a composite foreign key, and its name is unique per
--     property ignoring case.
--   * `property_accounts` — a flexible utility or tax account attached to a
--     property or one of its units. The nullable `unit_id` uses Postgres
--     `MATCH SIMPLE`: a property-level account still matches
--     `(property_id, owner_id)`, while a unit-level account must match one unit
--     belonging to the same property and owner through
--     `(id, property_id, owner_id)`.
--   * backfill of existing `properties.units` counts into `Unit 1` … `Unit N`.
--     The legacy column stays during the expand release; a post-release
--     contract migration will backfill any counts written during the rollout
--     window and drop `properties.units` (ADR-0013).
--
-- `drizzle-kit generate` produced the tables, keys, checks, indexes, and foreign
-- keys. The idempotent wrappers, backfill, RLS, and grant statements are
-- hand-authored: drizzle-kit cannot model them, and `drizzle-kit push` would
-- drop them (ADR-0011).
--
-- Every statement is idempotent so this file converges against a database that
-- already carries the objects. The journal marks it applied on such a database,
-- so normally only a fresh database executes it.

create table if not exists property_units (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null,
    property_id uuid not null,
    name text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint property_units_owner_id_id_key unique (owner_id, id),
    constraint property_units_id_property_id_owner_id_key unique (id, property_id, owner_id),
    constraint property_units_name_check check (length(btrim(name)) > 0)
);
--> statement-breakpoint

create table if not exists property_accounts (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null,
    property_id uuid not null,
    unit_id uuid,
    label text not null,
    provider text,
    account_number text,
    meter_number text,
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint property_accounts_owner_id_id_key unique (owner_id, id),
    constraint property_accounts_label_check check (length(btrim(label)) > 0)
);
--> statement-breakpoint

-- The references are dropped first so a rerun against a table that already
-- carries them is a no-op in effect rather than a duplicate-constraint error.
alter table property_units
    drop constraint if exists property_units_owner_id_fkey;
--> statement-breakpoint
alter table property_units
    add constraint property_units_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint
alter table property_units
    drop constraint if exists property_units_property_id_owner_id_fkey;
--> statement-breakpoint
alter table property_units
    add constraint property_units_property_id_owner_id_fkey
    foreign key (property_id, owner_id) references properties (id, owner_id) on delete cascade;
--> statement-breakpoint

alter table property_accounts
    drop constraint if exists property_accounts_owner_id_fkey;
--> statement-breakpoint
alter table property_accounts
    add constraint property_accounts_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint
alter table property_accounts
    drop constraint if exists property_accounts_property_id_owner_id_fkey;
--> statement-breakpoint
alter table property_accounts
    add constraint property_accounts_property_id_owner_id_fkey
    foreign key (property_id, owner_id) references properties (id, owner_id) on delete cascade;
--> statement-breakpoint
alter table property_accounts
    drop constraint if exists property_accounts_unit_id_property_id_owner_id_fkey;
--> statement-breakpoint
alter table property_accounts
    add constraint property_accounts_unit_id_property_id_owner_id_fkey
    foreign key (unit_id, property_id, owner_id) references property_units (id, property_id, owner_id) on delete cascade;
--> statement-breakpoint

create unique index if not exists property_units_property_name_key
    on property_units (property_id, lower(name));
--> statement-breakpoint
create index if not exists property_units_owner_id_idx
    on property_units (owner_id);
--> statement-breakpoint
create index if not exists property_units_property_id_idx
    on property_units (property_id);
--> statement-breakpoint
create index if not exists property_accounts_owner_id_idx
    on property_accounts (owner_id);
--> statement-breakpoint
create index if not exists property_accounts_property_id_idx
    on property_accounts (property_id);
--> statement-breakpoint
create index if not exists property_accounts_unit_id_idx
    on property_accounts (unit_id);
--> statement-breakpoint

-- Backfill existing numeric counts as Unit 1 … Unit N. The legacy
-- `properties.units` column is intentionally left in place; a post-release
-- contract migration will backfill any remaining counts and drop the column.
-- `on conflict do nothing` keeps a rerun from duplicating units.
insert into property_units (owner_id, property_id, name)
select p.owner_id, p.id, 'Unit ' || unit_number.n
from properties p
cross join lateral generate_series(1, p.units) as unit_number(n)
where p.units > 0
on conflict do nothing;
--> statement-breakpoint

-- Defence in depth. The app connects as the table owner, which bypasses RLS
-- unless FORCE ROW LEVEL SECURITY is set (it is not), so app-level owner
-- scoping remains the primary control. These policies matter if the Data API
-- path is ever re-enabled.
alter table property_units enable row level security;
--> statement-breakpoint
drop policy if exists property_units_select_own on property_units;
--> statement-breakpoint
create policy property_units_select_own on property_units
    for select to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_units_insert_own on property_units;
--> statement-breakpoint
create policy property_units_insert_own on property_units
    for insert to authenticated
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_units_update_own on property_units;
--> statement-breakpoint
create policy property_units_update_own on property_units
    for update to authenticated
    using (owner_id = auth.uid())
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_units_delete_own on property_units;
--> statement-breakpoint
create policy property_units_delete_own on property_units
    for delete to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint

alter table property_accounts enable row level security;
--> statement-breakpoint
drop policy if exists property_accounts_select_own on property_accounts;
--> statement-breakpoint
create policy property_accounts_select_own on property_accounts
    for select to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_accounts_insert_own on property_accounts;
--> statement-breakpoint
create policy property_accounts_insert_own on property_accounts
    for insert to authenticated
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_accounts_update_own on property_accounts;
--> statement-breakpoint
create policy property_accounts_update_own on property_accounts
    for update to authenticated
    using (owner_id = auth.uid())
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists property_accounts_delete_own on property_accounts;
--> statement-breakpoint
create policy property_accounts_delete_own on property_accounts
    for delete to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint

revoke all on table property_units, property_accounts from anon, authenticated;
