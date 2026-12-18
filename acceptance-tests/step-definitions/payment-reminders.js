'use strict';

// Step definitions for the payment-reminders capability (the
// payment-reminders delta), covering the API scenarios this change's tasks
// 2.2, 3.1, and 4.1 own:
//
//   - owner scoping: another landlord's rows are invisible and read as 404, a
//     reminder cannot name a property the caller does not own, and an
//     unauthenticated request is refused before anything is read or written;
//   - the managed label picklist: create and list, delete-in-use refused with
//     the holding reminder named, delete-unused;
//   - the reminder definition: a quarterly create with its default amount, and
//     the invalid due day refusal;
//   - generation: the month-end clamp, the quarterly step, the annual month,
//     the one-off's single date, and the open-ended horizon;
//   - the occurrence lifecycle: a per-period expected amount, paid (expected vs
//     actual), skipped, the ledger link, regeneration preserving paid and
//     skipped history, reminder deletion taking its history, and the
//     validation envelope.
//
// The occurrence lifecycle scenarios act on PATCH /api/payment-occurrences/{id},
// which this change has not implemented yet (task 4.2), so they are red by
// design at this step. Their arrangements are real API writes, so the only
// reason they fail is the missing route.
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
  if (this.unitAuthRequest) {
    // The property-accounts unit scenario shares this boundary sentence: one
    // unauthenticated unit create is the request the 401 answers.
    this.unitAuthResponse = await this.postPropertyUnit(this.unitAuthRequest, {
      session: false,
    });
    return;
  }
  if (this.lesseeAuthRequest) {
    // The property-lessees unauthenticated scenario shares this boundary
    // sentence: the read and the write must both be refused at identity.
    this.lesseeUnauthListResponse = await this.getPropertyLesseesList({ session: false });
    this.lesseeAuthResponse = await this.postPropertyLessee(this.lesseeAuthRequest, {
      session: false,
    });
    return;
  }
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
  if (this.unitAuthRequest) {
    const body = assertEnvelope(this.unitAuthResponse || this.lastResponse(), {
      status: 401,
      success: false,
    });
    assert.ok(!('data' in body), 'the 401 must carry no data, so nothing was read');
    return;
  }
  if (this.lesseeAuthRequest) {
    for (const [label, response] of [
      ['the unauthenticated lessee list', this.lesseeUnauthListResponse],
      ['the unauthenticated lessee create', this.lesseeAuthResponse],
    ]) {
      const body = assertEnvelope(response, { status: 401, success: false });
      assert.ok(
        !('data' in body),
        `${label} must carry no data, so nothing was read or written`
      );
    }
    return;
  }
  assert.strictEqual(this.responses.length, 2, 'both the read and the write must have been attempted');
  for (const response of this.responses) {
    const body = assertEnvelope(response, { status: 401, success: false });
    assert.ok(!('data' in body), 'the 401 must carry no data, so nothing was read');
  }
});

Then('nothing is read or written', async function () {
  if (this.unitAuthRequest) {
    const response = await this.fetchPropertiesListQuiet();
    const body = assertEnvelope(response, { status: 200, success: true });
    assert.ok(Array.isArray(body.data), 'the property list must still be readable by the authenticated owner');
    const property = body.data.find((row) => row.id === this.unitAuthProperty.id);
    assert.ok(property, 'the arranged property must still be listed');
    assert.deepStrictEqual(
      property.units,
      [],
      'the unauthenticated unit request must not write a unit'
    );
    return;
  }
  if (this.lesseeAuthRequest) {
    const response = await this.fetchPropertyLesseesListQuiet();
    const body = assertEnvelope(response, { status: 200, success: true });
    assert.ok(
      Array.isArray(body.data),
      'the lessee list must still be readable by the authenticated owner'
    );
    const beforeIds = (this.lesseesBeforeRefusal || []).map((row) => row.id).sort();
    const afterIds = body.data.map((row) => row.id).sort();
    assert.deepStrictEqual(
      afterIds,
      beforeIds,
      'the unauthenticated lessee requests must not change the lessee list'
    );
    assert.ok(
      !body.data.some((row) => row.propertyId === this.lesseeAuthProperty.id),
      'the unauthenticated lessee create must not write a lessee for the arranged property'
    );
    return;
  }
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

// ===========================================================================
// Rule: Each occurrence carries its own expected amount
// ===========================================================================

Given('a monthly reminder has occurrences in 2026 and 2027 at 4500', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  this.reminderDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );

  // The scenario spans two calendar years, so both must be materialized and
  // both must start at the reminder's default amount.
  for (const year of [2026, 2027]) {
    const rows = occurrencesInYear(this.reminderDetail, year);
    assert.ok(
      rows.length > 0,
      `the arrangement must materialize occurrences in ${year} ` +
        `(got ${this.reminderDetail.occurrences.length} rows through ${this.reminderDetail.horizonEnd})`
    );
    for (const row of rows) {
      assert.strictEqual(
        row.expectedAmount,
        4500,
        `${row.dueDate} must start at the reminder's 4500 default amount (got ${row.expectedAmount})`
      );
    }
  }
});

