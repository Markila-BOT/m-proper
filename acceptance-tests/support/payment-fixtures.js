'use strict';

// Shared arrangement and readers for the payment-reminders scenarios. The step
// files stay intent-level: this module knows the API's shapes, the arrangement
// order the owner-scoped rules force, and how to clear a stranded row from an
// earlier run. Every row it arranges is created through the authenticated API
// as the landlord who holds it and is recorded on the World for the After hook
// (`removeScenarioPaymentRecords`: reminders first, then labels).

const assert = require('node:assert/strict');

const {
  assertEnvelope,
  assertPaymentLabelRow,
  assertPaymentReminderRow,
  assertOccurrenceRow,
} = require('./api-shapes');

// --- readers ---

// The fixed local date the generation scenarios both arrange and read with.
// The reminder's create payload states it and the detail read repeats it, so an
// open-ended horizon (ten years from today) is the same on every run.
const REMINDER_TODAY = '2026-01-01';

// Every label in a list response, with the shape each row must satisfy.
function listedLabels(response, label = 'the label list') {
  const body = assertEnvelope(response, { status: 200, success: true });
  assert.ok(Array.isArray(body.data), `${label}: data must be an array of payment labels`);
  for (const row of body.data) {
    assertPaymentLabelRow(row, { label });
  }
  return body.data;
}

// Every reminder summary in a list response.
function listedReminders(response, label = 'the reminder list') {
  const body = assertEnvelope(response, { status: 200, success: true });
  assert.ok(Array.isArray(body.data), `${label}: data must be an array of payment reminders`);
  for (const row of body.data) {
    assertPaymentReminderRow(row, { label });
  }
  return body.data;
}

// One reminder read by id, with its materialized occurrences.
function reminderDetail(response, label = 'the reminder by id') {
  const body = assertEnvelope(response, { status: 200, success: true });
  assertPaymentReminderRow(body.data, { label });
  assert.ok(
    Array.isArray(body.data.occurrences),
    `${label}: data.occurrences must be an array of materialized occurrences`
  );
  for (const row of body.data.occurrences) {
    assertOccurrenceRow(row, { label: `${label} occurrence` });
    assert.strictEqual(
      row.reminderId,
      body.data.id,
      `${label}: every occurrence must hang from the reminder it was read with`
    );
  }
  return body.data;
}

// The due dates of a detail read, oldest first (the API's own order).
function dueDatesOf(detail) {
  const dates = detail.occurrences.map((occurrence) => occurrence.dueDate);
  for (let index = 1; index < dates.length; index += 1) {
    assert.ok(
      dates[index - 1] < dates[index],
      `occurrence due dates must be strictly increasing and unique: ` +
        `${dates[index - 1]} then ${dates[index]}`
    );
  }
  return dates;
}

// --- occurrence readers and pickers ---

// The detail read a scenario repeats after each state change, always with the
// same fixed day the arrangement created the reminder with.
async function readReminderDetail(world, reminderId, today) {
  return reminderDetail(
    await world.getPaymentReminderById(reminderId, {}, { today }),
    'the reminder read by id'
  );
}

// The occurrences of one calendar year, in the API's own (oldest-first) order.
function occurrencesInYear(detail, year) {
  return detail.occurrences.filter((occurrence) => occurrence.dueDate.startsWith(`${year}-`));
}

// The pending occurrences, oldest first.
function pendingOccurrences(detail) {
  return detail.occurrences.filter((occurrence) => occurrence.status === 'pending');
}

// The earliest pending occurrence that is due on or before `today`: the row an
// operator would act on now, and the one whose status change moves the
// reminder's next pending due date.
function firstDuePendingOccurrence(detail, today) {
  const due = pendingOccurrences(detail).filter((occurrence) => occurrence.dueDate <= today);
  assert.ok(
    due.length > 0,
    `the arrangement must leave a pending occurrence due on or before ${today} ` +
      `(got ${detail.occurrences.map((row) => `${row.dueDate}:${row.status}`).slice(0, 4).join(', ')}…)`
  );
  return due[0];
}

