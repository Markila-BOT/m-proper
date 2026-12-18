'use strict';

// Shared HTTP-contract assertions: the { success, message, data? } envelope
// and the camelCase property row. Step files stay pure intent + assertions.

const assert = require('node:assert/strict');

const PROPERTY_TYPES = new Set(['residential', 'commercial', 'lot']);
const PROPERTY_ROW_KEYS = [
  'id',
  'name',
  'address',
  'type',
  'units',
  'accounts',
  'isActive',
  'createdAt',
];
const PROPERTY_UNIT_ROW_KEYS = ['id', 'propertyId', 'name', 'createdAt', 'updatedAt'];
const PROPERTY_ACCOUNT_ROW_KEYS = [
  'id',
  'propertyId',
  'unitId',
  'label',
  'provider',
  'accountNumber',
  'meterNumber',
  'notes',
  'createdAt',
  'updatedAt',
];
const PROPERTY_LESSEE_ROW_KEYS = [
  'id',
  'propertyId',
  'unitId',
  'fullName',
  'idType',
  'idNumber',
  'contactNumber',
  'previousAddress',
  'leaseStart',
  'leaseEnd',
  'createdAt',
  'updatedAt',
];
// Every spelling an owner's identity could leak under. None may appear.
const OWNER_KEYS = ['ownerId', 'owner_id', 'owner', 'userId', 'user_id'];

function assertEnvelope(response, { status, success }) {
  assert.ok(response.body, `expected a JSON envelope, got: ${response.text?.slice(0, 200)}`);
  assert.strictEqual(response.status, status, `expected HTTP ${status}, got ${response.status}`);
  assert.strictEqual(
    response.body.success,
    success,
    `expected success ${success}, got ${JSON.stringify(response.body.success)}`
  );
  assert.strictEqual(typeof response.body.message, 'string', 'envelope message must be a string');
  assert.ok(response.body.message.length > 0, 'envelope message must be non-empty');
  for (const key of Object.keys(response.body)) {
    assert.ok(
      ['success', 'message', 'data'].includes(key),
      `envelope must carry only success/message/data, found "${key}"`
    );
  }
  return response.body;
}

function assertTrimmedNonEmptyString(value, label) {
  assert.strictEqual(typeof value, 'string', `${label} must be a string`);
  assert.ok(value.length > 0, `${label} must be non-empty`);
  assert.strictEqual(value, value.trim(), `${label} must be trimmed`);
}

function assertOptionalText(value, label) {
  if (value === null) return;
  assertTrimmedNonEmptyString(value, label);
}

/** A unit row nested in a property: id, propertyId, trimmed name, timestamps. */
function assertPropertyUnitRow(unit, { label = 'property unit', propertyId = null } = {}) {
  assert.ok(unit, `${label} must be an object, not null`);
  assert.strictEqual(typeof unit, 'object', `${label} must be an object`);
  for (const key of PROPERTY_UNIT_ROW_KEYS) {
    assert.ok(key in unit, `${label} must carry camelCase field "${key}"`);
  }
  assertTrimmedNonEmptyString(unit.id, `${label}.id`);
  assertTrimmedNonEmptyString(unit.propertyId, `${label}.propertyId`);
  if (propertyId !== null) {
    assert.strictEqual(unit.propertyId, propertyId, `${label}.propertyId must match its property`);
  }
  assertTrimmedNonEmptyString(unit.name, `${label}.name`);
  assert.ok(!Number.isNaN(Date.parse(unit.createdAt)), `${label}.createdAt must be a timestamp`);
  assert.ok(!Number.isNaN(Date.parse(unit.updatedAt)), `${label}.updatedAt must be a timestamp`);
  assertNoOwner(unit, label);
  return unit;
}

