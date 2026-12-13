'use strict';

// Step definitions for the payment-reminders capability (the
// payment-reminders delta), covering the API scenarios this change's tasks
// 2.2 and 3.1 own:
//
//   - owner scoping: another landlord's rows are invisible and read as 404, a
//     reminder cannot name a property the caller does not own, and an
//     unauthenticated request is refused before anything is read or written;
//   - the managed label picklist: create and list, delete-in-use refused with
//     the holding reminder named, delete-unused;
//   - the reminder definition: a quarterly create with its default amount, and
//     the invalid due day refusal;
//   - generation: the month-end clamp, the quarterly step, the annual month,
//     the one-off's single date, and the open-ended horizon.
//
// Every request carries the harness's cookie session — test owner A through
// `seededSubject('primary')` (the default), test owner B through
// `seededSubject('second')`, each in its own jar; `{ session: false }` carries
// no cookie at all. Rows are created through the authenticated API and removed
// by the After hook (`removeScenarioPaymentRecords`: reminders before labels,
// because a label in use refuses deletion).

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const {
  assertEnvelope,
  assertPaymentLabelRow,
  assertPaymentReminderRow,
} = require('../support/api-shapes');
const {
  listedLabels,
  listedReminders,
  reminderDetail,
  dueDatesOf,
  labelsNamed,
  clearLabelsNamed,
  arrangeOwnedProperty,
  arrangePaymentLabel,
  arrangeReminder,
  arrangeGeneratingReminder,
  shiftMonths,
} = require('../support/payment-fixtures');

// The rows a list must still hold, compared whole: an unauthenticated request
// and a refused one may not change a single field.
function fingerprint(rows) {
  return rows.map((row) => JSON.stringify(row)).sort();
}

// ===========================================================================
// Rule: Payment records are owner-scoped
// ===========================================================================

Given('landlord A owns a reminder for their property', async function () {
  // Landlord A is the operator the suite is signed in as (the primary owner).
  this.reminderProperty = await arrangeOwnedProperty(this);
  this.reminderLabel = await arrangePaymentLabel(this);
  this.reminderOfA = await arrangeReminder(this, {
    property: this.reminderProperty,
    label: this.reminderLabel,
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
  });
});

When('landlord B lists payment reminders', async function () {
  // Landlord B (the second seeded owner) reads in its own cookie jar.
  this.listSubject = await this.seededSubject('second');
  await this.getPaymentRemindersList(this.listSubject);
});

Then("the list does not contain A's reminder", async function () {
  const rows = listedReminders(this.lastResponse(), 'landlord B’s payment reminders');
  assert.ok(
    !rows.some((row) => row.id === this.reminderOfA.id),
    `landlord B's list must not contain A's reminder ${this.reminderOfA.id}`
  );
  assert.ok(
    !this.lastResponse().text.includes(this.reminderOfA.id),
    'the raw response must not even name A’s reminder id'
  );

  // The row really exists: A still lists it with A's own session, so the
  // absence above is the owner predicate and not a reminder that never landed.
  const owned = listedReminders(
    await this.fetchPaymentRemindersListQuiet(await this.seededSubject('primary')),
    'landlord A’s payment reminders'
  );
  assert.ok(
    owned.some((row) => row.id === this.reminderOfA.id),
    `landlord A must still see their own reminder ${this.reminderOfA.id}`
  );
});

Then("reading A's reminder by id answers 404", async function () {
  const response = await this.getPaymentReminderById(this.reminderOfA.id, this.listSubject);
  const body = assertEnvelope(response, { status: 404, success: false });
  assert.ok(!('data' in body), 'the 404 must carry no data, so the row is not leaked');

  // Exactly as an unknown id answers: A's own read still succeeds.
  const own = await this.fetchPaymentReminderQuiet(this.reminderOfA.id);
  assert.strictEqual(
    own.status,
    200,
    `the reminder ${this.reminderOfA.id} must still be readable by its own landlord (HTTP ${own.status})`
  );
});

Given('landlord B does not own the property "Accrual Test House"', async function () {
  // The property exists, but under the other seeded landlord: the caller names
  // a real row it cannot see, so the refusal must be a 404 and not a 400.
  this.foreignProperty = await arrangeOwnedProperty(this, {
    identity: 'second',
    name: 'Accrual Test House',
    address: 'Acceptance Probe Way Payment Foreign',
  });
  // A label the caller really owns: only the property is foreign.
  this.reminderLabel = await arrangePaymentLabel(this);
});

