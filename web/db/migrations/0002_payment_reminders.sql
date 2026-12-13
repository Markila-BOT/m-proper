-- 0002_payment_reminders.sql
--
-- The reminders domain for `payment-reminders` (design decision 3):
--
--   * `payment_labels` — the managed picklist. A name is unique per owner on
--     `lower(name)`, so two landlords may each hold "Realty Tax" while one may
--     not hold it twice. The optional category is a stored name, not a foreign
--     key: the category list is a web constant.
--   * `payment_reminders` — one property, one label, a recurrence, and a default
--     expected amount. The composite foreign keys are the point: a reminder can
--     only name a property and a label the same landlord owns, so an unowned or
--     cross-owner row fails at the database rather than relying on the route. A
--     deleted property takes its reminders with it; a referenced label refuses
--     deletion.
--   * `payment_occurrences` — materialized due dates, one per
--     `(reminder_id, due_date)`, each carrying its own expected amount and the
--     pending/paid/skipped state, so a later period may cost more than an
--     earlier one.
--   * `unique (id, owner_id)` on `properties` — the target the reminder's
--     property reference needs to stay owner-scoped.
--
-- `drizzle-kit generate` produced the tables, keys, checks, indexes, and foreign
-- keys. The RLS and grant statements at the end are hand-authored: drizzle-kit
-- cannot model them, and `drizzle-kit push` would drop them (ADR-0011).
--
-- Every statement is idempotent so this file converges against a database that
-- already carries the objects. The journal marks it applied on such a database,
-- so normally only a fresh database executes it.

create table if not exists payment_labels (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null,
    name text not null,
    category text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint payment_labels_owner_id_id_key unique (owner_id, id)
);
--> statement-breakpoint

-- The owner reference is dropped first so a rerun against a table that already
-- carries it is a no-op in effect rather than a duplicate-constraint error.
alter table payment_labels
    drop constraint if exists payment_labels_owner_id_fkey;
--> statement-breakpoint
alter table payment_labels
    add constraint payment_labels_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint

create unique index if not exists payment_labels_owner_name_key
    on payment_labels (owner_id, lower(name));
--> statement-breakpoint
create index if not exists payment_labels_owner_id_idx
    on payment_labels (owner_id);
--> statement-breakpoint

-- The composite same-owner property reference needs a unique key on the pair.
-- It is added once and never dropped: the reminder's composite foreign key
-- depends on it, so a rerun that dropped it would fail (or cascade the
-- dependency away). The existence check keeps the statement idempotent.
do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.properties'::regclass
          and conname = 'properties_id_owner_id_key'
    ) then
        alter table properties
            add constraint properties_id_owner_id_key unique (id, owner_id);
    end if;
end
$$;
--> statement-breakpoint

create table if not exists payment_reminders (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null,
    property_id uuid not null,
    label_id uuid not null,
    frequency text not null,
    start_date date not null,
    end_date date,
    due_day integer not null,
    default_amount numeric(12, 2) not null,
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint payment_reminders_owner_id_id_key unique (owner_id, id),
    constraint payment_reminders_frequency_check check (frequency in ('monthly', 'quarterly', 'annual', 'one_off')),
    constraint payment_reminders_end_date_check check (end_date is null or end_date >= start_date),
    constraint payment_reminders_due_day_check check (due_day between 1 and 31),
    constraint payment_reminders_default_amount_check check (default_amount >= 0)
);
--> statement-breakpoint

alter table payment_reminders
    drop constraint if exists payment_reminders_owner_id_fkey;
--> statement-breakpoint
alter table payment_reminders
    add constraint payment_reminders_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint
alter table payment_reminders
    drop constraint if exists payment_reminders_property_id_owner_id_fkey;
--> statement-breakpoint
alter table payment_reminders
    add constraint payment_reminders_property_id_owner_id_fkey
    foreign key (property_id, owner_id) references properties (id, owner_id) on delete cascade;
--> statement-breakpoint
alter table payment_reminders
    drop constraint if exists payment_reminders_label_id_owner_id_fkey;
--> statement-breakpoint
alter table payment_reminders
    add constraint payment_reminders_label_id_owner_id_fkey
    foreign key (label_id, owner_id) references payment_labels (id, owner_id) on delete restrict;
--> statement-breakpoint

create index if not exists payment_reminders_owner_id_idx
    on payment_reminders (owner_id);
--> statement-breakpoint
create index if not exists payment_reminders_property_id_idx
    on payment_reminders (property_id);
--> statement-breakpoint

