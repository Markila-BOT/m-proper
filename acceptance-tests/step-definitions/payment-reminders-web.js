'use strict';

// Step definitions for the payment-reminders delta's web-app scenarios.
//
// Two groups, both in the same delta's spec (openspec/changes/payment-reminders/
// specs/web-app/spec.md):
//
//   A. The Settings guard and label manager: a visitor without a session is
//      refused; a label still held by a reminder is refused with the holder
//      named; the property-delete confirmation names the reminders and their
//      history the cascade takes.
//   B. The Reminders surface and its shell entry: the tab and its route; the
//      mark-paid handshake that writes the linked ledger expense; the Overdue
//      reading; the honest missing-ledger reading; the last-payment seed; the
//      delete warning; the label a create on Settings adds to the reminder
//      form's picklist; the failed reminders fetch; the auth outage that is
//      not a sign-out.
//
// Every arrange is a real API write as the signed-in owner (support/
// payment-fixtures.js) and is removed by the After hook, reminders before
// labels. The scenarios are red by design until the Reminders route, its tab,
// and the surface's controls exist: every failure here names a missing route,
// control, or sentence, never an undefined step or a broken arrangement.
// "Given a pending occurrence is due" is shared with the API scenario in
// step-definitions/payment-reminders.js, so it is reused, not redefined.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const { state, waitFor, delay } = require('../support/harness');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const settingsPage = require('../pages/settings');
const propertiesView = require('../pages/properties-view');
const propertyDetails = require('../pages/property-details-dialog');
const contractsPage = require('../pages/contracts');
const remindersPage = require('../pages/reminders');
const signInPage = require('../pages/sign-in');
const authState = require('../support/auth-state');
const authTokens = require('../support/auth-tokens');
const { startAppWithUnreachableJwks } = require('../support/second-app');
const {
  REMINDER_TODAY,
  listedLabels,
  labelsNamed,
  reminderDetail,
  readReminderDetail,
  pendingOccurrences,
  firstDuePendingOccurrence,
  updateOccurrence,
  listedReminders,
  arrangeOwnedProperty,
  arrangePaymentLabel,
  arrangeReminder,
  clearLabelsNamed,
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

// ===========================================================================
// Shared readers for the Reminders surface's scenarios
// ===========================================================================

// Polls a reader until it finds the record the flow owed, naming what it
// actually saw when the deadline passes: a timeout must report the record,
// never only the clock.
async function waitForRecord(
  read,
  matches,
  { label, timeoutMs = 20_000, intervalMs = 250, describe = (value) => JSON.stringify(value) }
) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await read();
    const found = matches(last);
    if (found) return found;
    await delay(intervalMs);
  }
  throw new Error(
    `${label} was not there within ${Math.round(timeoutMs / 1000)}s; saw ${describe(last)}.`
  );
}

// Whether a reading names one calendar day: the API's own YYYY-MM-DD form, or a
// human form a surface may print it in. The scenario asserts that the day is
// named, never which of the app's several spellings was chosen.
function namesCalendarDay(text, isoDate) {
  if (typeof text !== 'string') return false;
  if (text.includes(isoDate)) return true;

  const [year, month, day] = isoDate.split('-').map(Number);
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  const long = months[month - 1];
  const short = long.slice(0, 3);
  const ordinal = '(?:st|nd|rd|th)?';
  return [
    new RegExp(`${long}\\s+${day}${ordinal},?\\s+${year}`, 'i'),
    new RegExp(`${day}${ordinal}\\s+${long},?\\s+${year}`, 'i'),
    new RegExp(`${short}\\.?\\s+${day}${ordinal},?\\s+${year}`, 'i'),
    new RegExp(`${day}${ordinal}\\s+${short}\\.?,?\\s+${year}`, 'i'),
    new RegExp(`${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}/${year}`),
  ].some((pattern) => pattern.test(text));
}

// The reminder row a scenario's arrangement names, in the shape both the list
// and the history readers take.
function reminderSubject(world) {
  assert.ok(
    world.reminderProperty && world.reminderProperty.name,
    'the Given must have arranged the reminder’s property'
  );
  assert.ok(
    world.reminderLabel && world.reminderLabel.name,
    'the Given must have arranged the reminder’s label'
  );
  return {
    propertyName: world.reminderProperty.name,
    labelName: world.reminderLabel.name,
  };
}

