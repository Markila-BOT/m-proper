-- 0001_watery_silhouette.sql
--
-- The ledger table for `server-transactions` (design decision 1):
--
--   * an owner reference to `auth.users` and a property reference, both
--     cascading, so a deleted property takes its entries with it in the
--     database rather than in an application loop;
--   * a composite `(owner_id, id)` primary key, which makes an id owner-scoped:
--     two owners may hold the same id, and an owner's repeat create is
--     idempotent;
--   * non-empty description and category, an income/expense type, and a
--     strictly positive amount with two decimal places;
--   * the owner/date and property indexes.
--
-- `drizzle-kit generate` produced the table, keys, checks, indexes, and foreign
-- keys. The RLS and grant statements at the end are hand-authored: drizzle-kit
-- cannot model them, and `drizzle-kit push` would drop them (ADR-0011).
--
-- Every statement is idempotent so this file converges against a database that
-- already carries the table. The journal marks it applied on such a database,
-- so normally only a fresh database executes it.

create table if not exists transactions (
    owner_id uuid not null,
    property_id uuid not null,
    id uuid not null,
    date date not null,
    description text not null,
    category text not null,
    type text not null,
    amount numeric(12, 2) not null,
    created_at timestamptz not null default now(),
    constraint transactions_pkey primary key (owner_id, id),
    constraint transactions_description_check check (length(btrim(description)) > 0),
    constraint transactions_category_check check (length(btrim(category)) > 0),
    constraint transactions_type_check check (type in ('income', 'expense')),
    constraint transactions_amount_check check (amount > 0)
);
--> statement-breakpoint

-- The references are dropped first so a rerun against a table that already
-- carries them is a no-op in effect rather than a duplicate-constraint error.
alter table transactions
    drop constraint if exists transactions_owner_id_fkey;
--> statement-breakpoint
alter table transactions
    add constraint transactions_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint
alter table transactions
    drop constraint if exists transactions_property_id_fkey;
--> statement-breakpoint
alter table transactions
    add constraint transactions_property_id_fkey
    foreign key (property_id) references properties (id) on delete cascade;
--> statement-breakpoint

create index if not exists transactions_owner_id_date_idx
    on transactions (owner_id, date);
--> statement-breakpoint
create index if not exists transactions_property_id_idx
    on transactions (property_id);
--> statement-breakpoint

-- Defence in depth. The app connects as the table owner, which bypasses RLS
-- unless FORCE ROW LEVEL SECURITY is set (it is not), so app-level owner
-- scoping remains the primary control.
--
-- There is deliberately no client policy: the ledger has no direct Data API
-- path, so `anon` and `authenticated` get neither a policy nor a grant. The
-- app's own role owns the table and is unaffected.
alter table transactions enable row level security;
--> statement-breakpoint
revoke all on table transactions from anon, authenticated;
