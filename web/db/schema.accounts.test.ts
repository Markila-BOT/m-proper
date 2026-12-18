import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core'

import { properties, propertyAccounts, propertyUnits } from './schema.ts'

// The property units and accounts tables are defined here and applied by a
// hand-reviewed Drizzle migration (ADR-0011). These assertions are the drift
// guard: a column, a check, a cascade, the composite keys, or an index that
// changes here must be a deliberate migration.

const units = getTableConfig(propertyUnits)
const accounts = getTableConfig(propertyAccounts)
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

const migration = readFileSync(
  new URL('./migrations/0003_property_accounts.sql', import.meta.url),
  'utf8',
)

test('describes the unit and account columns in order', () => {
  assert.deepEqual(
    units.columns.map((column) => column.name),
    ['id', 'owner_id', 'property_id', 'name', 'created_at', 'updated_at'],
  )
  assert.deepEqual(
    accounts.columns.map((column) => column.name),
    [
      'id',
      'owner_id',
      'property_id',
      'unit_id',
      'label',
      'provider',
      'account_number',
      'meter_number',
      'notes',
      'created_at',
      'updated_at',
    ],
  )
})

test('makes only the optional account details nullable', () => {
  assert.deepEqual(
    units.columns
      .filter((column) => !column.notNull)
      .map((column) => column.name),
    [],
  )
  assert.deepEqual(
    accounts.columns
      .filter((column) => !column.notNull)
      .map((column) => column.name),
    ['unit_id', 'provider', 'account_number', 'meter_number', 'notes'],
  )
})

test('requires non-empty unit names and account labels', () => {
  assert.deepEqual(renderedChecks(units), {
    property_units_name_check: 'length(btrim("property_units"."name")) > 0',
  })
  assert.deepEqual(renderedChecks(accounts), {
    property_accounts_label_check:
      'length(btrim("property_accounts"."label")) > 0',
  })
})

test('references auth.users with a cascade on every table', () => {
  for (const config of [units, accounts]) {
    const owner = foreignKeys(config)[`${config.name}_owner_id_fkey`]

    assert.deepEqual(owner, {
      columns: ['owner_id'],
      table: 'users',
      schema: 'auth',
      foreignColumns: ['id'],
      onDelete: 'cascade',
    })
  }
})

test('pins units and accounts to the same owner through their property', () => {
  assert.deepEqual(
    foreignKeys(units).property_units_property_id_owner_id_fkey,
    {
      columns: ['property_id', 'owner_id'],
      table: 'properties',
      schema: undefined,
      foreignColumns: ['id', 'owner_id'],
      onDelete: 'cascade',
    },
  )
  assert.deepEqual(
    foreignKeys(accounts).property_accounts_property_id_owner_id_fkey,
    {
      columns: ['property_id', 'owner_id'],
      table: 'properties',
      schema: undefined,
      foreignColumns: ['id', 'owner_id'],
      onDelete: 'cascade',
    },
  )
})

test('pins an account unit to the same property and owner', () => {
  assert.deepEqual(
    foreignKeys(accounts).property_accounts_unit_id_property_id_owner_id_fkey,
    {
      columns: ['unit_id', 'property_id', 'owner_id'],
      table: 'property_units',
      schema: undefined,
      foreignColumns: ['id', 'property_id', 'owner_id'],
      onDelete: 'cascade',
    },
  )
})

test('declares the owner-scoped and account-scope unique keys', () => {
  const uniqueColumns = (config: ReturnType<typeof getTableConfig>) =>
    Object.fromEntries(
      config.uniqueConstraints.map((constraint) => [
        constraint.getName(),
        constraint.columns.map((column) => column.name),
      ]),
    )

  assert.deepEqual(uniqueColumns(units), {
    property_units_owner_id_id_key: ['owner_id', 'id'],
    property_units_id_property_id_owner_id_key: [
      'id',
      'property_id',
      'owner_id',
    ],
  })
  assert.deepEqual(uniqueColumns(accounts), {
    property_accounts_owner_id_id_key: ['owner_id', 'id'],
  })
  assert.deepEqual(
    getTableConfig(properties).uniqueConstraints.map((constraint) =>
      constraint.getName(),
    ),
    ['properties_id_owner_id_key'],
  )
})

test('declares the unit, property, and account indexes', () => {
  const indexNames = (config: ReturnType<typeof getTableConfig>) =>
    config.indexes.map((index) => index.config.name).sort()

  assert.deepEqual(indexNames(units), [
    'property_units_owner_id_idx',
    'property_units_property_id_idx',
    'property_units_property_name_key',
  ])
  assert.deepEqual(indexNames(accounts), [
    'property_accounts_owner_id_idx',
    'property_accounts_property_id_idx',
    'property_accounts_unit_id_idx',
  ])

  const unitName = units.indexes.find(
    (index) => index.config.name === 'property_units_property_name_key',
  )
  assert.equal(unitName?.config.unique, true)
})

