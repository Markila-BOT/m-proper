'use strict';

// Step definitions for the payment-reminders delta's web-app scenarios: the
// Settings surface the signed-out guard must refuse, the label delete the API
// refuses while a reminder holds it, and the property-delete confirmation that
// must name the reminders and payment history the cascade takes.
//
// Three scenarios, one rule each (openspec/changes/payment-reminders/specs/
// web-app/spec.md):
//
//   1. "A signed-out visitor cannot open Settings" — the existing signed-out
//      navigation helper drives the guard; the Then reads the return target
//      and proves the label manager never rendered.
//   2. "Deleting a label in use is refused with the holders named" — the
//      arrangement is a real property, label, and reminder through the API (the
//      After hook removes them, reminders before labels), then the delete is
//      attempted on the real Settings list.
//   3. "The confirmation names the loss" — the arrangement is a property with
//      a reminder whose occurrences are materialized, then the existing
//      property-delete confirm (the "Delete this property?" group) is read for
//      the copy it prints.
//
// These are red by design until the Settings route, the Payment labels
// manager, and the confirmation copy exist: every failure here names a missing
// route, control, or sentence, never an undefined step. The Gherkin sentences
// are exact; "the label remains in the list" is already bound by the API
// scenario in step-definitions/payment-reminders.js, so it is reused, not
// redefined (its API-side proof runs after the UI-side one below).

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const { state, waitFor } = require('../support/harness');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const settingsPage = require('../pages/settings');
const propertiesView = require('../pages/properties-view');
const signInPage = require('../pages/sign-in');
const authState = require('../support/auth-state');
const {
  REMINDER_TODAY,
  listedLabels,
  listedReminders,
  reminderDetail,
  arrangeOwnedProperty,
  arrangePaymentLabel,
  arrangeReminder,
} = require('../support/payment-fixtures');

// ===========================================================================
// Rule: The reminders surfaces live inside the signed-in shell
// ===========================================================================

Given('a visitor with no session', async function () {
  // A fresh unsigned context: the shell's guard is what must answer, not a
  // browser that happens to hold the shared owner's session.
  const { context, page } = await authState.newUnsignedContext({ browser: state.browser });
  this.extraContext = context;
  this.visitorPage = page;
  assert.strictEqual(
    authState.hasSessionCookie(await context.storageState()),
    false,
    'the visitor must start with no Supabase session cookie'
  );
});

When(/^the visitor opens \/settings$/, async function () {
  assert.ok(this.visitorPage, 'the Given must have created the signed-out visitor’s page');
  // The whole current location is the return target the guard must carry back.
  this.intendedScreen = '/settings';
  await shell.openProtectedPageExpectingSignIn(this.visitorPage, this.intendedScreen);
});

Then(/^the app sends them to sign-in with \/settings as the return target$/, async function () {
  assert.ok(signInPage.isSignInUrl(this.visitorPage), 'the guard must land the visitor on sign-in');
  assert.strictEqual(
    new URL(this.visitorPage.url()).searchParams.get('redirect'),
    this.intendedScreen,
    'the sign-in page must carry the Settings screen as the return target'
  );
  assert.strictEqual(
    authState.hasSessionCookie(await this.extraContext.storageState()),
    false,
    'the guard must not sign the visitor in'
  );
});

Then('the label manager does not render', async function () {
  const presence = await settingsPage.labelManagerPresence(this.visitorPage);
  assert.deepStrictEqual(
    presence,
    { headings: 0, sections: 0, lists: 0, createForms: 0 },
    'the Payment labels manager must not render for a visitor without a session ' +
      `(saw ${JSON.stringify(presence)})`
  );
});

// ===========================================================================
// Rule: The Settings surface manages payment labels
// ===========================================================================

Given('a reminder still uses the label "Realty Tax"', async function () {
  // The arrangement the delete must be refused by: one owned property, the
  // named label, and a reminder pinning it. Every row is a real API write as
  // the signed-in owner and is recorded on the World for the After hook, which
  // removes reminders before labels because a label in use refuses deletion.
  this.labelProperty = await arrangeOwnedProperty(this);
  this.subjectLabel = await arrangePaymentLabel(this, { name: 'Realty Tax' });
  this.labelReminder = await arrangeReminder(this, {
    property: this.labelProperty,
    label: this.subjectLabel,
    frequency: 'monthly',
    startDate: '2026-02-15',
    dueDay: 15,
  });

  // The API's own usage count is the arrangement's proof: a label nothing
  // holds would delete cleanly and the scenario would prove nothing.
  const listed = listedLabels(await this.fetchPaymentLabelsListQuiet(), 'the label list').find(
    (row) => row.id === this.subjectLabel.id
  );
  assert.ok(listed, `arranged label ${this.subjectLabel.id} must be listed`);
  assert.ok(
    listed.usageCount >= 1,
    `the label must be held by the arranged reminder (usageCount ${listed.usageCount})`
  );
});

