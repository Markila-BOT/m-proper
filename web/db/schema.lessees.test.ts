import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core'

import { propertyLessees } from './schema.ts'

// The property lessees table is defined here and applied by a hand-reviewed
// Drizzle migration (ADR-0011). These assertions are the drift guard: a column,
// a check, a cascade, the composite keys, or an index that changes here must be
// a deliberate migration.

const lessees = getTableConfig(propertyLessees)
const dialect = new PgDialect()

function renderedChecks(config: ReturnType<typeof getTableConfig>) {
  return Object.fromEntries(
    config.checks.map((check) => [
      check.name,
      dialect.sqlToQuery(check.value).sql,
    ]),
  )
}

function foreignKeys(config: ReturnType<typeof getTableConfig>) {
  return Object.fromEntries(
    config.foreignKeys.map((foreignKey) => [
      foreignKey.getName(),
      {
        columns: foreignKey.reference().columns.map((column) => column.name),
        table: getTableConfig(foreignKey.reference().foreignTable).name,
        schema: getTableConfig(foreignKey.reference().foreignTable).schema,
        foreignColumns: foreignKey
          .reference()
          .foreignColumns.map((column) => column.name),
        onDelete: foreignKey.onDelete,
      },
    ]),
  )
}

test('describes the lessee columns in order', () => {
  assert.deepEqual(
    lessees.columns.map((column) => column.name),
    [
      'id',
      'owner_id',
      'property_id',
      'unit_id',
      'full_name',
      'id_type',
      'id_number',
      'contact_number',
      'previous_address',
      'lease_start',
      'lease_end',
      'created_at',
      'updated_at',
    ],
  )
})

test('makes only the optional lessee details nullable', () => {
  assert.deepEqual(
    lessees.columns
      .filter((column) => !column.notNull)
      .map((column) => column.name),
    ['unit_id', 'contact_number', 'previous_address', 'lease_end'],
  )
})

test('requires non-empty lessee identity and an ordered lease period', () => {
  assert.deepEqual(renderedChecks(lessees), {
    property_lessees_full_name_check:
      'length(btrim("property_lessees"."full_name")) > 0',
    property_lessees_id_type_check:
      'length(btrim("property_lessees"."id_type")) > 0',
    property_lessees_id_number_check:
      'length(btrim("property_lessees"."id_number")) > 0',
    property_lessees_lease_end_check:
      '"property_lessees"."lease_end" is null or "property_lessees"."lease_end" >= "property_lessees"."lease_start"',
  })
})

test('references auth.users with a cascade on the owner', () => {
  assert.deepEqual(foreignKeys(lessees).property_lessees_owner_id_fkey, {
    columns: ['owner_id'],
    table: 'users',
    schema: 'auth',
    foreignColumns: ['id'],
    onDelete: 'cascade',
  })
})

test('pins a lessee to its owner through its property and unit', () => {
  const keys = foreignKeys(lessees)

  assert.deepEqual(keys.property_lessees_property_id_owner_id_fkey, {
    columns: ['property_id', 'owner_id'],
    table: 'properties',
    schema: undefined,
    foreignColumns: ['id', 'owner_id'],
    onDelete: 'cascade',
  })
  assert.deepEqual(keys.property_lessees_unit_id_property_id_owner_id_fkey, {
    columns: ['unit_id', 'property_id', 'owner_id'],
    table: 'property_units',
    schema: undefined,
    foreignColumns: ['id', 'property_id', 'owner_id'],
    onDelete: 'cascade',
  })
})

test('declares the owner-scoped unique key', () => {
  assert.deepEqual(
    lessees.uniqueConstraints.map((constraint) => ({
      name: constraint.getName(),
      columns: constraint.columns.map((column) => column.name),
    })),
    [{ name: 'property_lessees_owner_id_id_key', columns: ['owner_id', 'id'] }],
  )
})

test('declares the owner, property, unit, and lease-start indexes', () => {
  const indexColumns = Object.fromEntries(
    lessees.indexes.map((index) => [
      index.config.name,
      (index.config.columns as unknown as Array<{ name: string }>).map(
        (column) => column.name,
      ),
    ]),
  )

  assert.deepEqual(indexColumns, {
    property_lessees_owner_id_idx: ['owner_id'],
    property_lessees_property_id_idx: ['property_id'],
    property_lessees_property_id_lease_start_idx: [
      'property_id',
      'lease_start',
    ],
    property_lessees_unit_id_idx: ['unit_id'],
  })
})

const migration = readFileSync(
  new URL('./migrations/0004_property_lessees.sql', import.meta.url),
  'utf8',
)

