// web/db/schema.ts
/**
 * The Drizzle description of the schema Supabase Postgres already carries.
 *
 * It exists for typing and queries, not as the sole authority on the database
 * (ADR-0011). `auth.users`, the `owner_id` foreign key, RLS policies, and the
 * grant revokes stay hand-authored in `db/migrations`, because drizzle-kit
 * cannot model them and would emit drops for them.
 */
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Supabase owns `auth.users`. It is declared only so the owner reference is
 * typed; it is deliberately not exported, so drizzle-kit never treats it as
 * schema this repository owns.
 */
const authUsers = pgSchema('auth').table('users', {
  id: uuid('id').primaryKey(),
})

export const properties = pgTable(
  'properties',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    address: text('address').notNull(),
    type: text('type').notNull(),
    units: integer('units'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    ownerId: uuid('owner_id').notNull(),
  },
  (table) => [
    // PostgreSQL named the applied foreign key after the column, so the
    // table-level declaration reproduces that name instead of drizzle-kit's
    // generated one (which a catalog diff would report as drift).
    foreignKey({
      name: 'properties_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    // Constraint names match PostgreSQL's defaults for the unnamed checks in
    // the applied migration, so a generated diff has nothing to rename.
    check('properties_name_check', sql`length(btrim(${table.name})) > 0`),
    check('properties_address_check', sql`length(btrim(${table.address})) > 0`),
    check(
      'properties_type_check',
      sql`${table.type} in ('residential', 'commercial', 'lot')`,
    ),
    check(
      'properties_units_check',
      sql`${table.units} is null or ${table.units} >= 0`,
    ),
    // The applied index was created with `desc`, whose default is NULLS
    // FIRST. Drizzle defaults to NULLS LAST, so it is stated explicitly.
    index('properties_active_created_at_idx').on(
      table.isActive.desc().nullsFirst(),
      table.createdAt.desc().nullsFirst(),
    ),
    index('properties_owner_id_idx').on(table.ownerId),
    // The target of the payment reminder's composite same-owner reference. It
    // is redundant beside the primary key, and it is what lets the reminder's
    // `(property_id, owner_id)` foreign key name only the owner's property.
    unique('properties_id_owner_id_key').on(table.id, table.ownerId),
  ],
)

/**
 * The ledger. A transaction belongs to one owner through the composite key and
 * to one property through a cascading reference, so deleting a property removes
 * its entries in the database rather than in an application loop (design
 * decision 1).
 *
 * The composite `(owner_id, id)` key makes an id owner-scoped: the same client
 * id may exist under two owners, and an owner's repeated create is idempotent.
 * The owner/property consistency is an API rule; the database constrains each
 * reference on its own.
 *
 * RLS, the missing client policies, and the grant revokes are hand-authored in
 * the migration: drizzle-kit cannot model them (ADR-0011).
 */
export const transactions = pgTable(
  'transactions',
  {
    ownerId: uuid('owner_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').notNull(),
    date: date('date').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    type: text('type').notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // Constraint names match PostgreSQL's defaults, so a catalog diff has
    // nothing to rename.
    primaryKey({
      name: 'transactions_pkey',
      columns: [table.ownerId, table.id],
    }),
    foreignKey({
      name: 'transactions_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'transactions_property_id_fkey',
      columns: [table.propertyId],
      foreignColumns: [properties.id],
    }).onDelete('cascade'),
    check(
      'transactions_description_check',
      sql`length(btrim(${table.description})) > 0`,
    ),
    check(
      'transactions_category_check',
      sql`length(btrim(${table.category})) > 0`,
    ),
    check(
      'transactions_type_check',
      sql`${table.type} in ('income', 'expense')`,
    ),
    check('transactions_amount_check', sql`${table.amount} > 0`),
    index('transactions_owner_id_date_idx').on(table.ownerId, table.date),
    index('transactions_property_id_idx').on(table.propertyId),
  ],
)

/**
 * The payment label picklist. A name is unique per owner on `lower(name)`, so
 * two landlords may each hold "Realty Tax" while one may not hold it twice. The
 * optional category is a stored name, not a foreign key: the category list is a
 * web constant and the server never reads the ledger.
 *
 * RLS, the policies, and the grant revokes are hand-authored in the migration;
 * drizzle-kit cannot model them (ADR-0011).
 */
export const paymentLabels = pgTable(
  'payment_labels',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id').notNull(),
    name: text('name').notNull(),
    category: text('category'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('payment_labels_owner_id_id_key').on(table.ownerId, table.id),
    foreignKey({
      name: 'payment_labels_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    uniqueIndex('payment_labels_owner_name_key').on(
      table.ownerId,
      sql`lower(${table.name})`,
    ),
    index('payment_labels_owner_id_idx').on(table.ownerId),
  ],
)

/**
 * A payment reminder: one property, one label, a recurrence, and a default
 * expected amount. The composite same-owner foreign keys are the point — a
 * reminder can only name a property and a label the same landlord owns, so an
 * unowned or cross-owner row fails at the database. A deleted property takes
 * its reminders (and their occurrences) with it; a referenced label refuses
 * deletion.
 */
export const paymentReminders = pgTable(
  'payment_reminders',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    labelId: uuid('label_id').notNull(),
    frequency: text('frequency').notNull(),
    startDate: date('start_date').notNull(),
    endDate: date('end_date'),
    dueDay: integer('due_day').notNull(),
    defaultAmount: numeric('default_amount', {
      precision: 12,
      scale: 2,
    }).notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('payment_reminders_owner_id_id_key').on(table.ownerId, table.id),
    check(
      'payment_reminders_frequency_check',
      sql`${table.frequency} in ('monthly', 'quarterly', 'annual', 'one_off')`,
    ),
    check(
      'payment_reminders_end_date_check',
      sql`${table.endDate} is null or ${table.endDate} >= ${table.startDate}`,
    ),
    check(
      'payment_reminders_due_day_check',
      sql`${table.dueDay} between 1 and 31`,
    ),
    check(
      'payment_reminders_default_amount_check',
      sql`${table.defaultAmount} >= 0`,
    ),
    foreignKey({
      name: 'payment_reminders_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'payment_reminders_property_id_owner_id_fkey',
      columns: [table.propertyId, table.ownerId],
      foreignColumns: [properties.id, properties.ownerId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'payment_reminders_label_id_owner_id_fkey',
      columns: [table.labelId, table.ownerId],
      foreignColumns: [paymentLabels.id, paymentLabels.ownerId],
    }).onDelete('restrict'),
    index('payment_reminders_owner_id_idx').on(table.ownerId),
    index('payment_reminders_property_id_idx').on(table.propertyId),
  ],
)

/**
 * A materialized occurrence: one per `(reminder_id, due_date)`, carrying its own
 * expected amount so a later period may cost more than an earlier one, and the
 * pending/paid/skipped state. The ledger link is an id, not a foreign key: the
 * ledger is not in Postgres.
 */
export const paymentOccurrences = pgTable(
  'payment_occurrences',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id').notNull(),
    reminderId: uuid('reminder_id').notNull(),
    dueDate: date('due_date').notNull(),
    expectedAmount: numeric('expected_amount', {
      precision: 12,
      scale: 2,
    }).notNull(),
    status: text('status').notNull(),
    paidDate: date('paid_date'),
    paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }),
    linkedTransactionId: text('linked_transaction_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('payment_occurrences_owner_id_id_key').on(table.ownerId, table.id),
    unique('payment_occurrences_reminder_id_due_date_key').on(
      table.reminderId,
      table.dueDate,
    ),
    check(
      'payment_occurrences_status_check',
      sql`${table.status} in ('pending', 'paid', 'skipped')`,
    ),
    check(
      'payment_occurrences_expected_amount_check',
      sql`${table.expectedAmount} >= 0`,
    ),
    check(
      'payment_occurrences_paid_amount_check',
      sql`${table.paidAmount} is null or ${table.paidAmount} >= 0`,
    ),
    foreignKey({
      name: 'payment_occurrences_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'payment_occurrences_reminder_id_owner_id_fkey',
      columns: [table.reminderId, table.ownerId],
      foreignColumns: [paymentReminders.id, paymentReminders.ownerId],
    }).onDelete('cascade'),
    index('payment_occurrences_owner_id_idx').on(table.ownerId),
    index('payment_occurrences_reminder_due_date_idx').on(
      table.reminderId,
      table.dueDate,
    ),
  ],
)

/**
 * Explicit property units, replacing the legacy numeric `properties.units`
 * count (design decision 1). A unit is pinned to the same owner as its property
 * through the composite key, and its name is unique per property ignoring case.
 * The `(id, property_id, owner_id)` key is the target of the account's
 * three-column reference so an account's unit must belong to the same property
 * and owner.
 *
 * RLS, the policies, and the grant revokes are hand-authored in the migration;
 * drizzle-kit cannot model them (ADR-0011).
 */
export const propertyUnits = pgTable(
  'property_units',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('property_units_owner_id_id_key').on(table.ownerId, table.id),
    unique('property_units_id_property_id_owner_id_key').on(
      table.id,
      table.propertyId,
      table.ownerId,
    ),
    check('property_units_name_check', sql`length(btrim(${table.name})) > 0`),
    foreignKey({
      name: 'property_units_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'property_units_property_id_owner_id_fkey',
      columns: [table.propertyId, table.ownerId],
      foreignColumns: [properties.id, properties.ownerId],
    }).onDelete('cascade'),
    uniqueIndex('property_units_property_name_key').on(
      table.propertyId,
      sql`lower(${table.name})`,
    ),
    index('property_units_owner_id_idx').on(table.ownerId),
    index('property_units_property_id_idx').on(table.propertyId),
  ],
)