When("the operator changes the 2027 occurrence's expected amount to 5200", async function () {
  // One period costs more: the edit names a single occurrence, never the year.
  this.patchedOccurrence = occurrencesInYear(this.reminderDetail, 2027)[0];
  this.occurrenceUpdateResponse = await updateOccurrence(
    this,
    this.patchedOccurrence.id,
    { expectedAmount: 5200 },
    `changing the ${this.patchedOccurrence.dueDate} occurrence's expected amount`
  );
  this.updatedDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );
});

Then('the 2027 occurrence reads 5200', async function () {
  const patched = occurrenceById(this.updatedDetail, this.patchedOccurrence.id);
  assert.strictEqual(
    patched.expectedAmount,
    5200,
    `the edited occurrence ${patched.dueDate} must read 5200 (got ${patched.expectedAmount})`
  );
  assert.strictEqual(
    patched.dueDate,
    this.patchedOccurrence.dueDate,
    'an amount edit must not move the due date'
  );

  // The rest of 2027 keeps the reminder's amount: one occurrence's edit is its
  // own, not the year's.
  const siblings = occurrencesInYear(this.updatedDetail, 2027).filter(
    (row) => row.id !== patched.id
  );
  assert.ok(siblings.length > 0, 'the 2027 schedule must hold more than the edited occurrence');
  for (const row of siblings) {
    assert.strictEqual(
      row.expectedAmount,
      4500,
      `${row.dueDate} must keep the default 4500 while ${patched.dueDate} reads 5200 ` +
        `(got ${row.expectedAmount})`
    );
  }
});

Then('the 2026 occurrence still reads 4500', async function () {
  const rows = occurrencesInYear(this.updatedDetail, 2026);
  assert.ok(rows.length > 0, 'the 2026 schedule must still be there');
  for (const row of rows) {
    assert.strictEqual(
      row.expectedAmount,
      4500,
      `the earlier year's ${row.dueDate} must still read 4500 (got ${row.expectedAmount})`
    );
  }
  assert.strictEqual(
    this.updatedDetail.defaultAmount,
    4500,
    'editing one occurrence must not move the reminder’s default amount'
  );
});

// ===========================================================================
// Rule: Occurrences are paid, skipped, or pending
// ===========================================================================

Given('a pending occurrence has an expected amount of 4500', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  this.reminderDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );

  const pending = pendingOccurrences(this.reminderDetail);
  assert.ok(pending.length > 0, 'the arrangement must leave a pending occurrence to pay');
  this.subjectOccurrence = pending[0];
  assert.strictEqual(
    this.subjectOccurrence.expectedAmount,
    4500,
    `the pending occurrence ${this.subjectOccurrence.dueDate} must expect 4500 ` +
      `(got ${this.subjectOccurrence.expectedAmount})`
  );
});