// One occurrence of a detail read by id; a vanished row is a failed assertion,
// not a TypeError.
function occurrenceById(detail, id) {
  const found = detail.occurrences.find((occurrence) => occurrence.id === id);
  assert.ok(
    found,
    `the occurrence ${id} must still be in the reminder's history ` +
      `(it holds ${detail.occurrences.map((row) => row.id).join(', ')})`
  );
  return found;
}

// The fields that make up one occurrence's history, compared whole when a
// scenario asserts that an edit preserved it.
function historyFieldsOf(occurrence) {
  return {
    id: occurrence.id,
    dueDate: occurrence.dueDate,
    expectedAmount: occurrence.expectedAmount,
    status: occurrence.status,
    paidDate: occurrence.paidDate,
    paidAmount: occurrence.paidAmount,
    linkedTransactionId: occurrence.linkedTransactionId,
  };
}

// --- the occurrence write the lifecycle scenarios need ---

// PATCHes one occurrence with the fixed local day and insists on the update
// contract (200, an envelope, the updated row). The failure message names the
// intent, so a missing route reads as "marking … failed (HTTP 404 …)" rather
// than as a bare status mismatch.
async function updateOccurrence(world, occurrenceId, changes, intent) {
  const response = await world.patchPaymentOccurrence(occurrenceId, {
    today: REMINDER_TODAY,
    ...changes,
  });
  assert.ok(
    response.body &&
      response.status === 200 &&
      response.body.success === true &&
      response.body.data !== undefined,
    `${intent} failed: the occurrence PATCH must answer 200 with the updated row ` +
      `(HTTP ${response.status}: ${response.text && response.text.slice(0, 200)})`
  );
  assertOccurrenceRow(response.body.data, { label: `${intent} response` });
  return response;
}

// PATCHes a reminder's rule, insisting on the same update contract.
async function updateReminderRule(world, reminderId, changes, intent = 'the reminder edit') {
  const response = await world.patchPaymentReminder(reminderId, {
    today: REMINDER_TODAY,
    ...changes,
  });
  assert.ok(
    response.body &&
      response.status === 200 &&
      response.body.success === true &&
      response.body.data !== undefined,
    `${intent} failed: the reminder PATCH must answer 200 with the updated summary ` +
      `(HTTP ${response.status}: ${response.text && response.text.slice(0, 200)})`
  );
  assertPaymentReminderRow(response.body.data, { label: `${intent} response` });
  return response;
}

// --- the currency of a label ("Realty Tax" and its case variants) ---