When('B creates a reminder for that property', async function () {
  // The acting landlord is the primary owner (test owner A); the spec's letter
  // B names the landlord who does not own the property.
  this.refusedReminderPayload = this.paymentReminderPayload({
    propertyId: this.foreignProperty.id,
    labelId: this.reminderLabel.id,
  });
  await this.postPaymentReminder(this.refusedReminderPayload);
});

Then('no reminder is created', async function () {
  // The refusal carried no row.
  const body = this.lastResponse().body;
  assert.ok(body && !('data' in body), 'a refused create must carry no data row');

  // And the caller's own list holds no reminder for the foreign property.
  const rows = listedReminders(
    await this.fetchPaymentRemindersListQuiet(),
    'the caller’s payment reminders'
  );
  assert.deepStrictEqual(
    rows.filter((row) => row.propertyId === this.foreignProperty.id),
    [],
    `no reminder may hang from the property ${this.foreignProperty.id}, which the caller does not own`
  );
});

Given('a reminders request with no access token', async function () {
  // A real property and label the refused write could have used, plus the
  // caller's own records as they stand before the unauthenticated request.
  this.unauthProperty = await arrangeOwnedProperty(this);
  this.unauthLabel = await arrangePaymentLabel(this);
  this.labelsBeforeRefusal = listedLabels(
    await this.fetchPaymentLabelsListQuiet(),
    'the label list before the refused request'
  );
  this.remindersBeforeRefusal = listedReminders(
    await this.fetchPaymentRemindersListQuiet(),
    'the reminder list before the refused request'
  );
  this.remindersRequestWithoutToken = true;
});

When('the API answers', async function () {
  assert.strictEqual(
    this.remindersRequestWithoutToken,
    true,
    'the scenario must have dropped the token first'
  );
  // Identity first: both a read and a write are answered at the boundary.
  await this.getPaymentRemindersList({ session: false });
  await this.postPaymentReminder(
    {
      propertyId: this.unauthProperty.id,
      labelId: this.unauthLabel.id,
      ...this.paymentReminderPayload(),
    },
    { session: false }
  );
});

Then('it answers 401 with the standard envelope', async function () {
  assert.strictEqual(this.responses.length, 2, 'both the read and the write must have been attempted');
  for (const response of this.responses) {
    const body = assertEnvelope(response, { status: 401, success: false });
    assert.ok(!('data' in body), 'the 401 must carry no data, so nothing was read');
  }
});

Then('nothing is read or written', async function () {
  const labels = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list');
  const reminders = listedReminders(await this.fetchPaymentRemindersListQuiet(), 'the reminder list');

  assert.deepStrictEqual(
    fingerprint(labels),
    fingerprint(this.labelsBeforeRefusal),
    'the refused requests must not change a single label'
  );
  assert.deepStrictEqual(
    fingerprint(reminders),
    fingerprint(this.remindersBeforeRefusal),
    'the refused requests must not change a single reminder'
  );
  assert.ok(
    !reminders.some((row) => row.propertyId === this.unauthProperty.id),
    'the refused write must not have created a reminder for the arranged property'
  );
});

// ===========================================================================
// Rule: Payment labels are a managed picklist
// ===========================================================================

Given('the label list has no label named "Realty Tax"', async function () {
  // A label name is unique per landlord, so a label an earlier failed run
  // stranded must go first — with any reminder still holding it, because a
  // label in use refuses deletion.
  await clearLabelsNamed(this, 'Realty Tax');
  const rows = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list');
  assert.strictEqual(
    labelsNamed(rows, 'Realty Tax').length,
    0,
    'the label list must hold no label named "Realty Tax" before the create'
  );
});

When('the operator creates a payment label "Realty Tax" mapped to "Property Taxes"', async function () {
  await this.postPaymentLabel({ name: 'Realty Tax', category: 'Property Taxes' });
});