// One occurrence of the arranged reminder, read straight after the surface has
// acted, or null when the reminder no longer carries it.
async function readOccurrence(world, occurrenceId) {
  const detail = reminderDetail(
    await world.fetchPaymentReminderQuiet(world.subjectReminder.id, {}, { today: REMINDER_TODAY }),
    'the reminder read by id'
  );
  return detail.occurrences.find((row) => row.id === occurrenceId) || null;
}

// ===========================================================================
// Rule: The shell carries a Reminders tab and a Settings control
// ===========================================================================

Given('the application is open', async function () {
  // The signed-in shell, hydrated and interactive: the tab click below lands
  // on a running router rather than a pre-hydration document.
  const page = requirePage(this);
  await shell.open(page);
});

When('the operator follows the Reminders tab', async function () {
  const page = requirePage(this);
  const tab = shell.sectionTabLink(page, 'reminders');
  // The tab is a router Link: where it points is part of the contract, so it
  // is asserted before the click and the ID names what was missing.
  await tab.waitFor({ state: 'visible', timeout: 20_000 });
  this.remindersTabHref = await tab.getAttribute('href');
  assert.strictEqual(
    new URL(this.remindersTabHref || '', state.webBaseUrl).pathname,
    remindersPage.PATH,
    `the Reminders tab must link to ${remindersPage.PATH} (saw ${this.remindersTabHref})`
  );
  await tab.click();
});

Then(/^the Reminders surface is shown at \/reminders$/, async function () {
  const page = requirePage(this);
  assert.strictEqual(
    new URL(page.url()).pathname,
    remindersPage.PATH,
    `following the Reminders tab must land on ${remindersPage.PATH} (saw ${page.url()})`
  );
  await remindersPage.expectSurface(page);
  // The surface's own create control: the Reminders surface, not another
  // route's document that happens to share the heading.
  await remindersPage
    .addReminderButton(page)
    .waitFor({ state: 'visible', timeout: remindersPage.WAIT_MS });
  console.log('[payment-reminders] the Reminders tab reached the Reminders surface at /reminders');
});

Then('the operator can reach Settings from the header control', async function () {
  const page = requirePage(this);
  const control = shell.settingsLink(page);
  await control.waitFor({ state: 'visible', timeout: remindersPage.WAIT_MS });
  const href = await control.getAttribute('href');
  assert.strictEqual(
    new URL(href || '', state.webBaseUrl).pathname,
    settingsPage.PATH,
    `the header control must point at ${settingsPage.PATH} (saw ${href})`
  );

  await control.click();
  await page.waitForURL((url) => url.pathname === settingsPage.PATH, {
    timeout: remindersPage.WAIT_MS,
  });
  await settingsPage.expectSurface(page);
  console.log('[payment-reminders] the header control reached the Settings surface');
});

// ===========================================================================
// Rule: The Reminders surface lists reminders and their payment history
// ===========================================================================

When('the operator marks it paid and chooses to record the linked expense', async function () {
  assert.ok(
    this.subjectOccurrence && this.subjectOccurrence.id,
    'the shared Given must have arranged the due pending occurrence the scenario pays'
  );
  assert.ok(this.subjectReminder && this.subjectReminder.id, 'the Given must have arranged the reminder');
  // The handshake writes a ledger expense in the label's mapped category, so
  // the arrangement's mapping is the premise the Then reads.
  assert.strictEqual(
    this.reminderLabel.category,
    'Property Taxes',
    `the arranged label must map to "Property Taxes" (got ${JSON.stringify(this.reminderLabel.category)})`
  );

  // The ledger as it stands before the flow: whatever the UI adds from here on
  // is this scenario's own row and the After hook must remove it.
  const before = await this.fetchTransactionsListQuiet();
  this.ledgerIdsBefore = new Set(
    ((before.body && before.body.data) || []).map((row) => row.id)
  );
  this.noteLedgerSubject({});

  // The payment the operator enters: the actual amount differs from the
  // expected one, and the date is the occurrence's own due date.
  this.paidAmount = 4725;
  this.paidDate = this.subjectOccurrence.dueDate;

  const page = requirePage(this);
  await remindersPage.open(page);
  await remindersPage.viewHistory(page, reminderSubject(this));
  await remindersPage.markPaid(page, {
    dueDate: this.subjectOccurrence.dueDate,
    paidAmount: this.paidAmount,
    paidDate: this.paidDate,
    linkedExpense: true,
  });
});