create table if not exists payment_occurrences (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null,
    reminder_id uuid not null,
    due_date date not null,
    expected_amount numeric(12, 2) not null,
    status text not null,
    paid_date date,
    paid_amount numeric(12, 2),
    linked_transaction_id text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint payment_occurrences_owner_id_id_key unique (owner_id, id),
    constraint payment_occurrences_reminder_id_due_date_key unique (reminder_id, due_date),
    constraint payment_occurrences_status_check check (status in ('pending', 'paid', 'skipped')),
    constraint payment_occurrences_expected_amount_check check (expected_amount >= 0),
    constraint payment_occurrences_paid_amount_check check (paid_amount is null or paid_amount >= 0)
);
--> statement-breakpoint

alter table payment_occurrences
    drop constraint if exists payment_occurrences_owner_id_fkey;
--> statement-breakpoint
alter table payment_occurrences
    add constraint payment_occurrences_owner_id_fkey
    foreign key (owner_id) references auth.users (id) on delete cascade;
--> statement-breakpoint
alter table payment_occurrences
    drop constraint if exists payment_occurrences_reminder_id_owner_id_fkey;
--> statement-breakpoint
alter table payment_occurrences
    add constraint payment_occurrences_reminder_id_owner_id_fkey
    foreign key (reminder_id, owner_id) references payment_reminders (id, owner_id) on delete cascade;
--> statement-breakpoint

create index if not exists payment_occurrences_owner_id_idx
    on payment_occurrences (owner_id);
--> statement-breakpoint
create index if not exists payment_occurrences_reminder_due_date_idx
    on payment_occurrences (reminder_id, due_date);
--> statement-breakpoint

-- Defence in depth. The app connects as the table owner, which bypasses RLS
-- unless FORCE ROW LEVEL SECURITY is set (it is not), so app-level owner
-- scoping remains the primary control. These policies matter if the Data API
-- path is ever re-enabled; labels and reminders also gain update policies
-- because PATCH routes exist for them.
alter table payment_labels enable row level security;
--> statement-breakpoint
drop policy if exists payment_labels_select_own on payment_labels;
--> statement-breakpoint
create policy payment_labels_select_own on payment_labels
    for select to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_labels_insert_own on payment_labels;
--> statement-breakpoint
create policy payment_labels_insert_own on payment_labels
    for insert to authenticated
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_labels_update_own on payment_labels;
--> statement-breakpoint
create policy payment_labels_update_own on payment_labels
    for update to authenticated
    using (owner_id = auth.uid())
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_labels_delete_own on payment_labels;
--> statement-breakpoint
create policy payment_labels_delete_own on payment_labels
    for delete to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
revoke all on table payment_labels from anon, authenticated;
--> statement-breakpoint

alter table payment_reminders enable row level security;
--> statement-breakpoint
drop policy if exists payment_reminders_select_own on payment_reminders;
--> statement-breakpoint
create policy payment_reminders_select_own on payment_reminders
    for select to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_reminders_insert_own on payment_reminders;
--> statement-breakpoint
create policy payment_reminders_insert_own on payment_reminders
    for insert to authenticated
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_reminders_update_own on payment_reminders;
--> statement-breakpoint
create policy payment_reminders_update_own on payment_reminders
    for update to authenticated
    using (owner_id = auth.uid())
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_reminders_delete_own on payment_reminders;
--> statement-breakpoint
create policy payment_reminders_delete_own on payment_reminders
    for delete to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
revoke all on table payment_reminders from anon, authenticated;
--> statement-breakpoint

alter table payment_occurrences enable row level security;
--> statement-breakpoint
drop policy if exists payment_occurrences_select_own on payment_occurrences;
--> statement-breakpoint
create policy payment_occurrences_select_own on payment_occurrences
    for select to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_occurrences_insert_own on payment_occurrences;
--> statement-breakpoint
create policy payment_occurrences_insert_own on payment_occurrences
    for insert to authenticated
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_occurrences_update_own on payment_occurrences;
--> statement-breakpoint
create policy payment_occurrences_update_own on payment_occurrences
    for update to authenticated
    using (owner_id = auth.uid())
    with check (owner_id = auth.uid());
--> statement-breakpoint
drop policy if exists payment_occurrences_delete_own on payment_occurrences;
--> statement-breakpoint
create policy payment_occurrences_delete_own on payment_occurrences
    for delete to authenticated
    using (owner_id = auth.uid());
--> statement-breakpoint
revoke all on table payment_occurrences from anon, authenticated;