Then('the label list returns "Realty Tax" with its mapped category', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 201, success: true });
  const created = assertPaymentLabelRow(body.data, { label: 'the created payment label' });
  assert.strictEqual(created.name, 'Realty Tax', 'the created label must carry its name');
  assert.strictEqual(
    created.category,
    'Property Taxes',
    'the created label must carry its mapped category name'
  );

  const rows = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list');
  const listed = rows.find((row) => row.id === created.id);
  assert.ok(listed, `the created label ${created.id} must be listed`);
  assert.strictEqual(listed.name, 'Realty Tax', 'the listed name must round-trip');
  assert.strictEqual(listed.category, 'Property Taxes', 'the listed category must round-trip');
  assert.strictEqual(listed.usageCount, 0, 'a label no reminder holds must read a zero usage count');
});

Given('a payment label "Realty Tax" is used by a payment reminder', async function () {
  this.subjectLabel = await arrangePaymentLabel(this, { name: 'Realty Tax' });
  this.labelProperty = await arrangeOwnedProperty(this);
  this.labelReminder = await arrangeReminder(this, {
    property: this.labelProperty,
    label: this.subjectLabel,
    frequency: 'monthly',
    startDate: '2026-02-15',
    dueDay: 15,
  });
});

When('the operator deletes that label', async function () {
  assert.ok(
    this.subjectLabel && this.subjectLabel.id,
    'the Given must have arranged the label the scenario deletes'
  );
  await this.deletePaymentLabelById(this.subjectLabel.id);
});

Then('the request is refused with an error naming the reminder that holds it', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 409, success: false });
  assert.ok(!('data' in body), 'the 409 refusal must carry no data');
  assert.ok(
    body.message.includes(this.labelProperty.name),
    `the message must name the holding reminder's property "${this.labelProperty.name}" ` +
      `(got "${body.message}")`
  );
  assert.ok(
    body.message.includes(this.labelReminder.startDate),
    `the message must name the holding reminder by its start date ${this.labelReminder.startDate} ` +
      `(got "${body.message}")`
  );
});

Then('the label remains in the list', async function () {
  const rows = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list');
  const listed = rows.find((row) => row.id === this.subjectLabel.id);
  assert.ok(
    listed,
    `the label ${this.subjectLabel.id} must survive the refused delete`
  );
  assert.strictEqual(listed.name, this.subjectLabel.name, 'the surviving label must be unchanged');
  assert.ok(listed.usageCount >= 1, 'the surviving label must still read its reminder usage');
});

Given('a payment label "Storage Fees" is used by no reminder', async function () {
  this.subjectLabel = await arrangePaymentLabel(this, { name: 'Storage Fees', category: 'Maintenance' });

  const reminders = listedReminders(
    await this.fetchPaymentRemindersListQuiet(),
    'the reminder list'
  );
  assert.ok(
    !reminders.some((row) => row.labelId === this.subjectLabel.id),
    'the arrangement must leave the label unused'
  );
  const listed = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list').find(
    (row) => row.id === this.subjectLabel.id
  );
  assert.ok(listed, `the arranged label ${this.subjectLabel.id} must be listed`);
  assert.strictEqual(listed.usageCount, 0, 'an unused label must read a zero usage count');
});

Then('the label is gone from the list', async function () {
  assertEnvelope(this.lastResponse(), { status: 200, success: true });

  const rows = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list');
  assert.ok(
    !rows.some((row) => row.id === this.subjectLabel.id),
    `the deleted label ${this.subjectLabel.id} must be gone from the list`
  );
  assert.strictEqual(
    labelsNamed(rows, 'Storage Fees').length,
    0,
    'no label named "Storage Fees" may remain for this landlord'
  );
});

// ===========================================================================
// Rule: A reminder defines a recurrence and a default amount
// ===========================================================================

Given('a property "Accrual Test House" and a label "Realty Tax" exist', async function () {
  this.reminderProperty = await arrangeOwnedProperty(this, { name: 'Accrual Test House' });
  this.reminderLabel = await arrangePaymentLabel(this, { name: 'Realty Tax' });
});