Then('the ledger holds an expense for that property, category, paid amount, and paid date', async function () {
  assert.ok(
    this.ledgerIdsBefore instanceof Set,
    'the When must have snapshotted the ledger before the mark-paid flow'
  );
  const expected = {
    propertyId: this.reminderProperty.id,
    category: 'Property Taxes',
    amount: Number(this.paidAmount),
    date: this.paidDate,
  };

  this.ledgerExpense = await waitForRecord(
    async () => {
      const list = await this.fetchTransactionsListQuiet();
      const rows = (list.body && Array.isArray(list.body.data) && list.body.data) || [];
      // Register every row the flow created, whatever its shape: a row this
      // scenario caused must not survive the run even if it is not the match.
      for (const row of rows) {
        if (!this.ledgerIdsBefore.has(row.id) && !this.createdTransactionIds.includes(row.id)) {
          this.createdTransactionIds.push(row.id);
        }
      }
      return rows;
    },
    (rows) =>
      rows.find(
        (row) =>
          row.propertyId === expected.propertyId &&
          row.type === 'expense' &&
          row.category === expected.category &&
          Number(row.amount) === expected.amount &&
          row.date === expected.date
      ) || null,
    {
      label:
        'the linked ledger expense (an expense for the arranged property, in ' +
        `"${expected.category}", ${expected.amount} on ${expected.date})`,
      describe: (rows) =>
        rows && rows.length > 0
          ? rows
              .map(
                (row) =>
                  `${row.date} ${row.type} ${row.amount} ${row.category} :: ${row.description}`
              )
              .join(' | ')
          : '(the ledger holds no rows)',
    }
  );
  assert.ok(this.ledgerExpense.id, 'the recorded expense must carry its own id');
  console.log(
    `[payment-reminders] the mark-paid flow recorded the ledger expense ${this.ledgerExpense.id}`
  );
});

Then('the occurrence reads paid with that ledger link', async function () {
  assert.ok(
    this.ledgerExpense && this.ledgerExpense.id,
    'the ledger assertion must have found the expense the flow recorded'
  );
  assert.ok(this.subjectOccurrence && this.subjectOccurrence.id, 'the Given must have arranged the occurrence');

  const occurrence = await waitForRecord(
    () => readOccurrence(this, this.subjectOccurrence.id),
    (row) =>
      row && row.status === 'paid' && row.linkedTransactionId === this.ledgerExpense.id
        ? row
        : null,
    {
      label: `the occurrence ${this.subjectOccurrence.dueDate} to read paid with the ledger link ${this.ledgerExpense.id}`,
      describe: (row) =>
        row
          ? `status ${row.status}, paid ${row.paidAmount} on ${row.paidDate}, link ${JSON.stringify(row.linkedTransactionId)}`
          : '(the occurrence is gone from the reminder)',
    }
  );

  assert.strictEqual(occurrence.status, 'paid', `the occurrence must read paid (got ${occurrence.status})`);
  assert.strictEqual(
    occurrence.linkedTransactionId,
    this.ledgerExpense.id,
    `the occurrence must carry the ledger link ${this.ledgerExpense.id} ` +
      `(got ${JSON.stringify(occurrence.linkedTransactionId)})`
  );
  assert.strictEqual(
    Number(occurrence.paidAmount),
    Number(this.paidAmount),
    `the occurrence must carry the paid amount the operator entered (${this.paidAmount}), ` +
      `got ${occurrence.paidAmount}`
  );
  assert.strictEqual(
    occurrence.paidDate,
    this.paidDate,
    `the occurrence must carry the paid date the operator entered (${this.paidDate}), ` +
      `got ${occurrence.paidDate}`
  );
});