When('the operator marks it paid with an actual amount of 4725 on 2026-03-16', async function () {
  assert.ok(
    this.subjectOccurrence && this.subjectOccurrence.id,
    'the Given must have arranged the pending occurrence the scenario pays'
  );
  this.occurrenceUpdateResponse = await updateOccurrence(
    this,
    this.subjectOccurrence.id,
    { status: 'paid', paidAmount: 4725, paidDate: '2026-03-16' },
    `marking ${this.subjectOccurrence.dueDate} paid`
  );
  this.updatedDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );
});

Then('the occurrence reads paid with expected 4500, paid 4725, and paid date 2026-03-16', async function () {
  const occurrence = occurrenceById(this.updatedDetail, this.subjectOccurrence.id);
  assert.strictEqual(occurrence.dueDate, this.subjectOccurrence.dueDate, 'the paid row keeps its due date');
  assert.strictEqual(occurrence.status, 'paid', `the occurrence must read paid (got ${occurrence.status})`);
  assert.strictEqual(
    occurrence.expectedAmount,
    4500,
    `the expected amount must survive the payment (got ${occurrence.expectedAmount})`
  );
  assert.strictEqual(
    occurrence.paidAmount,
    4725,
    `the occurrence must carry the actual amount 4725 (got ${occurrence.paidAmount})`
  );
  assert.strictEqual(
    occurrence.paidDate,
    '2026-03-16',
    `the occurrence must carry the paid date 2026-03-16 (got ${occurrence.paidDate})`
  );

  // The first write already answered with the same row: paid is what the API
  // says, not only what a later read computes.
  const answered = this.occurrenceUpdateResponse.body.data;
  assert.strictEqual(answered.status, 'paid', 'the PATCH response must carry the paid status');
  assert.strictEqual(answered.paidAmount, 4725, 'the PATCH response must carry the actual amount');
  assert.strictEqual(answered.paidDate, '2026-03-16', 'the PATCH response must carry the paid date');
  assert.strictEqual(answered.expectedAmount, 4500, 'the PATCH response must keep the expected amount');
});

Given('a pending occurrence is due', async function () {
  // A schedule that already began: the earliest due rows are real, due, and
  // still pending, and later ones remain pending behind them.
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2025-11-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  this.reminderDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );

  this.subjectOccurrence = firstDuePendingOccurrence(this.reminderDetail, this.reminderToday);
  const stillPending = pendingOccurrences(this.reminderDetail);
  assert.ok(
    stillPending.length > 1,
    'the arrangement must leave a later pending occurrence, so leaving the pending list is visible'
  );
});

When('the operator marks it skipped', async function () {
  assert.ok(
    this.subjectOccurrence && this.subjectOccurrence.id,
    'the Given must have arranged the due pending occurrence the scenario skips'
  );
  this.occurrenceUpdateResponse = await updateOccurrence(
    this,
    this.subjectOccurrence.id,
    { status: 'skipped' },
    `marking ${this.subjectOccurrence.dueDate} skipped`
  );
  this.updatedDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );
});

Then('the occurrence reads skipped', async function () {
  const occurrence = occurrenceById(this.updatedDetail, this.subjectOccurrence.id);
  assert.strictEqual(
    occurrence.status,
    'skipped',
    `the occurrence must read skipped (got ${occurrence.status})`
  );
  assert.strictEqual(
    occurrence.dueDate,
    this.subjectOccurrence.dueDate,
    'a skip must not move the due date'
  );

  // It left the pending list: the reminder's next pending due is now a later
  // row, and no pending occurrence keeps that date.
  const pending = pendingOccurrences(this.updatedDetail);
  assert.ok(
    !pending.some((row) => row.dueDate === this.subjectOccurrence.dueDate),
    `the skipped ${this.subjectOccurrence.dueDate} must not remain pending`
  );
  assert.ok(
    this.updatedDetail.nextDueDate !== null &&
      this.updatedDetail.nextDueDate > this.subjectOccurrence.dueDate,
    `the next pending due must move past the skipped ${this.subjectOccurrence.dueDate} ` +
      `(got ${this.updatedDetail.nextDueDate})`
  );
});