When('the operator creates a quarterly reminder starting on 2026-02-15 with due day 15 and a default amount of 4500', async function () {
  this.createdReminderPayload = this.paymentReminderPayload({
    propertyId: this.reminderProperty.id,
    labelId: this.reminderLabel.id,
    frequency: 'quarterly',
    startDate: '2026-02-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  await this.postPaymentReminder(this.createdReminderPayload);
});

Then('the reminder is listed for that property with its quarterly rule and 4500 default amount', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 201, success: true });
  const created = assertPaymentReminderRow(body.data, { label: 'the created reminder' });
  assert.strictEqual(created.propertyId, this.reminderProperty.id, 'the reminder must hang from that property');
  assert.strictEqual(created.propertyName, 'Accrual Test House', 'the reminder must carry its property name');
  assert.strictEqual(created.labelId, this.reminderLabel.id, 'the reminder must name the arranged label');
  assert.strictEqual(created.labelName, 'Realty Tax', 'the reminder must carry its label name');
  assert.strictEqual(created.frequency, 'quarterly', 'the reminder must carry its quarterly rule');
  assert.strictEqual(created.startDate, '2026-02-15', 'the reminder must carry its start date');
  assert.strictEqual(created.dueDay, 15, 'the reminder must carry its due day');
  assert.strictEqual(created.defaultAmount, 4500, 'the reminder must carry its default expected amount');
  assert.strictEqual(created.endDate, null, 'no end date was given, so the reminder is open-ended');
  this.createdReminder = created;

  const rows = listedReminders(await this.getPaymentRemindersList(), 'the owner’s payment reminders');
  const listed = rows.find((row) => row.id === created.id);
  assert.ok(listed, `the created reminder ${created.id} must be listed`);
  for (const key of ['propertyId', 'labelId', 'frequency', 'startDate', 'dueDay', 'defaultAmount']) {
    assert.deepStrictEqual(
      listed[key],
      created[key],
      `the listed reminder must keep its ${key}`
    );
  }
});

Given('a property and a label exist', async function () {
  this.reminderProperty = await arrangeOwnedProperty(this);
  this.reminderLabel = await arrangePaymentLabel(this);
});

When('the operator creates a reminder with due day 32', async function () {
  this.refusedReminderPayload = this.paymentReminderPayload({
    propertyId: this.reminderProperty.id,
    labelId: this.reminderLabel.id,
    dueDay: 32,
  });
  await this.postPaymentReminder(this.refusedReminderPayload);
});

Then('the request is refused with a message naming the due day', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 400, success: false });
  assert.ok(!('data' in body), 'the 400 refusal must carry no data');
  assert.match(
    body.message,
    /due day/i,
    `the refusal must name the due day problem (got "${body.message}")`
  );
});

Then('no reminder is created for that property', async function () {
  const rows = listedReminders(
    await this.fetchPaymentRemindersListQuiet(),
    'the owner’s payment reminders'
  );
  assert.deepStrictEqual(
    rows.filter((row) => row.propertyId === this.reminderProperty.id),
    [],
    `a rejected reminder must not be persisted for ${this.reminderProperty.id}`
  );
});

// ===========================================================================
// Rule: Occurrences are generated from the recurrence
// ===========================================================================

Given('a monthly reminder with due day 31 starting on 2026-01-31', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2026-01-31',
    dueDay: 31,
  });
});

When('its occurrences are generated', async function () {
  assert.ok(this.subjectReminder && this.subjectReminder.id, 'the Given must have arranged the reminder');
  assert.ok(this.reminderToday, 'the Given must have fixed the reminder’s today');
  // The detail read is what materializes an occurrence per due date, read with
  // the same fixed day the arrangement created the reminder with.
  this.reminderDetail = reminderDetail(
    await this.getPaymentReminderById(this.subjectReminder.id, {}, { today: this.reminderToday }),
    'the reminder read by id'
  );
  this.occurrenceDates = dueDatesOf(this.reminderDetail);
  assert.ok(
    this.occurrenceDates.length > 0,
    'a reminder must materialize at least its first occurrence'
  );
});

Then("February's occurrence falls on 2026-02-28", async function () {
  // The anchor: 31 January itself is a real day.
  assert.ok(
    this.occurrenceDates.includes('2026-01-31'),
    `the first occurrence must be the start day 2026-01-31 (got ${this.occurrenceDates.slice(0, 3).join(', ')})`
  );

  // February has no 31st: the due day clamps to the month's last day, and the
  // month holds that one clamped occurrence and nothing else.
  const february = this.occurrenceDates.filter((date) => date.startsWith('2026-02-'));
  assert.deepStrictEqual(
    february,
    ['2026-02-28'],
    `February's occurrence must be the clamped 2026-02-28 (got ${JSON.stringify(february)})`
  );
});