Given("a pending occurrence's due date has passed", async function () {
  // A schedule that began before the fixed day: its earliest rows are due and
  // still pending, which is exactly the state the surface must read as Overdue.
  this.reminderProperty = await arrangeOwnedProperty(this);
  this.reminderLabel = await arrangePaymentLabel(this);
  this.reminderToday = REMINDER_TODAY;
  this.subjectReminder = await arrangeReminder(this, {
    property: this.reminderProperty,
    label: this.reminderLabel,
    frequency: 'monthly',
    startDate: '2025-11-15',
    dueDay: 15,
    defaultAmount: 4500,
  });

  // The detail read materializes the occurrences the history prints.
  this.reminderDetail = await readReminderDetail(this, this.subjectReminder.id, REMINDER_TODAY);
  this.overdueOccurrence = firstDuePendingOccurrence(this.reminderDetail, REMINDER_TODAY);
  assert.strictEqual(
    this.overdueOccurrence.status,
    'pending',
    'the arrangement must leave the past occurrence pending'
  );
  assert.ok(
    this.overdueOccurrence.dueDate < REMINDER_TODAY,
    `the occurrence must be due before ${REMINDER_TODAY} (got ${this.overdueOccurrence.dueDate})`
  );

  // The surface compares against the browser's own day, so the arrangement is
  // proved past that day too — a host clock that regressed would otherwise make
  // the assertion below about the wrong fact.
  const browserToday = await remindersPage.localToday(requirePage(this));
  assert.ok(
    this.overdueOccurrence.dueDate < browserToday,
    `the occurrence must be past the browser's day ${browserToday} so the surface owes it an ` +
      `Overdue reading (got ${this.overdueOccurrence.dueDate})`
  );
});

When('the operator opens its history', async function () {
  assert.ok(this.subjectReminder && this.subjectReminder.id, 'the Given must have arranged the reminder');
  assert.ok(this.overdueOccurrence, 'the Given must have arranged the past pending occurrence');

  const page = requirePage(this);
  await remindersPage.open(page);
  await remindersPage.viewHistory(page, reminderSubject(this));
  // The row must exist before the Then reads it: the failure names the missing
  // occurrence row rather than an empty reading.
  await remindersPage.historyRowText(page, this.overdueOccurrence.dueDate);
});

Then('it reads Overdue', async function () {
  const page = requirePage(this);
  const text = await remindersPage.historyRowText(page, this.overdueOccurrence.dueDate);
  assert.match(
    text,
    /\bOverdue\b/,
    `the pending occurrence ${this.overdueOccurrence.dueDate} must read Overdue (saw "${text}")`
  );
  assert.doesNotMatch(
    text,
    /\bPending\b/,
    `a past pending occurrence must not still read Pending (saw "${text}")`
  );
  console.log(
    `[payment-reminders] the history read ${this.overdueOccurrence.dueDate} as Overdue`
  );
});