Given('a pending occurrence is marked paid', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2025-11-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  this.reminderDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );

  this.subjectOccurrence = firstDuePendingOccurrence(this.reminderDetail, this.reminderToday);
  // No amount is named: a paid occurrence takes the expected amount by default.
  this.paidOccurrenceResponse = await updateOccurrence(
    this,
    this.subjectOccurrence.id,
    { status: 'paid', paidDate: this.subjectOccurrence.dueDate },
    `marking ${this.subjectOccurrence.dueDate} paid`
  );
  assert.strictEqual(
    this.paidOccurrenceResponse.body.data.status,
    'paid',
    'the Given must leave the occurrence paid before the link is recorded'
  );
  this.paidOccurrence = this.paidOccurrenceResponse.body.data;
});

When('the operator records the linked ledger expense and stores its transaction id', async function () {
  assert.ok(
    this.paidOccurrence && this.paidOccurrence.id,
    'the Given must have marked the occurrence paid first'
  );

  // The handshake's second step: the ledger entry is created through the API,
  // then its transaction id is stored on the occurrence (design decision 5).
  this.ledgerExpenseResponse = await this.postProbeTransaction({
    propertyId: this.reminderProperty.id,
    type: 'expense',
    category: 'Property Taxes',
    amount: this.paidOccurrence.paidAmount ?? this.paidOccurrence.expectedAmount,
    date: this.paidOccurrence.paidDate ?? this.paidOccurrence.dueDate,
  });
  assert.strictEqual(
    this.ledgerExpenseResponse.status,
    201,
    `arrangement failed: the linked ledger expense was not created ` +
      `(HTTP ${this.ledgerExpenseResponse.status}: ${this.ledgerExpenseResponse.text && this.ledgerExpenseResponse.text.slice(0, 200)})`
  );
  this.ledgerTransactionId = this.ledgerExpenseResponse.body.data.id;

  this.occurrenceUpdateResponse = await updateOccurrence(
    this,
    this.paidOccurrence.id,
    { linkedTransactionId: this.ledgerTransactionId },
    `storing the ledger link on ${this.paidOccurrence.dueDate}`
  );
});

Then('the occurrence returns that same ledger link', async function () {
  const detail = await readReminderDetail(this, this.subjectReminder.id, this.reminderToday);
  const occurrence = occurrenceById(detail, this.paidOccurrence.id);
  assert.strictEqual(
    occurrence.status,
    'paid',
    'storing the link must not disturb the paid status'
  );
  assert.strictEqual(
    occurrence.linkedTransactionId,
    this.ledgerTransactionId,
    `the occurrence must return the ledger link ${this.ledgerTransactionId} ` +
      `(got ${JSON.stringify(occurrence.linkedTransactionId)})`
  );
  assert.strictEqual(
    this.occurrenceUpdateResponse.body.data.linkedTransactionId,
    this.ledgerTransactionId,
    'the PATCH response must carry the same ledger link'
  );
});

// ===========================================================================
// Rule: Editing a reminder preserves paid history
// ===========================================================================