/** An account row nested in a property: flexible optionals, nullable unitId. */
function assertPropertyAccountRow(
  account,
  { label = 'property account', propertyId = null, unitIds = null } = {}
) {
  assert.ok(account, `${label} must be an object, not null`);
  assert.strictEqual(typeof account, 'object', `${label} must be an object`);
  for (const key of PROPERTY_ACCOUNT_ROW_KEYS) {
    assert.ok(key in account, `${label} must carry camelCase field "${key}"`);
  }
  assertTrimmedNonEmptyString(account.id, `${label}.id`);
  assertTrimmedNonEmptyString(account.propertyId, `${label}.propertyId`);
  if (propertyId !== null) {
    assert.strictEqual(
      account.propertyId,
      propertyId,
      `${label}.propertyId must match its property`
    );
  }
  assert.ok(
    account.unitId === null || typeof account.unitId === 'string',
    `${label}.unitId must be a string or null`
  );
  if (account.unitId !== null) {
    assertTrimmedNonEmptyString(account.unitId, `${label}.unitId`);
    if (unitIds !== null) {
      assert.ok(
        unitIds.has(account.unitId),
        `${label}.unitId must name a unit on the same property`
      );
    }
  }
  assertTrimmedNonEmptyString(account.label, `${label}.label`);
  assertOptionalText(account.provider, `${label}.provider`);
  assertOptionalText(account.accountNumber, `${label}.accountNumber`);
  assertOptionalText(account.meterNumber, `${label}.meterNumber`);
  assertOptionalText(account.notes, `${label}.notes`);
  assert.ok(!Number.isNaN(Date.parse(account.createdAt)), `${label}.createdAt must be a timestamp`);
  assert.ok(!Number.isNaN(Date.parse(account.updatedAt)), `${label}.updatedAt must be a timestamp`);
  assertNoOwner(account, label);
  return account;
}

/**
 * A lessee row: property/unit scope, required identity details, optional
 * contact/previous-address (null or trimmed non-empty), lease dates, and no
 * owner on the wire.
 */
function assertPropertyLesseeRow(row, { label = 'property lessee', propertyId = null, unitIds = null } = {}) {
  assert.ok(row, `${label} must be an object, not null`);
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of PROPERTY_LESSEE_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assertTrimmedNonEmptyString(row.id, `${label}.id`);
  assertTrimmedNonEmptyString(row.propertyId, `${label}.propertyId`);
  if (propertyId !== null) {
    assert.strictEqual(
      row.propertyId,
      propertyId,
      `${label}.propertyId must match its property`
    );
  }
  assert.ok(
    row.unitId === null || typeof row.unitId === 'string',
    `${label}.unitId must be a string or null`
  );
  if (row.unitId !== null) {
    assertTrimmedNonEmptyString(row.unitId, `${label}.unitId`);
    if (unitIds !== null) {
      assert.ok(
        unitIds.has(row.unitId),
        `${label}.unitId must name a unit on the same property`
      );
    }
  }
  assertTrimmedNonEmptyString(row.fullName, `${label}.fullName`);
  assertTrimmedNonEmptyString(row.idType, `${label}.idType`);
  assertTrimmedNonEmptyString(row.idNumber, `${label}.idNumber`);
  assertOptionalText(row.contactNumber, `${label}.contactNumber`);
  assertOptionalText(row.previousAddress, `${label}.previousAddress`);
  assert.ok(
    isCalendarDate(row.leaseStart),
    `${label}.leaseStart must be a real calendar day as YYYY-MM-DD (got ${JSON.stringify(row.leaseStart)})`
  );
  assertOptionalCalendarDate(row.leaseEnd, `${label}.leaseEnd`);
  if (row.leaseEnd !== null) {
    assert.ok(
      row.leaseEnd >= row.leaseStart,
      `${label}.leaseEnd must be on or after its leaseStart`
    );
  }
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);
  assert.ok(!Number.isNaN(Date.parse(row.updatedAt)), `${label}.updatedAt must be a timestamp`);
  assertNoOwner(row, label);
  return row;
}

function assertCreationOrder(rows, label) {
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    assert.ok(
      Date.parse(previous.createdAt) <= Date.parse(current.createdAt),
      `${label} must stay in creation order (row ${index} broke it)`
    );
  }
}