Given('a paid occurrence has a ledger link', async function () {
  // The state a deleted ledger entry leaves behind: the occurrence is paid and
  // carries the link, and the transaction it names really is in the ledger.
  this.reminderProperty = await arrangeOwnedProperty(this);
  this.reminderLabel = await arrangePaymentLabel(this);
  this.reminderToday = REMINDER_TODAY;
  this.subjectReminder = await arrangeReminder(this, {
    property: this.reminderProperty,
    label: this.reminderLabel,
    frequency: 'monthly',
    startDate: '2025-11-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  this.reminderDetail = await readReminderDetail(this, this.subjectReminder.id, REMINDER_TODAY);

  this.subjectOccurrence = firstDuePendingOccurrence(this.reminderDetail, REMINDER_TODAY);
  await updateOccurrence(
    this,
    this.subjectOccurrence.id,
    {
      status: 'paid',
      paidAmount: this.subjectOccurrence.expectedAmount,
      paidDate: this.subjectOccurrence.dueDate,
    },
    `marking the ${this.subjectOccurrence.dueDate} occurrence paid`
  );

  // The ledger entry the occurrence will point at, written through the ledger's
  // own API as the signed-in owner (`postProbeTransaction` records it for the
  // After hook).
  const expense = await this.postProbeTransaction({
    propertyId: this.reminderProperty.id,
    type: 'expense',
    category: 'Property Taxes',
    amount: this.subjectOccurrence.expectedAmount,
    date: this.subjectOccurrence.dueDate,
  });
  assert.strictEqual(
    expense.status,
    201,
    `arrangement failed: the linked ledger expense was not created ` +
      `(HTTP ${expense.status}: ${expense.text && expense.text.slice(0, 200)})`
  );
  this.ledgerTransactionId = expense.body.data.id;

  await updateOccurrence(
    this,
    this.subjectOccurrence.id,
    { linkedTransactionId: this.ledgerTransactionId },
    `storing the ledger link on ${this.subjectOccurrence.dueDate}`
  );

  // The link really landed: an occurrence without one would make the missing
  // ledger reading true for the wrong reason.
  const linked = await readOccurrence(this, this.subjectOccurrence.id);
  assert.strictEqual(
    linked && linked.linkedTransactionId,
    this.ledgerTransactionId,
    'the arrangement must leave the occurrence holding the ledger link'
  );
  assert.strictEqual(linked.status, 'paid', 'the arrangement must leave the occurrence paid');
});

When('its ledger transaction is deleted', async function () {
  assert.ok(this.ledgerTransactionId, 'the Given must have stored the ledger link');

  const response = await this.deleteTransactionById(this.ledgerTransactionId);
  assert.strictEqual(
    response.status,
    200,
    `deleting the linked ledger entry must succeed (HTTP ${response.status}: ` +
      `${response.text && response.text.slice(0, 200)})`
  );

  // The deletion is the premise: the entry must really be gone.
  const list = await this.fetchTransactionsListQuiet();
  const rows = (list.body && Array.isArray(list.body.data) && list.body.data) || [];
  assert.ok(
    !rows.some((row) => row.id === this.ledgerTransactionId),
    `the ledger entry ${this.ledgerTransactionId} must be gone before the history is read`
  );
});

Then('the occurrence still reads paid', async function () {
  const occurrence = await readOccurrence(this, this.subjectOccurrence.id);
  assert.ok(occurrence, 'the paid occurrence must survive its ledger entry’s deletion');
  assert.strictEqual(
    occurrence.status,
    'paid',
    `deleting the ledger entry must not unpick the payment (got ${occurrence.status})`
  );
  assert.strictEqual(
    occurrence.paidDate,
    this.subjectOccurrence.dueDate,
    'the payment’s date must survive the ledger entry’s deletion'
  );
  assert.strictEqual(
    occurrence.linkedTransactionId,
    this.ledgerTransactionId,
    'the occurrence must keep the link it recorded, even though the entry is gone'
  );
});

Then('the history says the entry is not in the ledger', async function () {
  const page = requirePage(this);
  await remindersPage.open(page);
  await remindersPage.viewHistory(page, reminderSubject(this));

  const text = await remindersPage.historyRowText(page, this.subjectOccurrence.dueDate);
  assert.match(
    text,
    /\bpaid\b/i,
    `the occurrence must still read paid beside the missing entry (saw "${text}")`
  );
  assert.match(
    text,
    /not in the ledger/i,
    `the history must say the linked entry is not in the ledger (saw "${text}")`
  );
  console.log('[payment-reminders] the history named the missing ledger entry honestly');
});

Given('the ledger holds a property-tax payment for this property on 2025-11-20', async function () {
  // "This property" is the one the scenario's own reminder form will name. The
  // ledger entry is a real expense in the label's category, dated 20 November,
  // and its description carries the label's name so the form can match it.
  this.seedProperty = await arrangeOwnedProperty(this);
  this.seedPaymentDate = '2025-11-20';
  this.seedPaymentAmount = 4500;

  // The description is the scenario's own marker (not probe-stamped): the row
  // is registered through the POST's own id, so the After hook removes it.
  const payment = await this.postProbeTransaction({
    propertyId: this.seedProperty.id,
    type: 'expense',
    category: 'Property Taxes',
    amount: this.seedPaymentAmount,
    date: this.seedPaymentDate,
    description: `Realty Tax receipt ${this.seedPaymentDate}`,
  });
  assert.strictEqual(
    payment.status,
    201,
    `arrangement failed: the property-tax payment was not created ` +
      `(HTTP ${payment.status}: ${payment.text && payment.text.slice(0, 200)})`
  );
  this.seedPayment = payment.body.data;
});

Given('the label "Realty Tax" maps to "Property Taxes"', async function () {
  // The mapped label the seed needs: a category on the label is what tells the
  // form which ledger category a matching payment would sit in.
  this.seedLabel = await arrangePaymentLabel(this, {
    name: 'Realty Tax',
    category: 'Property Taxes',
  });
  assert.strictEqual(
    this.seedLabel.category,
    'Property Taxes',
    'the arranged label must carry its mapped category'
  );
});

When('the operator opens a new reminder form for that property and label', async function () {
  assert.ok(this.seedProperty && this.seedProperty.id, 'the Given must have arranged the property');
  assert.ok(this.seedLabel && this.seedLabel.id, 'the Given must have arranged the label');

  const page = requirePage(this);
  await remindersPage.open(page);
  await remindersPage.openAddForm(page);
  await remindersPage.pickProperty(page, this.seedProperty.name);
  await remindersPage.pickLabel(page, this.seedLabel.name);
});

Then("the form offers that payment's amount and date as a seed", async function () {
  const page = requirePage(this);
  const text = await remindersPage.lastPaymentSeedText(page);

  assert.ok(
    text.includes(this.seedPayment.description),
    `the seed must name the matching payment's description ` +
      `"${this.seedPayment.description}" (saw "${text}")`
  );
  assert.match(
    text,
    /4[.,]?500(?:\.00)?/,
    `the seed must name the payment's amount ${this.seedPaymentAmount} (saw "${text}")`
  );
  assert.ok(
    namesCalendarDay(text, this.seedPaymentDate),
    `the seed must name the payment's date ${this.seedPaymentDate} ` +
      `(saw "${text}")`
  );
  console.log('[payment-reminders] the reminder form offered the last matching payment as a seed');
});

Given('a reminder has paid occurrences', async function () {
  this.reminderProperty = await arrangeOwnedProperty(this);
  this.reminderLabel = await arrangePaymentLabel(this);
  this.reminderToday = REMINDER_TODAY;
  this.subjectReminder = await arrangeReminder(this, {
    property: this.reminderProperty,
    label: this.reminderLabel,
    frequency: 'monthly',
    startDate: '2025-11-15',
    dueDay: 15,
    defaultAmount: 4500,
  });
  this.reminderDetail = await readReminderDetail(this, this.subjectReminder.id, REMINDER_TODAY);

  const pending = pendingOccurrences(this.reminderDetail);
  assert.ok(
    pending.length > 0,
    'the arrangement must leave a pending occurrence to pay into the history'
  );
  this.paidOccurrence = pending[0];
  await updateOccurrence(
    this,
    this.paidOccurrence.id,
    {
      status: 'paid',
      paidAmount: this.paidOccurrence.expectedAmount,
      paidDate: this.paidOccurrence.dueDate,
    },
    `marking the ${this.paidOccurrence.dueDate} occurrence paid`
  );

  // The history really holds the payment the warning is about.
  const paid = await readOccurrence(this, this.paidOccurrence.id);
  assert.strictEqual(paid && paid.status, 'paid', 'the arrangement must leave a paid occurrence');
});

When('the operator asks to delete the reminder', async function () {
  assert.ok(this.subjectReminder && this.subjectReminder.id, 'the Given must have arranged the reminder');

  const page = requirePage(this);
  await remindersPage.open(page);
  this.reminderDeleteConfirm = await remindersPage.askDeleteReminder(page, reminderSubject(this));
  this.reminderDeleteConfirmCopy = await remindersPage.deleteConfirmCopy(this.reminderDeleteConfirm);
});

Then('the confirmation names the payment history that will be deleted', async function () {
  assert.ok(
    this.reminderDeleteConfirmCopy !== undefined,
    'the When must have opened the reminder’s delete confirmation'
  );

  // The copy is the app's own sentence; the scenario asserts that the loss it
  // names is the payment history, not that a particular wording was chosen.
  assert.match(
    this.reminderDeleteConfirmCopy,
    /payment/i,
    `the confirmation must name the payment history the delete takes ` +
      `(saw "${this.reminderDeleteConfirmCopy}")`
  );
  assert.match(
    this.reminderDeleteConfirmCopy,
    /history/i,
    `the confirmation must name the history the delete takes ` +
      `(saw "${this.reminderDeleteConfirmCopy}")`
  );
  console.log('[payment-reminders] the delete confirmation named the payment history it takes');
});

// ===========================================================================
// Rule: The Settings surface manages payment labels
// ===========================================================================

Given('the operator opens Settings', async function () {
  const page = requirePage(this);
  await settingsPage.open(page);
});

When('the operator creates "Realty Tax" mapped to "Property Taxes"', async function () {
  // A label name is unique per landlord: a label a failed earlier run stranded
  // must go before the UI create can land, exactly as the API-side arrangement
  // clears it.
  await clearLabelsNamed(this, 'Realty Tax');

  const page = requirePage(this);
  await settingsPage.createLabel(page, {
    name: 'Realty Tax',
    category: 'Property Taxes',
  });

  // The create was made through the UI, so the row is found again through the
  // API and registered for the After hook: the suite leaves no label behind.
  const rows = listedLabels(
    await this.fetchPaymentLabelsListQuiet(),
    'the label list after the Settings create'
  );
  const created = labelsNamed(rows, 'Realty Tax').find((label) => label.category === 'Property Taxes');
  assert.ok(
    created,
    'the label created on Settings must be stored with its mapped category'
  );
  this.createdLabel = created;
  if (!this.createdPaymentLabelIds.includes(created.id)) {
    this.createdPaymentLabelIds.push(created.id);
  }
});

Then('the label list shows it', async function () {
  const page = requirePage(this);
  await settingsPage.expectLabelRow(page, this.createdLabel.name);
  console.log('[payment-reminders] the Settings list showed the created "Realty Tax" label');
});

Then('the reminder form offers it as a picklist choice', async function () {
  assert.ok(this.createdLabel && this.createdLabel.name, 'the When must have created the label');

  const page = requirePage(this);
  await remindersPage.open(page);
  await remindersPage.openAddForm(page);
  let offered = [];
  try {
    offered = await remindersPage.labelOptionNames(page);
  } finally {
    await remindersPage.cancelForm(page).catch(() => {});
  }

  assert.ok(
    offered.some((name) => name.trim().toLowerCase() === this.createdLabel.name.toLowerCase()),
    `the reminder form's payment-label picklist must offer "${this.createdLabel.name}" ` +
      `(offered: ${offered.length > 0 ? offered.join(', ') : '(nothing)'})`
  );
});

// ===========================================================================
// Rule: The Reminders and Settings surfaces name an unreachable API
// ===========================================================================

Given('the reminders API is unreachable', async function () {
  // The failure is driven from the test's own side: every reminders request the
  // page makes is aborted before it leaves the browser — exactly the network
  // failure the unreachable state names. Nothing in the product points the
  // client at a dead host.
  const page = requirePage(this);
  this.reminderAborts = [];
  await remindersPage.breakRemindersReachability(page, (url) => this.reminderAborts.push(url));
});

When('the operator opens the Reminders tab', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await shell.followTab(page, 'reminders');

  // The surface really asked the reminders API and the test really stopped it:
  // the failure under test is an observed fact, not an assumption.
  await waitFor(() => this.reminderAborts.length > 0, {
    timeoutMs: 30_000,
    intervalMs: 250,
    label: 'the surface’s reminders request to reach the aborted route',
  });
  assert.strictEqual(
    new URL(page.url()).pathname,
    remindersPage.PATH,
    `following the Reminders tab must land on ${remindersPage.PATH} (saw ${page.url()})`
  );
});

Then('the surface names the failed connection and the recovery', async function () {
  const page = requirePage(this);
  if (this.lesseeUnreachable) {
    const marker = await propertyDetails.expectUnreachableLesseesState(page);
    assert.strictEqual(
      await marker.getAttribute('role'),
      'status',
      'the shared unreachable state must announce itself as a status to assistive technology'
    );
    const line = (await marker.innerText()).trim();
    assert.match(line, /unreachab/i, `the state must name the failed connection (saw "${line}")`);
    assert.match(line, /(try again|reload)/i, `the state must name the recovery (saw "${line}")`);
    await waitFor(() => this.lesseeAborts.length > 0, {
      timeoutMs: 30_000,
      intervalMs: 250,
      label: 'the surface’s lessees request to reach the aborted route',
    });
    assert.ok(
      this.lesseeAborts.every((url) => new URL(url).pathname.startsWith('/api/property-lessees')),
      `the aborted requests must be the property-lessees route, saw: ${this.lesseeAborts.join(', ')}`
    );
    console.log('[property-lessees] the failed lessees fetch mounted the unreachable state');
    return;
  }
  if (this.contractsUnreachable) {
    const marker = await contractsPage.expectUnreachableState(page);
    assert.strictEqual(
      await marker.getAttribute('role'),
      'status',
      'the shared unreachable state must announce itself as a status to assistive technology'
    );
    const line = (await marker.innerText()).trim();
    assert.match(line, /unreachab/i, `the state must name the failed connection (saw "${line}")`);
    assert.match(line, /(try again|reload)/i, `the state must name the recovery (saw "${line}")`);
    await waitFor(() => this.propertyAborts.length > 0, {
      timeoutMs: 30_000,
      intervalMs: 250,
      label: 'the Contracts surface’s properties request to reach the aborted route',
    });
    assert.ok(
      this.propertyAborts.every((url) => new URL(url).pathname.startsWith('/api/properties')),
      `the aborted requests must be the properties route, saw: ${this.propertyAborts.join(', ')}`
    );
    console.log('[rental-contracts] the failed properties fetch mounted the unreachable state on Contracts');
    return;
  }
  const marker = await remindersPage.expectUnreachableState(page);
  assert.strictEqual(
    await marker.getAttribute('role'),
    'status',
    'the shared unreachable state must announce itself as a status to assistive technology'
  );

  const line = (await marker.innerText()).trim();
  assert.match(line, /unreachab/i, `the state must name the failed connection (saw "${line}")`);
  assert.match(line, /(try again|reload)/i, `the state must name the recovery (saw "${line}")`);
  console.log('[payment-reminders] the failed reminders fetch mounted the unreachable state');
});

Then('it does not show an empty list or a zero total', async function () {
  const page = requirePage(this);
  const presence = await remindersPage.reminderSurfacePresence(page);

  assert.deepStrictEqual(
    presence.zeroTotals,
    [],
    `the surface must not print a zero total as though no reminder existed ` +
      `(saw ${JSON.stringify(presence.zeroTotals)})`
  );
  if (presence.lists > 0) {
    assert.ok(
      presence.rows > 0,
      'the surface must not print an empty reminder list while the fetch failed ' +
        `(saw ${presence.lists} list(s) holding ${presence.rows} row(s))`
    );
  }
});

// ===========================================================================
// Rule: The reminders surfaces live inside the signed-in shell
// ===========================================================================

Given('a signed-in landlord on the Reminders view', async function () {
  // A real second app whose JWKS location is a closed port: every token
  // verification fails to fetch a key and fails closed. The page opens on that
  // instance's own origin, so the app's own client — not a stub — receives the
  // 503. The session cookie is host-scoped, so the signed-in landlord is still
  // signed in there.
  const page = requirePage(this);
  this.outageProbe = await startAppWithUnreachableJwks();
  this.probeApps.push(this.outageProbe);

  this.outageReminderResponses = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (/^\/api\/payment-reminders(?:\/|$)/.test(url.pathname)) {
      this.outageReminderResponses.push({ path: url.pathname, status: response.status() });
    }
  });

  await shell.openAt(page, this.outageProbe.baseUrl);
  assert.ok(
    !signInPage.isSignInUrl(page),
    'the signed-in landlord must still reach the shell on the auth-outage app'
  );

  await remindersPage.openOn(page, this.outageProbe.baseUrl);
});