Then("March's occurrence falls on 2026-03-31", async function () {
  const march = this.occurrenceDates.filter((date) => date.startsWith('2026-03-'));
  assert.deepStrictEqual(
    march,
    ['2026-03-31'],
    `March's occurrence must be the real 2026-03-31, not a clamped day (got ${JSON.stringify(march)})`
  );
});

Given('a quarterly reminder starting on 2026-02-15 with due day 15', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'quarterly',
    startDate: '2026-02-15',
    dueDay: 15,
  });
});

Then('the first four due dates are 2026-02-15, 2026-05-15, 2026-08-15, and 2026-11-15', async function () {
  const firstFour = this.occurrenceDates.slice(0, 4);
  assert.deepStrictEqual(
    firstFour,
    ['2026-02-15', '2026-05-15', '2026-08-15', '2026-11-15'],
    `a quarterly reminder steps three months from the start month (got ${JSON.stringify(firstFour)})`
  );

  // The whole generated set keeps that step: the same due day, in the start
  // month's quarter, never a month in between.
  for (const date of this.occurrenceDates) {
    const month = Number(date.slice(5, 7));
    assert.ok(
      [2, 5, 8, 11].includes(month),
      `a quarterly reminder must only fall in its own quarter (got ${date})`
    );
    assert.strictEqual(date.slice(8, 10), '15', `a quarterly reminder keeps its due day (got ${date})`);
  }
});

Given('an annual reminder starting on 2026-03-10 with due day 10', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'annual',
    startDate: '2026-03-10',
    dueDay: 10,
  });
});

Then('its due dates fall on 10 March of each generated year', async function () {
  assert.ok(
    this.occurrenceDates.length >= 2,
    'an annual reminder within its horizon must generate more than one year'
  );

  const years = [];
  for (const date of this.occurrenceDates) {
    assert.strictEqual(
      date.slice(5),
      '03-10',
      `an annual reminder repeats on 10 March of its start month (got ${date})`
    );
    years.push(Number(date.slice(0, 4)));
  }
  assert.strictEqual(years[0], 2026, 'the first due date must be in the start year');
  for (let index = 1; index < years.length; index += 1) {
    assert.strictEqual(
      years[index],
      years[index - 1] + 1,
      `an annual reminder steps twelve months: ${years[index - 1]} was followed by ${years[index]}`
    );
  }
});

Given('a one-off reminder starting on 2026-06-30 with due day 30', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'one_off',
    startDate: '2026-06-30',
    dueDay: 30,
  });
});

Then('it has exactly one occurrence, dated 2026-06-30', async function () {
  assert.strictEqual(
    this.reminderDetail.occurrences.length,
    1,
    `a one-off reminder has one occurrence, got ${this.reminderDetail.occurrences.length}: ` +
      this.occurrenceDates.join(', ')
  );
  assert.strictEqual(this.occurrenceDates[0], '2026-06-30', 'the single occurrence is the start date');

  const only = this.reminderDetail.occurrences[0];
  assert.strictEqual(only.status, 'pending', 'a newly generated occurrence starts pending');
  assert.strictEqual(
    only.expectedAmount,
    this.subjectReminder.defaultAmount,
    'every occurrence starts with the reminder’s default expected amount'
  );
});

Given('an open-ended monthly reminder starting on 2026-01-15', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
  });
});

Then("its last due date is on or before the reminder's stated horizon end", async function () {
  const horizonEnd = this.reminderDetail.horizonEnd;
  assert.strictEqual(
    horizonEnd,
    '2036-01-01',
    'an open-ended reminder states the horizon of ten years from the supplied today (2026-01-01)'
  );

  const last = this.occurrenceDates[this.occurrenceDates.length - 1];
  assert.ok(
    last <= horizonEnd,
    `the last due date ${last} must be on or before the horizon end ${horizonEnd}`
  );
  // And generation reached the horizon: one more monthly step would pass it, so
  // the last due date is the last one inside the horizon, not an early stop.
  assert.ok(
    last > shiftMonths(horizonEnd, -2),
    `generation must run through the horizon, not stop early (last ${last}, horizon ${horizonEnd})`
  );
});

Then('no occurrence falls after that horizon end', async function () {
  const horizonEnd = this.reminderDetail.horizonEnd;
  const after = this.occurrenceDates.filter((date) => date > horizonEnd);
  assert.deepStrictEqual(
    after,
    [],
    `no occurrence may fall after the horizon end ${horizonEnd}`
  );
});
