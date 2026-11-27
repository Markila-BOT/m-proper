'use strict';

// Shared HTTP-contract assertions: the { success, message, data? } envelope
// and the camelCase property row. Step files stay pure intent + assertions.

const assert = require('node:assert/strict');

const PROPERTY_TYPES = new Set(['residential', 'commercial', 'lot']);
const PROPERTY_ROW_KEYS = ['id', 'name', 'address', 'type', 'isActive', 'createdAt'];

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

function assertPropertyRow(row, { label = 'property row' } = {}) {
  assert.strictEqual(typeof row, 'object', `${label} must be an object`);
  for (const key of PROPERTY_ROW_KEYS) {
    assert.ok(key in row, `${label} must carry camelCase field "${key}"`);
  }
  assert.strictEqual(typeof row.id, 'string', `${label}.id must be a string (uuid)`);
  assert.strictEqual(typeof row.name, 'string', `${label}.name must be a string`);
  assert.strictEqual(typeof row.address, 'string', `${label}.address must be a string`);
  assert.ok(PROPERTY_TYPES.has(row.type), `${label}.type must be one of residential/commercial/lot`);
  assert.strictEqual(typeof row.isActive, 'boolean', `${label}.isActive must be a boolean`);
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)), `${label}.createdAt must be a timestamp`);
  if ('units' in row) {
    assert.ok(
      typeof row.units === 'number' && Number.isInteger(row.units),
      `${label}.units must be an integer when present`
    );
  }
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
// Every spelling an owner's identity could leak under. None may appear.
const OWNER_KEYS = ['ownerId', 'owner_id', 'owner', 'userId', 'user_id'];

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

module.exports = {
  assertEnvelope,
  assertPropertyRow,
  PROPERTY_TYPES,
  assertTransactionRow,
};