Given(
  'a reminder has one paid past occurrence, one skipped past occurrence, and unpaid future occurrences',
  async function () {
    // The schedule straddles the fixed day: some rows are already past, the
    // rest are unpaid and still ahead, which is what a rule change may replace.
    await arrangeGeneratingReminder(this, {
      frequency: 'monthly',
      startDate: '2025-01-15',
      dueDay: 15,
      defaultAmount: 4500,
    });
    this.reminderDetail = await readReminderDetail(
      this,
      this.subjectReminder.id,
      this.reminderToday
    );

    const past = this.reminderDetail.occurrences.filter(
      (row) => row.dueDate < this.reminderToday
    );
    const future = this.reminderDetail.occurrences.filter(
      (row) => row.dueDate >= this.reminderToday
    );
    assert.ok(
      past.length >= 5,
      `the arrangement must leave past occurrences to record (got ${past.length})`
    );
    assert.ok(
      future.length > 0,
      'the arrangement must leave unpaid future occurrences to regenerate'
    );
    for (const row of future) {
      assert.strictEqual(
        row.status,
        'pending',
        `every future occurrence must start unpaid (${row.dueDate} reads ${row.status})`
      );
    }

    // One past row is money that moved, one is money that was skipped. Both are
    // history the rule change must not touch.
    this.paidPast = past[2];
    this.skippedPast = past[4];
    await updateOccurrence(
      this,
      this.paidPast.id,
      {
        status: 'paid',
        paidAmount: this.paidPast.expectedAmount,
        paidDate: this.paidPast.dueDate,
      },
      `marking the past ${this.paidPast.dueDate} occurrence paid`
    );
    await updateOccurrence(
      this,
      this.skippedPast.id,
      { status: 'skipped' },
      `marking the past ${this.skippedPast.dueDate} occurrence skipped`
    );

    // The history as recorded, part-way through the scenario: the Then compares
    // this exact shape against the rows the rule change leaves behind.
    const recorded = await readReminderDetail(
      this,
      this.subjectReminder.id,
      this.reminderToday
    );
    this.reminderDetail = recorded;
    this.historyBefore = {
      paid: historyFieldsOf(occurrenceById(recorded, this.paidPast.id)),
      skipped: historyFieldsOf(occurrenceById(recorded, this.skippedPast.id)),
    };
    assert.strictEqual(this.historyBefore.paid.status, 'paid', 'the paid row must be recorded as paid');
    assert.strictEqual(
      this.historyBefore.skipped.status,
      'skipped',
      'the skipped row must be recorded as skipped'
    );
    this.futureUnpaidBefore = future.map((row) => row.dueDate);
  }
);

When('the operator changes its recurrence', async function () {
  assert.ok(
    this.subjectReminder && this.subjectReminder.id,
    'the Given must have arranged the reminder the scenario changes'
  );
  // Monthly becomes quarterly: every unpaid future date must be rearranged,
  // while the paid and skipped past rows stay exactly as they were.
  this.reminderUpdateResponse = await updateReminderRule(
    this,
    this.subjectReminder.id,
    { frequency: 'quarterly' },
    'changing the reminder’s recurrence'
  );
  this.updatedDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );
  assert.strictEqual(
    this.updatedDetail.frequency,
    'quarterly',
    `the reminder must now carry the quarterly rule (got ${this.updatedDetail.frequency})`
  );
});

Then('the paid and skipped occurrences remain unchanged', async function () {
  for (const kind of ['paid', 'skipped']) {
    const before = this.historyBefore[kind];
    const after = historyFieldsOf(occurrenceById(this.updatedDetail, before.id));
    assert.deepStrictEqual(
      after,
      before,
      `the ${before.status} occurrence ${before.dueDate} must survive the rule change unchanged ` +
        `(before ${JSON.stringify(before)}, after ${JSON.stringify(after)})`
    );
  }
});

Then('the unpaid future occurrences are regenerated for the new rule', async function () {
  const regenerated = this.updatedDetail.occurrences.filter(
    (row) => row.dueDate >= this.reminderToday && row.status === 'pending'
  );
  assert.ok(
    regenerated.length > 0,
    'a rule change must leave unpaid future occurrences behind, not a gap'
  );

  // Quarterly from a January start: Jan, Apr, Jul, Oct, on the due day.
  for (const row of regenerated) {
    const month = Number(row.dueDate.slice(5, 7));
    assert.ok(
      [1, 4, 7, 10].includes(month),
      `a quarterly rule from January must fall in Jan/Apr/Jul/Oct (got ${row.dueDate})`
    );
    assert.strictEqual(
      row.dueDate.slice(8, 10),
      '15',
      `the regenerated rows keep the due day (got ${row.dueDate})`
    );
  }
  assert.strictEqual(
    regenerated[0].dueDate,
    '2026-01-15',
    `the first unpaid future date must be the new rule's 2026-01-15 ` +
      `(got ${regenerated[0].dueDate})`
  );

  // The old monthly rows are gone, not merely outnumbered: a February date the
  // quarterly rule never produces may not survive.
  assert.ok(
    !this.updatedDetail.occurrences.some((row) => row.dueDate === '2026-02-15'),
    'the monthly 2026-02-15 must not survive a change to quarterly'
  );
  assert.ok(
    this.futureUnpaidBefore.includes('2026-02-15'),
    'the arrangement must have begun with the monthly 2026-02-15 row it replaces'
  );
});