test('migration creates the lessees table and constraints idempotently', () => {
  assert.match(migration, /create table if not exists property_lessees \(/)
  assert.match(migration, /contact_number text,\n/)
  assert.match(migration, /previous_address text,\n/)
  assert.match(migration, /lease_start date not null,\n/)
  assert.match(migration, /lease_end date,\n/)
  assert.match(
    migration,
    /constraint property_lessees_owner_id_id_key unique \(owner_id, id\)/,
  )
  assert.match(
    migration,
    /constraint property_lessees_full_name_check check \(length\(btrim\(full_name\)\) > 0\)/,
  )
  assert.match(
    migration,
    /constraint property_lessees_id_type_check check \(length\(btrim\(id_type\)\) > 0\)/,
  )
  assert.match(
    migration,
    /constraint property_lessees_id_number_check check \(length\(btrim\(id_number\)\) > 0\)/,
  )
  assert.match(
    migration,
    /constraint property_lessees_lease_end_check check \(lease_end is null or lease_end >= lease_start\)/,
  )
  for (const constraint of [
    'property_lessees_owner_id_fkey',
    'property_lessees_property_id_owner_id_fkey',
    'property_lessees_unit_id_property_id_owner_id_fkey',
  ]) {
    assert.match(
      migration,
      new RegExp(`drop constraint if exists ${constraint};`),
    )
    assert.match(migration, new RegExp(`add constraint ${constraint}\\b`))
  }
  assert.match(
    migration,
    /foreign key \(owner_id\) references auth\.users \(id\) on delete cascade/,
  )
  assert.match(
    migration,
    /foreign key \(property_id, owner_id\) references properties \(id, owner_id\) on delete cascade/,
  )
  assert.match(
    migration,
    /foreign key \(unit_id, property_id, owner_id\) references property_units \(id, property_id, owner_id\) on delete cascade/,
  )
  for (const index of [
    'property_lessees_owner_id_idx',
    'property_lessees_property_id_idx',
    'property_lessees_unit_id_idx',
    'property_lessees_property_id_lease_start_idx',
  ]) {
    assert.match(
      migration,
      new RegExp(`create index if not exists ${index}\\b`),
    )
  }
  assert.match(
    migration,
    /create index if not exists property_lessees_property_id_lease_start_idx\s+on property_lessees \(property_id, lease_start\)/,
  )
  assert.doesNotMatch(migration, /insert\s+into\s+property_lessees/i)
})

test('migration carries owner RLS policies and grant revokes', () => {
  const table = 'property_lessees'

  assert.match(
    migration,
    new RegExp(`alter table ${table} enable row level security;`),
  )
  assert.match(
    migration,
    new RegExp(
      `create policy ${table}_select_own on ${table}[\\s\\S]*?for select to authenticated[\\s\\S]*?using \\(owner_id = auth\\.uid\\(\\)\\)`,
    ),
  )
  assert.match(
    migration,
    new RegExp(
      `create policy ${table}_insert_own on ${table}[\\s\\S]*?for insert to authenticated[\\s\\S]*?with check \\(owner_id = auth\\.uid\\(\\)\\)`,
    ),
  )
  assert.match(
    migration,
    new RegExp(
      `create policy ${table}_update_own on ${table}[\\s\\S]*?for update to authenticated[\\s\\S]*?using \\(owner_id = auth\\.uid\\(\\)\\)[\\s\\S]*?with check \\(owner_id = auth\\.uid\\(\\)\\)`,
    ),
  )
  assert.match(
    migration,
    new RegExp(
      `create policy ${table}_delete_own on ${table}[\\s\\S]*?for delete to authenticated[\\s\\S]*?using \\(owner_id = auth\\.uid\\(\\)\\)`,
    ),
  )
  for (const policy of ['select', 'insert', 'update', 'delete']) {
    assert.match(
      migration,
      new RegExp(`drop policy if exists ${table}_${policy}_own on ${table};`),
    )
  }
  assert.match(
    migration,
    /revoke all on (table )?property_lessees from anon, authenticated;/,
  )
})

test('migration journal and snapshot record the new migration', () => {
  const journal = JSON.parse(
    readFileSync(
      new URL('./migrations/meta/_journal.json', import.meta.url),
      'utf8',
    ),
  ) as { entries: Array<{ idx: number; tag: string }> }
  assert.equal(journal.entries.at(-1)?.tag, '0004_property_lessees')
  assert.equal(journal.entries.at(-1)?.idx, 4)

  const previous = JSON.parse(
    readFileSync(
      new URL('./migrations/meta/0003_snapshot.json', import.meta.url),
      'utf8',
    ),
  ) as { id: string }
  const snapshot = JSON.parse(
    readFileSync(
      new URL('./migrations/meta/0004_snapshot.json', import.meta.url),
      'utf8',
    ),
  ) as {
    prevId: string
    tables: Record<
      string,
      {
        columns: Record<string, { notNull: boolean }>
        checkConstraints: Record<string, unknown>
        uniqueConstraints: Record<string, unknown>
        indexes: Record<string, unknown>
        foreignKeys: Record<string, unknown>
      }
    >
  }

  assert.equal(snapshot.prevId, previous.id)
  assert.ok(snapshot.tables['public.property_units'])
  const lesseeTable = snapshot.tables['public.property_lessees']
  assert.ok(lesseeTable)
  assert.deepEqual(Object.keys(lesseeTable.columns), [
    'id',
    'owner_id',
    'property_id',
    'unit_id',
    'full_name',
    'id_type',
    'id_number',
    'contact_number',
    'previous_address',
    'lease_start',
    'lease_end',
    'created_at',
    'updated_at',
  ])
  assert.deepEqual(
    Object.keys(lesseeTable.columns).filter(
      (column) => !lesseeTable.columns[column].notNull,
    ),
    ['unit_id', 'contact_number', 'previous_address', 'lease_end'],
  )
  assert.deepEqual(Object.keys(lesseeTable.checkConstraints).sort(), [
    'property_lessees_full_name_check',
    'property_lessees_id_number_check',
    'property_lessees_id_type_check',
    'property_lessees_lease_end_check',
  ])
  assert.deepEqual(Object.keys(lesseeTable.foreignKeys).sort(), [
    'property_lessees_owner_id_fkey',
    'property_lessees_property_id_owner_id_fkey',
    'property_lessees_unit_id_property_id_owner_id_fkey',
  ])
  assert.deepEqual(Object.keys(lesseeTable.uniqueConstraints), [
    'property_lessees_owner_id_id_key',
  ])
  assert.deepEqual(Object.keys(lesseeTable.indexes).sort(), [
    'property_lessees_owner_id_idx',
    'property_lessees_property_id_idx',
    'property_lessees_property_id_lease_start_idx',
    'property_lessees_unit_id_idx',
  ])
})