/**
 * A flexible utility or tax account attached to a property or one of its units
 * (design decision 1). The nullable `unit_id` uses Postgres `MATCH SIMPLE`: a
 * property-level account skips the three-column reference but still has to
 * match `(property_id, owner_id)`, while a unit-level account must match one
 * unit belonging to the same property and owner.
 *
 * RLS, the policies, and the grant revokes are hand-authored in the migration;
 * drizzle-kit cannot model them (ADR-0011).
 */
export const propertyAccounts = pgTable(
  'property_accounts',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    unitId: uuid('unit_id'),
    label: text('label').notNull(),
    provider: text('provider'),
    accountNumber: text('account_number'),
    meterNumber: text('meter_number'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('property_accounts_owner_id_id_key').on(table.ownerId, table.id),
    check(
      'property_accounts_label_check',
      sql`length(btrim(${table.label})) > 0`,
    ),
    foreignKey({
      name: 'property_accounts_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'property_accounts_property_id_owner_id_fkey',
      columns: [table.propertyId, table.ownerId],
      foreignColumns: [properties.id, properties.ownerId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'property_accounts_unit_id_property_id_owner_id_fkey',
      columns: [table.unitId, table.propertyId, table.ownerId],
      foreignColumns: [
        propertyUnits.id,
        propertyUnits.propertyId,
        propertyUnits.ownerId,
      ],
    }).onDelete('cascade'),
    index('property_accounts_owner_id_idx').on(table.ownerId),
    index('property_accounts_property_id_idx').on(table.propertyId),
    index('property_accounts_unit_id_idx').on(table.unitId),
  ],
)

/**
 * A property lessee: one person renting a property or one of its units for a
 * lease period (design decision 1). The nullable `unit_id` uses Postgres
 * `MATCH SIMPLE`: a property-level lessee skips the three-column reference but
 * still has to match `(property_id, owner_id)`, while a unit-level lessee must
 * match one unit belonging to the same property and owner.
 *
 * RLS, the policies, and the grant revokes are hand-authored in the migration;
 * drizzle-kit cannot model them (ADR-0011).
 */
export const propertyLessees = pgTable(
  'property_lessees',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    ownerId: uuid('owner_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    unitId: uuid('unit_id'),
    fullName: text('full_name').notNull(),
    idType: text('id_type').notNull(),
    idNumber: text('id_number').notNull(),
    contactNumber: text('contact_number'),
    previousAddress: text('previous_address'),
    leaseStart: date('lease_start').notNull(),
    leaseEnd: date('lease_end'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('property_lessees_owner_id_id_key').on(table.ownerId, table.id),
    check(
      'property_lessees_full_name_check',
      sql`length(btrim(${table.fullName})) > 0`,
    ),
    check(
      'property_lessees_id_type_check',
      sql`length(btrim(${table.idType})) > 0`,
    ),
    check(
      'property_lessees_id_number_check',
      sql`length(btrim(${table.idNumber})) > 0`,
    ),
    check(
      'property_lessees_lease_end_check',
      sql`${table.leaseEnd} is null or ${table.leaseEnd} >= ${table.leaseStart}`,
    ),
    foreignKey({
      name: 'property_lessees_owner_id_fkey',
      columns: [table.ownerId],
      foreignColumns: [authUsers.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'property_lessees_property_id_owner_id_fkey',
      columns: [table.propertyId, table.ownerId],
      foreignColumns: [properties.id, properties.ownerId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'property_lessees_unit_id_property_id_owner_id_fkey',
      columns: [table.unitId, table.propertyId, table.ownerId],
      foreignColumns: [
        propertyUnits.id,
        propertyUnits.propertyId,
        propertyUnits.ownerId,
      ],
    }).onDelete('cascade'),
    index('property_lessees_owner_id_idx').on(table.ownerId),
    index('property_lessees_property_id_idx').on(table.propertyId),
    index('property_lessees_unit_id_idx').on(table.unitId),
    index('property_lessees_property_id_lease_start_idx').on(
      table.propertyId,
      table.leaseStart,
    ),
  ],
)
