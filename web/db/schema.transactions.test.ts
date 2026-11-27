import assert from 'node:assert/strict'
import { test } from 'node:test'

import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core'

import { transactions } from './schema.ts'

// The ledger table is defined here and applied by a hand-reviewed Drizzle
// migration (ADR-0011). These assertions are the drift guard: a column, a
// check, a cascade, the composite key, or an index that changes here must be a
// deliberate migration.

const config = getTableConfig(transactions)

// Renders a check's predicate the way it lands in the migration, so the test
// asserts the SQL the database will enforce rather than a builder object.
const renderedChecks = Object.fromEntries(
  config.checks.map((checkDef) => [
    checkDef.name,
    new PgDialect().sqlToQuery(checkDef.value).sql,
  ]),
)

test('describes the ledger columns in order', () => {
  assert.deepEqual(
    config.columns.map((column) => column.name),
    [
      'owner_id',
      'property_id',
      'id',
      'date',
      'description',
      'category',
      'type',
      'amount',
      'created_at',
    ],
  )
})

test('describes the column types', () => {
  assert.deepEqual(
    Object.fromEntries(
      config.columns.map((column) => [column.name, column.getSQLType()]),
    ),
    {
      owner_id: 'uuid',
      property_id: 'uuid',
      id: 'uuid',
      date: 'date',
      description: 'text',
      category: 'text',
      type: 'text',
      amount: 'numeric(12, 2)',
      created_at: 'timestamp with time zone',
    },
  )
})

test('makes every ledger column required', () => {
  assert.deepEqual(
    config.columns.filter((column) => !column.notNull).map((c) => c.name),
    [],
  )
})

test('defaults the creation time', () => {
  const createdAt = config.columns.find(
    (column) => column.name === 'created_at',
  )
  assert.equal(createdAt?.hasDefault, true)
})

test('names the four checks the database carries', () => {
  assert.deepEqual(config.checks.map((check) => check.name).sort(), [
    'transactions_amount_check',
    'transactions_category_check',
    'transactions_description_check',
    'transactions_type_check',
  ])
})

test('requires a non-empty description and category', () => {
  assert.equal(
    renderedChecks.transactions_description_check,
    'length(btrim("transactions"."description")) > 0',
  )
  assert.equal(
    renderedChecks.transactions_category_check,
    'length(btrim("transactions"."category")) > 0',
  )
})

test('restricts the ledger type and the amount', () => {
  assert.equal(
    renderedChecks.transactions_type_check,
    `"transactions"."type" in ('income', 'expense')`,
  )
  assert.equal(
    renderedChecks.transactions_amount_check,
    '"transactions"."amount" > 0',
  )
})

test('references auth.users and properties with cascades', () => {
  assert.equal(config.foreignKeys.length, 2)

  const byName = Object.fromEntries(
    config.foreignKeys.map((foreignKey) => [
      foreignKey.getName(),
      foreignKey.reference(),
    ]),
  )

  assert.deepEqual(Object.keys(byName).sort(), [
    'transactions_owner_id_fkey',
    'transactions_property_id_fkey',
  ])

  const owner = byName.transactions_owner_id_fkey
  assert.equal(owner.columns[0].name, 'owner_id')
  assert.equal(owner.foreignColumns[0].name, 'id')
  const ownerTable = getTableConfig(owner.foreignTable)
  assert.equal(ownerTable.schema, 'auth')
  assert.equal(ownerTable.name, 'users')

  const property = byName.transactions_property_id_fkey
  assert.equal(property.columns[0].name, 'property_id')
  assert.equal(property.foreignColumns[0].name, 'id')
  const propertyTable = getTableConfig(property.foreignTable)
  assert.equal(propertyTable.schema, undefined)
  assert.equal(propertyTable.name, 'properties')
})

test('deletes both references with a cascade', () => {
  const onDeletes = Object.fromEntries(
    config.foreignKeys.map((foreignKey) => [
      foreignKey.getName(),
      foreignKey.onDelete,
    ]),
  )

  assert.deepEqual(onDeletes, {
    transactions_owner_id_fkey: 'cascade',
    transactions_property_id_fkey: 'cascade',
  })
})

test('keys the ledger by owner and id together', () => {
  assert.equal(config.primaryKeys.length, 1)
  const [primaryKey] = config.primaryKeys

  assert.equal(primaryKey.getName(), 'transactions_pkey')
  assert.deepEqual(
    primaryKey.columns.map((column) => column.name),
    ['owner_id', 'id'],
  )
})

test('declares the owner date and property indexes', () => {
  const indexColumns = (name: string): string[] => {
    const indexDef = config.indexes.find(
      (candidate) => candidate.config.name === name,
    )
    assert.ok(indexDef)
    return indexDef.config.columns.map(
      (column) => (column as { name?: string }).name ?? '',
    )
  }

  assert.deepEqual(
    Object.fromEntries(
      config.indexes.map((index) => {
        const name = index.config.name ?? ''
        return [name, indexColumns(name)]
      }),
    ),
    {
      transactions_owner_id_date_idx: ['owner_id', 'date'],
      transactions_property_id_idx: ['property_id'],
    },
  )
})