function assertPropertyRow(row, { label = 'property row' } = {}) {
  assert.ok(row, `${label} must be an object, not null`);
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of PROPERTY_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assert.strictEqual(typeof row.id, 'string', `${label}.id must be a string (uuid)`);
  assert.strictEqual(typeof row.name, 'string', `${label}.name must be a string`);
  assert.strictEqual(typeof row.address, 'string', `${label}.address must be a string`);
  assert.ok(PROPERTY_TYPES.has(row.type), `${label}.type must be one of residential/commercial/lot`);
  assert.ok(Array.isArray(row.units), `${label}.units must be an array of unit records`);
  assert.ok(Array.isArray(row.accounts), `${label}.accounts must be an array of account records`);
  assert.strictEqual(typeof row.isActive, 'boolean', `${label}.isActive must be a boolean`);
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);

  const unitIds = new Set();
  row.units.forEach((unit, index) => {
    assertPropertyUnitRow(unit, {
      label: `${label}.units[${index}]`,
      propertyId: row.id,
    });
    assert.ok(!unitIds.has(unit.id), `${label}.units must not repeat unit id ${unit.id}`);
    unitIds.add(unit.id);
  });
  assertCreationOrder(row.units, `${label}.units`);

  const accountIds = new Set();
  row.accounts.forEach((account, index) => {
    assertPropertyAccountRow(account, {
      label: `${label}.accounts[${index}]`,
      propertyId: row.id,
      unitIds,
    });
    assert.ok(
      !accountIds.has(account.id),
      `${label}.accounts must not repeat account id ${account.id}`
    );
    accountIds.add(account.id);
  });
  assertCreationOrder(row.accounts, `${label}.accounts`);

  for (const key of OWNER_KEYS) {
    assert.ok(!(key in row), `${label} must not expose the owner (found "${key}")`);
  }
  return row;
}

// --- Ledger entries (the transactions capability) ---
//
// The write shape is { propertyId, date, description, category, type, amount,
// id? }; the read shape adds createdAt and the server's id, and never carries
// the owner — the API derives it from the verified session and keeps it
// server-side.

const TRANSACTION_TYPES = new Set(['income', 'expense']);
const TRANSACTION_ROW_KEYS = [
  'id',
  'propertyId',
  'date',
  'description',
  'category',
  'type',
  'amount',
  'createdAt',
];
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// A real calendar day, not just a date-shaped string: date is a calendar
// value under the Local-Date Rule, so 2026-02-30 is not a date at all.
function isCalendarDate(value) {
  if (typeof value !== 'string') return false;
  const match = CALENDAR_DATE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

// Pesos with at most two decimal places. The check is on the value, not on a
// formatted string: JSON numbers drop trailing zeros, so 1450.50 travels as
// 1450.5 and must still be exact to the cent.
function assertAmountScale(amount, label) {
  assert.strictEqual(typeof amount, 'number', `${label} must be a number`);
  assert.ok(Number.isFinite(amount), `${label} must be finite`);
  const cents = amount * 100;
  assert.ok(
    Math.abs(cents - Math.round(cents)) < 1e-6,
    `${label} must have at most two decimal places (got ${amount})`
  );
}

function assertTransactionRow(row, { label = 'ledger entry' } = {}) {
  assert.ok(row, `${label} must be an object, not null`);
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of TRANSACTION_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assert.strictEqual(typeof row.id, 'string', `${label}.id must be a string (uuid)`);
  assert.ok(row.id.length > 0, `${label}.id must be non-empty`);
  assert.strictEqual(typeof row.propertyId, 'string', `${label}.propertyId must be a string (uuid)`);
  assert.ok(
    isCalendarDate(row.date),
    `${label}.date must be a real calendar day as YYYY-MM-DD (got ${JSON.stringify(row.date)})`
  );
  assert.strictEqual(typeof row.description, 'string', `${label}.description must be a string`);
  assert.ok(row.description.length > 0, `${label}.description must be non-empty`);
  assert.strictEqual(typeof row.category, 'string', `${label}.category must be a string`);
  assert.ok(row.category.length > 0, `${label}.category must be non-empty`);
  assert.ok(
    TRANSACTION_TYPES.has(row.type),
    `${label}.type must be one of income/expense (got ${JSON.stringify(row.type)})`
  );
  assertAmountScale(row.amount, `${label}.amount`);
  assert.ok(row.amount > 0, `${label}.amount must be positive`);
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);
  for (const key of OWNER_KEYS) {
    assert.ok(!(key in row), `${label} must not expose the owner (found "${key}")`);
  }
  return row;
}

