import assert from 'node:assert/strict'
import { test } from 'node:test'

import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core'

import {
  paymentLabels,
  paymentOccurrences,
  paymentReminders,
  properties,
} from './schema.ts'

// The reminders tables are defined here and applied by a hand-reviewed Drizzle
// migration (ADR-0011). These assertions are the drift guard: a column, a
// check, a cascade, the composite keys, or an index that changes here must be a
// deliberate migration.

const labels = getTableConfig(paymentLabels)
const reminders = getTableConfig(paymentReminders)
const occurrences = getTableConfig(paymentOccurrences)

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
        foreignColumns: foreignKey
          .reference()
          .foreignColumns.map((column) => column.name),
        onDelete: foreignKey.onDelete,
      },
    ]),
  )
}

test('describes the label, reminder, and occurrence columns in order', () => {
  assert.deepEqual(
    labels.columns.map((column) => column.name),
    ['id', 'owner_id', 'name', 'category', 'created_at', 'updated_at'],
  )
  assert.deepEqual(
    reminders.columns.map((column) => column.name),
    [
      'id',
      'owner_id',
      'property_id',
      'label_id',
      'frequency',
      'start_date',
      'end_date',
      'due_day',
      'default_amount',
      'notes',
      'created_at',
      'updated_at',
    ],
  )
  assert.deepEqual(
    occurrences.columns.map((column) => column.name),
    [
      'id',
      'owner_id',
      'reminder_id',
      'due_date',
      'expected_amount',
      'status',
      'paid_date',
      'paid_amount',
      'linked_transaction_id',
      'created_at',
      'updated_at',
    ],
  )
})

test('describes the numeric scale and the nullable columns', () => {
  assert.deepEqual(
    Object.fromEntries(
      reminders.columns.map((column) => [column.name, column.getSQLType()]),
    ).default_amount,
    'numeric(12, 2)',
  )
  assert.deepEqual(
    occurrences.columns
      .filter((column) => !column.notNull)
      .map((column) => column.name),
    ['paid_date', 'paid_amount', 'linked_transaction_id'],
  )
  assert.deepEqual(
    reminders.columns
      .filter((column) => !column.notNull)
      .map((column) => column.name),
    ['end_date', 'notes'],
  )
})

test('names the label invariant and the reminder and occurrence checks', () => {
  assert.deepEqual(
    labels.checks.map((check) => check.name),
    [],
  )

  const reminderChecks = renderedChecks(reminders)
  assert.deepEqual(Object.keys(reminderChecks).sort(), [
    'payment_reminders_default_amount_check',
    'payment_reminders_due_day_check',
    'payment_reminders_end_date_check',
    'payment_reminders_frequency_check',
  ])
  assert.equal(
    reminderChecks.payment_reminders_frequency_check,
    `"payment_reminders"."frequency" in ('monthly', 'quarterly', 'annual', 'one_off')`,
  )
  assert.equal(
    reminderChecks.payment_reminders_end_date_check,
    '"payment_reminders"."end_date" is null or "payment_reminders"."end_date" >= "payment_reminders"."start_date"',
  )
  assert.equal(
    reminderChecks.payment_reminders_due_day_check,
    '"payment_reminders"."due_day" between 1 and 31',
  )

  const occurrenceChecks = renderedChecks(occurrences)
  assert.deepEqual(Object.keys(occurrenceChecks).sort(), [
    'payment_occurrences_expected_amount_check',
    'payment_occurrences_paid_amount_check',
    'payment_occurrences_status_check',
  ])
  assert.equal(
    occurrenceChecks.payment_occurrences_status_check,
    `"payment_occurrences"."status" in ('pending', 'paid', 'skipped')`,
  )
})

test('references auth.users with a cascade on every table', () => {
  for (const config of [labels, reminders, occurrences]) {
    const owner = foreignKeys(config)[`${config.name}_owner_id_fkey`]

    assert.deepEqual(owner.columns, ['owner_id'])
    assert.deepEqual(owner.foreignColumns, ['id'])
    assert.equal(owner.onDelete, 'cascade')
  }
})

test('pins a reminder to the same owner through its property and label', () => {
  const keys = foreignKeys(reminders)

  assert.deepEqual(keys.payment_reminders_property_id_owner_id_fkey, {
    columns: ['property_id', 'owner_id'],
    table: 'properties',
    foreignColumns: ['id', 'owner_id'],
    onDelete: 'cascade',
  })
  assert.deepEqual(keys.payment_reminders_label_id_owner_id_fkey, {
    columns: ['label_id', 'owner_id'],
    table: 'payment_labels',
    foreignColumns: ['id', 'owner_id'],
    onDelete: 'restrict',
  })
})

test('pins an occurrence to the same owner through its reminder', () => {
  assert.deepEqual(
    foreignKeys(occurrences).payment_occurrences_reminder_id_owner_id_fkey,
    {
      columns: ['reminder_id', 'owner_id'],
      table: 'payment_reminders',
      foreignColumns: ['id', 'owner_id'],
      onDelete: 'cascade',
    },
  )
})

test('declares the owner-scoped unique keys', () => {
  const uniqueNames = (config: ReturnType<typeof getTableConfig>) =>
    config.uniqueConstraints.map((constraint) => constraint.getName()).sort()

  assert.deepEqual(uniqueNames(labels), ['payment_labels_owner_id_id_key'])
  assert.deepEqual(uniqueNames(reminders), [
    'payment_reminders_owner_id_id_key',
  ])
  assert.deepEqual(uniqueNames(occurrences), [
    'payment_occurrences_owner_id_id_key',
    'payment_occurrences_reminder_id_due_date_key',
  ])
  assert.deepEqual(
    getTableConfig(properties).uniqueConstraints.map((constraint) => ({
      name: constraint.getName(),
      columns: constraint.columns.map((column) => column.name),
    })),
    [{ name: 'properties_id_owner_id_key', columns: ['id', 'owner_id'] }],
  )
})

test('declares the label, reminder, and occurrence indexes', () => {
  const indexNames = (config: ReturnType<typeof getTableConfig>) =>
    config.indexes.map((index) => index.config.name).sort()

  assert.deepEqual(indexNames(labels), [
    'payment_labels_owner_id_idx',
    'payment_labels_owner_name_key',
  ])
  assert.deepEqual(indexNames(reminders), [
    'payment_reminders_owner_id_idx',
    'payment_reminders_property_id_idx',
  ])
  assert.deepEqual(indexNames(occurrences), [
    'payment_occurrences_owner_id_idx',
    'payment_occurrences_reminder_due_date_idx',
  ])

  const ownerName = labels.indexes.find(
    (index) => index.config.name === 'payment_labels_owner_name_key',
  )
  assert.equal(ownerName?.config.unique, true)
})