test('migration creates both tables and constraints idempotently', () => {
  assert.match(migration, /create table if not exists property_units \(/)
  assert.match(migration, /create table if not exists property_accounts \(/)
  assert.match(
    migration,
    /constraint property_units_owner_id_id_key unique \(owner_id, id\)/,
  )
  assert.match(
    migration,
    /constraint property_units_id_property_id_owner_id_key unique \(id, property_id, owner_id\)/,
  )
  assert.match(
    migration,
    /constraint property_units_name_check check \(length\(btrim\(name\)\) > 0\)/,
  )
  assert.match(
    migration,
    /constraint property_accounts_owner_id_id_key unique \(owner_id, id\)/,
  )
  assert.match(
    migration,
    /constraint property_accounts_label_check check \(length\(btrim\(label\)\) > 0\)/,
  )
  assert.match(
    migration,
    /create unique index if not exists property_units_property_name_key\s+on property_units \(property_id, lower\(name\)\)/,
  )
  for (const index of [
    'property_units_owner_id_idx',
    'property_units_property_id_idx',
    'property_accounts_owner_id_idx',
    'property_accounts_property_id_idx',
    'property_accounts_unit_id_idx',
  ]) {
    assert.match(
      migration,
      new RegExp(`create index if not exists ${index}\\b`),
    )
  }
  for (const constraint of [
    'property_units_owner_id_fkey',
    'property_units_property_id_owner_id_fkey',
    'property_accounts_owner_id_fkey',
    'property_accounts_property_id_owner_id_fkey',
    'property_accounts_unit_id_property_id_owner_id_fkey',
  ]) {
    assert.match(
      migration,
      new RegExp(`drop constraint if exists ${constraint};`),
    )
    assert.match(migration, new RegExp(`add constraint ${constraint}\\b`))
  }
})

test('migration backfills legacy unit counts idempotently without dropping units', () => {
  assert.match(migration, /generate_series\(1, p\.units\)/)
  assert.match(migration, /'Unit ' \|\|/)
  assert.match(migration, /where p\.units > 0/)
  assert.match(migration, /on conflict do nothing/)
  assert.match(migration, /post-release[\s\S]{0,80}?contract\s+migration/i)
  assert.doesNotMatch(migration, /drop\s+column\s+(if\s+exists\s+)?units/i)
})

test('migration carries owner RLS policies and grant revokes for both tables', () => {
  for (const table of ['property_units', 'property_accounts']) {
    assert.match(
      migration,
      new RegExp(`alter table ${table} enable row level security;`),
    )
    assert.match(
      migration,
      new RegExp(
        `create policy ${table}_select_own on ${table}[\\s\\S]*?using \\(owner_id = auth\\.uid\\(\\)\\)`,
      ),
    )
    assert.match(
      migration,
      new RegExp(
        `create policy ${table}_insert_own on ${table}[\\s\\S]*?with check \\(owner_id = auth\\.uid\\(\\)\\)`,
      ),
    )
    assert.match(
      migration,
      new RegExp(
        `create policy ${table}_update_own on ${table}[\\s\\S]*?using \\(owner_id = auth\\.uid\\(\\)\\)[\\s\\S]*?with check \\(owner_id = auth\\.uid\\(\\)\\)`,
      ),
    )
    assert.match(
      migration,
      new RegExp(
        `create policy ${table}_delete_own on ${table}[\\s\\S]*?using \\(owner_id = auth\\.uid\\(\\)\\)`,
      ),
    )
    assert.match(
      migration,
      new RegExp(`drop policy if exists ${table}_update_own on ${table};`),
    )
  }
  assert.match(
    migration,
    /revoke all on (table )?property_units, property_accounts from anon, authenticated;/,
  )
})

test('migration journal and snapshot record the new migration', () => {
  const journal = JSON.parse(
    readFileSync(
      new URL('./migrations/meta/_journal.json', import.meta.url),
      'utf8',
    ),
  ) as { entries: Array<{ idx: number; tag: string }> }
  const accountMigration = journal.entries.find((entry) => entry.idx === 3)
  assert.equal(accountMigration?.tag, '0003_property_accounts')

  const snapshot = JSON.parse(
    readFileSync(
      new URL('./migrations/meta/0003_snapshot.json', import.meta.url),
      'utf8',
    ),
  ) as { tables: Record<string, unknown>; prevId: string }
  assert.ok(snapshot.tables['public.property_units'])
  assert.ok(snapshot.tables['public.property_accounts'])
})