// --- Payment reminders (the payment-reminders capability) ---
//
// The read shapes are camelCase and carry no owner: the route takes the owner
// from the verified session. Dates are local calendar days, amounts are pesos
// exact to the cent, and the frequency and status are closed enums.

const REMINDER_FREQUENCIES = new Set(['monthly', 'quarterly', 'annual', 'one_off']);
const OCCURRENCE_STATUSES = new Set(['pending', 'paid', 'skipped']);

const PAYMENT_LABEL_ROW_KEYS = [
  'id',
  'name',
  'category',
  'usageCount',
  'createdAt',
  'updatedAt',
];
const PAYMENT_REMINDER_ROW_KEYS = [
  'id',
  'propertyId',
  'propertyName',
  'labelId',
  'labelName',
  'frequency',
  'startDate',
  'endDate',
  'dueDay',
  'defaultAmount',
  'notes',
  'nextDueDate',
  'horizonEnd',
  'createdAt',
  'updatedAt',
];
const OCCURRENCE_ROW_KEYS = [
  'id',
  'reminderId',
  'dueDate',
  'expectedAmount',
  'status',
  'paidDate',
  'paidAmount',
  'linkedTransactionId',
  'createdAt',
  'updatedAt',
];

function assertNoOwner(row, label) {
  for (const key of OWNER_KEYS) {
    assert.ok(!(key in row), `${label} must not expose the owner (found "${key}")`);
  }
}

function assertOptionalCalendarDate(value, label) {
  assert.ok(
    value === null || isCalendarDate(value),
    `${label} must be null or a real calendar day as YYYY-MM-DD (got ${JSON.stringify(value)})`
  );
}

function assertOptionalAmount(value, label) {
  if (value === null) return;
  assertAmountScale(value, label);
  assert.ok(value >= 0, `${label} must be zero or greater (got ${value})`);
}

/** A picklist entry: its name, its mapped category name, and its usage count. */
function assertPaymentLabelRow(row, { label = 'payment label' } = {}) {
  assert.ok(row, `${label} must be an object, not null`);
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of PAYMENT_LABEL_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assert.strictEqual(typeof row.id, 'string', `${label}.id must be a string (uuid)`);
  assert.ok(row.id.length > 0, `${label}.id must be non-empty`);
  assert.strictEqual(typeof row.name, 'string', `${label}.name must be a string`);
  assert.ok(row.name.trim().length > 0, `${label}.name must be non-empty`);
  // The category is a cross-store name, not a foreign key: null reads unmapped.
  assert.ok(
    row.category === null || typeof row.category === 'string',
    `${label}.category must be a string or null (got ${JSON.stringify(row.category)})`
  );
  assert.ok(
    typeof row.usageCount === 'number' && Number.isInteger(row.usageCount) && row.usageCount >= 0,
    `${label}.usageCount must be a non-negative integer (got ${JSON.stringify(row.usageCount)})`
  );
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);
  assert.ok(!Number.isNaN(Date.parse(row.updatedAt)), `${label}.updatedAt must be a timestamp`);
  assertNoOwner(row, label);
  return row;
}

