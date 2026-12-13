'use strict';

// Step definitions for the properties delta's deletion cascade over the payment
// records: a property's reminders and their occurrences are removed with it.
//
// The arrangement is the payment-fixtures one — the owned property, the owned
// label, and a generating reminder created through the authenticated API — and
// the detail read repeats the fixed REMINDER_TODAY, so the occurrence captured
// here is a row the database materialized, not one the test imagined. The When
// (the shared "the operator deletes the property" step) deletes through the
// API, and the assertions below read the API's own answers: the reminder is
// gone, and its captured occurrence is no longer writable because the row under
// it is gone.
//
// Cleanup is the After hook's: the property cascade takes the reminder and its
// occurrences, and the label was recorded by arrangePaymentLabel, so
// `removeScenarioPaymentRecords` deletes it (a vanished reminder answers 404,
// which the hook tolerates).

const assert = require('node:assert/strict');
const { Given, Then } = require('@cucumber/cucumber');

const { assertEnvelope } = require('../support/api-shapes');
const {
  REMINDER_TODAY,
  arrangeOwnedProperty,
  arrangePaymentLabel,
  arrangeReminder,
  readReminderDetail,
} = require('../support/payment-fixtures');

Given('a property has a payment reminder with occurrences', async function () {
  this.paymentReminderProperty = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Payment Cascade',
  });
  // Recorded for the After hook's payment-record cleanup; the property cascade
  // does not touch a label, which the owner holds independently.
  this.reminderLabel = await arrangePaymentLabel(this);
  this.reminderToday = REMINDER_TODAY;
  this.paymentReminder = await arrangeReminder(this, {
    property: this.paymentReminderProperty,
    label: this.reminderLabel,
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
  });
  this.reminderDetail = await readReminderDetail(
    this,
    this.paymentReminder.id,
    this.reminderToday
  );
  assert.ok(
    this.reminderDetail.occurrences.length > 0,
    'the arrangement must materialize at least one occurrence to be removed with the property'
  );
  this.reminderOccurrence = this.reminderDetail.occurrences[0];
});

Then('its reminder is gone', async function () {
  assert.ok(
    this.paymentReminder && this.paymentReminder.id,
    'the Given must have arranged the reminder the deleted property carried'
  );
  const body = assertEnvelope(
    await this.getPaymentReminderById(this.paymentReminder.id, {}, { today: this.reminderToday }),
    { status: 404, success: false }
  );
  assert.ok(
    !('data' in body),
    'the 404 must carry no data, so the deleted reminder is not echoed'
  );
});

Then("the reminder's occurrences are gone with it", async function () {
  // The occurrence route is PATCH-only, so a write is the evidence that the row
  // itself is gone: the app answers 404 instead of updating an orphan. The
  // envelope is asserted too, so a crash page or a writable orphan fails here.
  assert.ok(
    this.reminderOccurrence && this.reminderOccurrence.id,
    'the Given must have captured an occurrence of the reminder'
  );
  const response = await this.patchPaymentOccurrence(this.reminderOccurrence.id, {
    expectedAmount: 1,
    today: this.reminderToday,
  });
  assertEnvelope(response, { status: 404, success: false });
  assert.ok(
    !('data' in response.body),
    `the deleted occurrence ${this.reminderOccurrence.dueDate} must not be echoed or updated ` +
      `(got: ${response.text && response.text.slice(0, 200)})`
  );
});