function sameName(left, right) {
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function labelsNamed(rows, name) {
  return rows.filter((row) => sameName(row.name, name));
}

// Deletes every label the owner holds under this name, deleting the reminders
// that pin it first: a label name is unique per landlord, so a label stranded
// by an earlier failed run would otherwise collide with this run's create, and
// a label still in use refuses deletion (the design's teardown risk).
async function clearLabelsNamed(world, name) {
  const labels = listedLabels(await world.fetchPaymentLabelsListQuiet(), 'the label list');
  for (const label of labelsNamed(labels, name)) {
    const reminders = listedReminders(
      await world.fetchPaymentRemindersListQuiet(),
      'the reminder list'
    ).filter((reminder) => reminder.labelId === label.id);
    for (const reminder of reminders) {
      await world.deleteProbePaymentReminder(reminder.id);
    }
    const deleted = await world.deleteProbePaymentLabel(label.id);
    assert.ok(
      deleted.status === 200 || deleted.status === 404,
      `arrangement failed: the label "${label.name}" could not be cleared (HTTP ${deleted.status}: ` +
        `${deleted.text && deleted.text.slice(0, 200)})`
    );
  }
}

// --- arrangement ---

// A property the named owner holds, created through the authenticated API with
// that owner's own cookie session. `name` is the operator-visible name a
// scenario's Gherkin names; the default is a run-stamped probe name so the
// teardown sweep recognizes it.
async function arrangeOwnedProperty(
  world,
  { name = null, identity = null, address = 'Acceptance Probe Way Payment' } = {}
) {
  const overrides = name === null ? { address } : { name, address };
  const response = identity
    ? await world.postProbePropertyAs(identity, overrides)
    : await world.postProbeProperty(overrides);
  assert.ok(
    response.status === 201 && response.body && response.body.data && response.body.data.id,
    `arrangement failed: ${identity || 'the primary'} owner's property was not created ` +
      `(HTTP ${response.status}: ${response.text && response.text.slice(0, 200)})`
  );
  return response.body.data;
}

// A label the primary owner holds under `name`, cleared of anything an earlier
// run stranded under the same name first. The label is recorded for the After
// hook, so the suite leaves no label of its own behind.
async function arrangePaymentLabel(world, { name = null, category = 'Property Taxes' } = {}) {
  if (name !== null) await clearLabelsNamed(world, name);
  const response = await world.postProbePaymentLabel(
    name === null ? { category } : { name, category }
  );
  assert.strictEqual(
    response.status,
    201,
    `arrangement failed: the payment label was not created (HTTP ${response.status}: ` +
      `${response.text && response.text.slice(0, 200)})`
  );
  return assertPaymentLabelRow(response.body.data, { label: 'arranged payment label' });
}

// A reminder hanging from the given property and label, as the primary owner.
async function arrangeReminder(world, { property, label, ...overrides } = {}) {
  assert.ok(property && property.id, 'the reminder needs an arranged property');
  assert.ok(label && label.id, 'the reminder needs an arranged label');
  const response = await world.postProbePaymentReminder({
    propertyId: property.id,
    labelId: label.id,
    ...overrides,
  });
  assert.strictEqual(
    response.status,
    201,
    `arrangement failed: the reminder was not created (HTTP ${response.status}: ` +
      `${response.text && response.text.slice(0, 200)})`
  );
  return assertPaymentReminderRow(response.body.data, { label: 'arranged reminder' });
}

// The arrangement the generation scenarios share: one owned property, one
// owned label, and one reminder carrying the rule the Given names.
async function arrangeGeneratingReminder(world, { frequency, startDate, dueDay, defaultAmount = 4500 }) {
  world.reminderProperty = await arrangeOwnedProperty(world);
  world.reminderLabel = await arrangePaymentLabel(world);
  // The detail read repeats the same fixed day the create stated, so the
  // generation the scenario asserts over is the one this arrangement asked for.
  world.reminderToday = REMINDER_TODAY;
  world.subjectReminder = await arrangeReminder(world, {
    property: world.reminderProperty,
    label: world.reminderLabel,
    frequency,
    startDate,
    dueDay,
    defaultAmount,
  });
  return world.subjectReminder;
}

// --- refusals shared with the properties capability ---

// The reminders' own refusal: a reminder naming a property the caller does not
// own is refused exactly as an unknown id is, so existence does not leak.
function assertReminderCreateRefused(world) {
  const response = world.lastResponse();
  const body = assertEnvelope(response, { status: 404, success: false });
  assert.ok(!('data' in body), 'the refusal must carry no data');
  return body;
}

// --- calendar arithmetic the horizon assertions need ---

function pad(value) {
  return String(value).padStart(2, '0');
}

// Shifts a YYYY-MM-DD calendar day by whole months, clamping the day to the
// target month's last day — the same arithmetic the Local-Date Rule requires.
function shiftMonths(date, months) {
  const [year, month, day] = date.split('-').map(Number);
  const monthIndex = month - 1 + months;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return `${targetYear}-${pad(targetMonth + 1)}-${pad(Math.min(day, lastDay))}`;
}

module.exports = {
  REMINDER_TODAY,
  listedLabels,
  listedReminders,
  reminderDetail,
  dueDatesOf,
  readReminderDetail,
  occurrencesInYear,
  pendingOccurrences,
  firstDuePendingOccurrence,
  occurrenceById,
  historyFieldsOf,
  updateOccurrence,
  updateReminderRule,
  labelsNamed,
  clearLabelsNamed,
  arrangeOwnedProperty,
  arrangePaymentLabel,
  arrangeReminder,
  arrangeGeneratingReminder,
  assertReminderCreateRefused,
  shiftMonths,
};