/** A reminder summary: its names, its recurrence, and the next pending due. */
function assertPaymentReminderRow(row, { label = 'payment reminder' } = {}) {
  assert.ok(row, `${label} must be an object, not null`);
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of PAYMENT_REMINDER_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assert.strictEqual(typeof row.id, 'string', `${label}.id must be a string (uuid)`);
  assert.ok(row.id.length > 0, `${label}.id must be non-empty`);
  assert.strictEqual(typeof row.propertyId, 'string', `${label}.propertyId must be a string (uuid)`);
  assert.strictEqual(typeof row.labelId, 'string', `${label}.labelId must be a string (uuid)`);
  assert.strictEqual(typeof row.propertyName, 'string', `${label}.propertyName must be a string`);
  assert.strictEqual(typeof row.labelName, 'string', `${label}.labelName must be a string`);
  assert.ok(
    REMINDER_FREQUENCIES.has(row.frequency),
    `${label}.frequency must be one of monthly/quarterly/annual/one_off (got ${JSON.stringify(row.frequency)})`
  );
  assert.ok(
    isCalendarDate(row.startDate),
    `${label}.startDate must be a real calendar day as YYYY-MM-DD (got ${JSON.stringify(row.startDate)})`
  );
  assertOptionalCalendarDate(row.endDate, `${label}.endDate`);
  if (row.endDate !== null) {
    assert.ok(row.endDate >= row.startDate, `${label}.endDate must be on or after its start date`);
  }
  assert.ok(
    typeof row.dueDay === 'number' && Number.isInteger(row.dueDay) && row.dueDay >= 1 && row.dueDay <= 31,
    `${label}.dueDay must be a whole number from 1 to 31 (got ${JSON.stringify(row.dueDay)})`
  );
  assertAmountScale(row.defaultAmount, `${label}.defaultAmount`);
  assert.ok(row.defaultAmount >= 0, `${label}.defaultAmount must be zero or greater`);
  assert.ok(
    row.notes === null || typeof row.notes === 'string',
    `${label}.notes must be a string or null`
  );
  assertOptionalCalendarDate(row.nextDueDate, `${label}.nextDueDate`);
  assert.ok(
    isCalendarDate(row.horizonEnd),
    `${label}.horizonEnd must be a real calendar day as YYYY-MM-DD (got ${JSON.stringify(row.horizonEnd)})`
  );
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);
  assert.ok(!Number.isNaN(Date.parse(row.updatedAt)), `${label}.updatedAt must be a timestamp`);
  assertNoOwner(row, label);
  return row;
}

/** One materialized due date and its own expected/paid amounts. */
function assertOccurrenceRow(row, { label = 'payment occurrence' } = {}) {
  assert.ok(row, `${label} must be an object, not null`);
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of OCCURRENCE_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assert.strictEqual(typeof row.id, 'string', `${label}.id must be a string (uuid)`);
  assert.ok(row.id.length > 0, `${label}.id must be non-empty`);
  assert.strictEqual(typeof row.reminderId, 'string', `${label}.reminderId must be a string (uuid)`);
  assert.ok(
    isCalendarDate(row.dueDate),
    `${label}.dueDate must be a real calendar day as YYYY-MM-DD (got ${JSON.stringify(row.dueDate)})`
  );
  assertAmountScale(row.expectedAmount, `${label}.expectedAmount`);
  assert.ok(row.expectedAmount >= 0, `${label}.expectedAmount must be zero or greater`);
  assert.ok(
    OCCURRENCE_STATUSES.has(row.status),
    `${label}.status must be one of pending/paid/skipped (got ${JSON.stringify(row.status)})`
  );
  assertOptionalCalendarDate(row.paidDate, `${label}.paidDate`);
  assertOptionalAmount(row.paidAmount, `${label}.paidAmount`);
  assert.ok(
    row.linkedTransactionId === null || typeof row.linkedTransactionId === 'string',
    `${label}.linkedTransactionId must be a string or null`
  );
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);
  assert.ok(!Number.isNaN(Date.parse(row.updatedAt)), `${label}.updatedAt must be a timestamp`);
  assertNoOwner(row, label);
  return row;
}

module.exports = {
  assertEnvelope,
  assertPropertyRow,
  assertPropertyUnitRow,
  assertPropertyAccountRow,
  assertPropertyLesseeRow,
  PROPERTY_TYPES,
  assertTransactionRow,
  assertPaymentLabelRow,
  assertPaymentReminderRow,
  assertOccurrenceRow,
  isCalendarDate,
};