Then('no two occurrences share a due date', async function () {
  const dates = this.updatedDetail.occurrences.map((row) => row.dueDate);
  assert.strictEqual(
    new Set(dates).size,
    dates.length,
    `regeneration must not duplicate a due date (got ${dates.join(', ')})`
  );
  // The history reader asserts the same thing in order, so the rule change is
  // held to the read contract as well as to this scenario's own count.
  assert.deepStrictEqual(
    dueDatesOf(this.updatedDetail),
    dates,
    'the regenerated schedule must read oldest first without a repeated date'
  );
});

// ===========================================================================
// Rule: Deleting a reminder deletes its history
// ===========================================================================

Given('a reminder has occurrences', async function () {
  await arrangeGeneratingReminder(this, {
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
  });
  this.reminderDetail = await readReminderDetail(
    this,
    this.subjectReminder.id,
    this.reminderToday
  );
  assert.ok(
    this.reminderDetail.occurrences.length > 0,
    'the arrangement must materialize at least one occurrence to delete with the reminder'
  );
  this.deletedOccurrence = this.reminderDetail.occurrences[0];
});

When('the operator deletes the reminder', async function () {
  assert.ok(
    this.subjectReminder && this.subjectReminder.id,
    'the Given must have arranged the reminder the scenario deletes'
  );
  this.reminderDeleteResponse = await this.deletePaymentReminderById(this.subjectReminder.id);
});

Then('the reminder is gone', async function () {
  assertEnvelope(this.reminderDeleteResponse, { status: 200, success: true });

  const response = await this.getPaymentReminderById(
    this.subjectReminder.id,
    {},
    { today: this.reminderToday }
  );
  const body = assertEnvelope(response, { status: 404, success: false });
  assert.ok(!('data' in body), 'the 404 must carry no data, so the deleted reminder is not echoed');
});

Then('its occurrences are gone with it', async function () {
  // The occurrence route is PATCH-only and not implemented yet (task 4.2), so
  // the app's own not-found answer is all a PATCH receives today. The envelope
  // and the 404 are both required, so a crash page or a writable orphan fails
  // here; the reminder's own 404 above is the part that is unambiguous now.
  const response = await this.patchPaymentOccurrence(this.deletedOccurrence.id, {
    expectedAmount: 1,
    today: this.reminderToday,
  });
  assert.strictEqual(
    response.status,
    404,
    `the deleted reminder’s occurrence ${this.deletedOccurrence.dueDate} must not be writable ` +
      `(got HTTP ${response.status}: ${response.text && response.text.slice(0, 200)})`
  );
  assertEnvelope(response, { status: 404, success: false });
});

// ===========================================================================
// Rule: The reminders API follows the envelope contract
// ===========================================================================

When('the operator submits a reminder whose end date is before its start date', async function () {
  this.refusedReminderPayload = this.paymentReminderPayload({
    propertyId: this.reminderProperty.id,
    labelId: this.reminderLabel.id,
    startDate: '2026-06-15',
    endDate: '2026-01-15',
  });
  await this.postPaymentReminder(this.refusedReminderPayload);
});

Then('the response has success false', async function () {
  const body = this.lastResponse().body;
  assert.ok(body, `a validation refusal must still be an envelope, got: ${this.lastResponse().text?.slice(0, 200)}`);
  assert.strictEqual(
    body.success,
    false,
    `a validation refusal must read success false (got ${JSON.stringify(body.success)})`
  );
  assert.strictEqual(typeof body.message, 'string', 'the refusal must carry a message');
  assert.ok(!('data' in body), 'the refusal must carry no data');
});

Then('its message names the end date problem', async function () {
  const body = this.lastResponse().body;
  assert.match(
    body.message,
    /end date/i,
    `the refusal must name the end date problem (got "${body.message}")`
  );
  assert.match(
    body.message,
    /start date/i,
    `the refusal must say what the end date is compared against (got "${body.message}")`
  );
});

Then('the status is 400', async function () {
  assertEnvelope(this.lastResponse(), { status: 400, success: false });
});