When('the reminders API answers 503', async function () {
  assert.ok(this.outageProbe, 'the Given must have started the auth-outage app');

  await waitFor(
    () =>
      this.outageReminderResponses.some(
        (response) => response.path === '/api/payment-reminders' && response.status === 503
      ),
    {
      timeoutMs: 60_000,
      intervalMs: 500,
      label:
        'the auth-outage app to refuse the reminders read with 503 ' +
        `(observed: ${JSON.stringify(this.outageReminderResponses)})`,
    }
  );
});

Then('the page shows the unreachable state', async function () {
  const page = requirePage(this);
  const marker = await remindersPage.expectUnreachableState(page);
  assert.strictEqual(
    await marker.getAttribute('role'),
    'status',
    'the shared state must announce itself as a status'
  );
  assert.ok(
    this.outageReminderResponses.some(
      (response) => response.path === '/api/payment-reminders' && response.status === 503
    ),
    `the reminders request must have been refused with 503 ` +
      `(observed: ${JSON.stringify(this.outageReminderResponses)})`
  );
});

Then('the session is still there', async function () {
  const page = requirePage(this);
  const stored = await authState.storedSession(this.context, state.webBaseUrl);
  assert.ok(stored, 'an auth outage must not clear the session cookie');
  const claims = authTokens.decode(stored.access_token);
  assert.ok(claims, 'the surviving session must carry a JWT');
  assert.strictEqual(
    claims.payload.sub,
    state.auth && state.auth.primaryUserId,
    'the surviving session must still be the signed-in landlord’s'
  );
  assert.ok(state.auth && state.auth.primaryEmail, 'the harness must know the signed-in landlord');
  await shell.expectSignedInAs(page, state.auth.primaryEmail);
  assert.ok(!signInPage.isSignInUrl(page), 'an auth outage must not send the landlord to sign-in');
  console.log('[payment-reminders] a 503 auth outage mounted the unreachable state and left the session intact');
});