When('the operator deletes it on Settings', async function () {
  const page = requirePage(this);
  assert.ok(this.subjectLabel && this.subjectLabel.name, 'the Given must have arranged the label');
  await settingsPage.open(page);
  // The label really reached the Settings list before it is deleted: the
  // refusal is about usage, not about a row that never rendered.
  await settingsPage.expectLabelRow(page, this.subjectLabel.name);
  await settingsPage.deleteLabel(page, this.subjectLabel.name);
  this.settingsError = await settingsPage.errorMessage(page);
});

Then('the error names the reminder holding it', async function () {
  assert.ok(
    this.settingsError,
    'the refused delete must print the API’s 409 message in an alert'
  );
  // The API's 409 names the holding reminder by its property and start date.
  assert.ok(
    this.settingsError.includes(this.labelProperty.name),
    `the error must name the holding reminder’s property "${this.labelProperty.name}" ` +
      `(got "${this.settingsError}")`
  );
  assert.ok(
    this.settingsError.includes(this.labelReminder.startDate),
    `the error must name the holding reminder by its start date ${this.labelReminder.startDate} ` +
      `(got "${this.settingsError}")`
  );

  // And the refusal changed nothing on screen: the label is still listed.
  // (The reused "the label remains in the list" step proves the server side.)
  const page = requirePage(this);
  await settingsPage.expectLabelRow(page, this.subjectLabel.name);
});

// ===========================================================================
// Rule: The property delete confirmation names the payment history loss
// ===========================================================================

Given('a property has payment reminders', async function () {
  // The property the existing "the operator asks to delete the property" step
  // reads is `this.ledgerProperty`; here it is the property that holds the
  // reminder, with no ledger entry of its own, so the copy under test is the
  // reminders' loss and not the ledger's count.
  this.ledgerProperty = await arrangeOwnedProperty(this);
  this.reminderLabel = await arrangePaymentLabel(this);
  this.propertyReminder = await arrangeReminder(this, {
    property: this.ledgerProperty,
    label: this.reminderLabel,
    frequency: 'monthly',
    startDate: '2026-01-15',
    dueDay: 15,
  });

  // History, not merely a rule: the detail read materializes the occurrences
  // the payment history prints. It is unrecorded, so the scenario's own subject
  // responses stay empty.
  const detail = reminderDetail(
    await this.fetchPaymentReminderQuiet(this.propertyReminder.id, {}, { today: REMINDER_TODAY }),
    'the arranged reminder'
  );
  assert.ok(
    detail.occurrences.length > 0,
    'the arranged reminder must carry the payment history the confirmation names'
  );

  // The API's own list is the arrangement's proof: the property really holds
  // the reminder the copy is about.
  const reminders = listedReminders(
    await this.fetchPaymentRemindersListQuiet(),
    'the reminder list'
  );
  assert.ok(
    reminders.some((row) => row.propertyId === this.ledgerProperty.id),
    `the property ${this.ledgerProperty.id} must hold the arranged reminder`
  );

  // The register the confirm lives on, with the row rendered before the ask.
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.ledgerProperty.name);
});

Then('the confirmation names the reminders and payment history that will be deleted', async function () {
  assert.ok(
    this.propertyConfirm,
    'the "operator asks to delete the property" step must have opened the confirmation'
  );

  // The copy may arrive after the register's reminders load, so wait for the
  // sentence rather than reading a loading line as the answer. A timed-out
  // wait reports what the confirmation actually says, so the red names the
  // missing sentence instead of only a timeout.
  let copy = await propertiesView.confirmationCopy(this.propertyConfirm);
  try {
    await waitFor(
      async () => {
        copy = await propertiesView.confirmationCopy(this.propertyConfirm);
        return /payment reminder/i.test(copy);
      },
      {
        timeoutMs: 20_000,
        intervalMs: 100,
        label: 'the confirmation to name the property’s payment reminders',
      }
    );
  } catch (error) {
    throw new Error(`${error.message} The confirmation currently says: "${copy}"`);
  }

  assert.match(
    copy,
    /payment reminder/i,
    `the confirmation must name the payment reminders the cascade deletes (saw "${copy}")`
  );
  assert.match(
    copy,
    /history/i,
    `the confirmation must name the payment history the cascade deletes (saw "${copy}")`
  );
  console.log('[payment-reminders] the property confirmation named the reminders and their payment history');
});
