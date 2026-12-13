'use strict';

// Page object for the Reminders surface: `/reminders` inside the signed-in
// shell — the reminder list, one reminder's payment history, the reminder form
// dialog, the mark-paid dialog, and the delete confirmation. Routes, control
// names, and the row/table structure live here; the step definitions read as
// intent and hold no selectors.
//
// The contract this file encodes (payment-reminders, web-app):
//   - `main` carries the h1 "Reminders" and the button "Add reminder";
//   - the reminders print as a `ul` named "Payment reminders", one `li` per
//     reminder, each naming its property, label, next due, expected amount and
//     frequency/status, and carrying "View history" and "Delete reminder";
//   - a reminder's history is a `table` named "Payment history", one row per
//     occurrence, each naming the due date, the expected and paid amounts, a
//     status reading ("Pending", "Paid", "Skipped", or "Overdue" for a pending
//     past row), a ledger reading ("not in the ledger" when the occurrence's
//     linked transaction is absent from the ledger), and "Mark paid"/"Skip";
//   - "Mark paid" opens a dialog named "Mark occurrence paid" with "Paid
//     amount", "Paid date", the checkbox "Record linked expense", "Record
//     payment" and "Cancel";
//   - "Add reminder" opens a dialog named "New payment reminder" (or "Edit
//     payment reminder") whose property, label and frequency are combobox
//     pickers and whose dates, amounts and notes are labelled fields; its
//     submit is "Save reminder";
//   - the last-payment seed renders as `[data-last-payment-seed]` inside that
//     form, naming the matching payment's date, amount and description;
//   - the delete confirmation is a dialog or group (never a bare control)
//     whose text names the payment history the delete will take;
//   - an unreachable reminders API mounts `[data-unreachable="reminders"]`
//     instead of the list, and the surface prints no empty list or zero total.

const { state } = require('../support/harness');

const WAIT_MS = 20_000;
const PATH = '/reminders';
const LIST_NAME = 'Payment reminders';
const HISTORY_NAME = 'Payment history';
// The form's accessible name: the same dialog serves the create and the edit.
const FORM_NAME = /^(?:New|Edit) payment reminder$/;
const MARK_PAID_NAME = 'Mark occurrence paid';
const SEED_ATTRIBUTE = '[data-last-payment-seed]';

// The frequency picker's option labels for the domain's four rules. A picker
// that prints different words fails loudly at the click, naming what it offered.
const FREQUENCY_LABELS = {
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  annual: 'Annual',
  one_off: 'One-off',
};

// The reminders API's own URLs (the list, its items, and the occurrence edits
// that hang off the same collection), so a route break covers the reads the
// surface makes while leaving the properties, labels and ledger alone.
const REMINDERS_URL = /\/api\/payment-reminders(?:\/|$|\?)/;

function remindersUrl(baseUrl = state.webBaseUrl) {
  return new URL(PATH, baseUrl).toString();
}

// The signed-in Reminders surface: the route, then the heading that carries
// it. A missing route lands on the app's own "Page not found" document, so the
// wait names exactly what is absent instead of an opaque navigation error.
async function open(page) {
  return openOn(page, state.webBaseUrl);
}

// Opens the surface on a named origin — the harness instance, or a probe app a
// scenario owns (the auth-outage scenario). The session cookie is host-scoped,
// so the same signed-in context reaches a probe instance on another port.
async function openOn(page, baseUrl) {
  await page.goto(remindersUrl(baseUrl), { waitUntil: 'networkidle' });
  return expectSurface(page);
}

// The surface's own chrome: the route's one h1 and its create control. Both
// must render whatever the list's state (rows, empty, or unreachable).
async function expectSurface(page) {
  const main = page.locator('main');
  await main
    .getByRole('heading', { level: 1, name: 'Reminders', exact: true })
    .waitFor({ state: 'visible', timeout: WAIT_MS });
  return main;
}

function addReminderButton(page) {
  return page
    .locator('main')
    .getByRole('button', { name: 'Add reminder', exact: true })
    .first();
}

// --- the reminder list ---

function reminderList(page) {
  return page
    .locator('main')
    .getByRole('list', { name: LIST_NAME, exact: true })
    .first();
}

function reminderRows(page) {
  return reminderList(page).getByRole('listitem');
}

// One reminder's row, found by the property and label it prints. Both travel
// on the row, so a scenario that arranged one of each names its own line.
function reminderRow(page, { propertyName = null, labelName = null } = {}) {
  let rows = reminderRows(page);
  if (propertyName) rows = rows.filter({ hasText: propertyName });
  if (labelName) rows = rows.filter({ hasText: labelName });
  return rows.first();
}

async function expectReminderRow(page, subject) {
  const row = reminderRow(page, subject);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  return row;
}

async function reminderRowText(page, subject) {
  const row = await expectReminderRow(page, subject);
  return (await row.innerText()).trim();
}

// --- the payment history ---

// A reminder's history: the table named "Payment history". One table is
// expected on screen at a time (the opened reminder's own), so the readers
// take the named table rather than counting them.
function historyTable(page) {
  return page
    .locator('main')
    .getByRole('table', { name: HISTORY_NAME, exact: true })
    .first();
}

function historyRows(page) {
  return historyTable(page).locator('tbody tr');
}

async function expectHistory(page) {
  await historyTable(page).waitFor({ state: 'visible', timeout: WAIT_MS });
  return historyTable(page);
}

// The occurrence row for one due date, read in the API's own YYYY-MM-DD form.
function historyRow(page, dueDate) {
  return historyRows(page).filter({ hasText: dueDate }).first();
}

async function historyRowText(page, dueDate) {
  const row = historyRow(page, dueDate);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  return (await row.innerText()).trim();
}

// Open one reminder's history from its own row: the row's "View history"
// control, then the table it opens.
async function viewHistory(page, subject) {
  const row = await expectReminderRow(page, subject);
  await row.getByRole('button', { name: 'View history', exact: true }).click();
  return expectHistory(page);
}

// --- the mark-paid dialog ---

function markPaidDialog(page) {
  return page.getByRole('dialog', { name: MARK_PAID_NAME, exact: true });
}

// Mark one occurrence paid from its own history row. `linkedExpense` is the
// operator's choice to also write the expense into the ledger.
async function markPaid(page, { dueDate, paidAmount, paidDate, linkedExpense = true }) {
  const row = historyRow(page, dueDate);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  await row.getByRole('button', { name: 'Mark paid', exact: true }).click();

  const dialog = markPaidDialog(page);
  await dialog.waitFor({ state: 'visible', timeout: WAIT_MS });
  if (paidAmount !== undefined) {
    await dialog.getByLabel('Paid amount', { exact: true }).fill(String(paidAmount));
  }
  if (paidDate !== undefined) {
    await dialog.getByLabel('Paid date', { exact: true }).fill(paidDate);
  }
  const recordExpense = dialog.getByRole('checkbox', {
    name: 'Record linked expense',
    exact: true,
  });
  if (linkedExpense) await recordExpense.check();
  else await recordExpense.uncheck();

  await dialog.getByRole('button', { name: 'Record payment', exact: true }).click();
  await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
}

// --- the reminder form ---

function reminderForm(page) {
  return page.getByRole('dialog', { name: FORM_NAME });
}

async function openAddForm(page) {
  const button = addReminderButton(page);
  await button.waitFor({ state: 'visible', timeout: WAIT_MS });
  await button.click();
  return expectFormOpen(page);
}

async function expectFormOpen(page) {
  const dialog = reminderForm(page);
  await dialog.waitFor({ state: 'visible', timeout: WAIT_MS });
  return dialog;
}

// A combobox picker's trigger: the Radix select the form paints as a control
// named by its field label. Steps say which property, label or frequency to
// choose; the portal option and the native select are both handled here.
function picker(page, dialog, fieldLabel) {
  return dialog.getByRole('combobox', { name: fieldLabel, exact: true }).first();
}

async function chooseOption(page, trigger, optionName) {
  await trigger.waitFor({ state: 'visible', timeout: WAIT_MS });
  const tag = await trigger
    .evaluate((element) => element.tagName.toLowerCase())
    .catch(() => null);
  if (tag === 'select') {
    await trigger.selectOption({ label: optionName });
    return;
  }
  await trigger.click();
  const option = page.getByRole('option', { name: optionName, exact: true }).first();
  await option.waitFor({ state: 'visible', timeout: WAIT_MS });
  await option.click();
}

async function pickProperty(page, propertyName) {
  const dialog = await expectFormOpen(page);
  await chooseOption(page, picker(page, dialog, 'Property'), propertyName);
}

async function pickLabel(page, labelName) {
  const dialog = await expectFormOpen(page);
  await chooseOption(page, picker(page, dialog, 'Payment label'), labelName);
}

async function pickFrequency(page, frequency) {
  const dialog = await expectFormOpen(page);
  const label = FREQUENCY_LABELS[frequency] || frequency;
  await chooseOption(page, picker(page, dialog, 'Frequency'), label);
}

// The labelled fields the form owns, by their own names: the step only names
// the field and the value.
async function fillField(page, fieldLabel, value) {
  if (value === undefined || value === null) return;
  const dialog = await expectFormOpen(page);
  const field = dialog.getByLabel(fieldLabel, { exact: true }).first();
  await field.waitFor({ state: 'visible', timeout: WAIT_MS });
  await field.fill(String(value));
}

async function fillReminderForm(page, reminder) {
  await expectFormOpen(page);
  if (reminder.propertyName) await pickProperty(page, reminder.propertyName);
  if (reminder.labelName) await pickLabel(page, reminder.labelName);
  if (reminder.frequency) await pickFrequency(page, reminder.frequency);
  await fillField(page, 'Start date', reminder.startDate);
  await fillField(page, 'Due day', reminder.dueDay);
  await fillField(page, 'End date', reminder.endDate);
  await fillField(page, 'Default amount', reminder.defaultAmount);
  await fillField(page, 'Notes', reminder.notes);
}

async function saveReminder(page) {
  const dialog = await expectFormOpen(page);
  await dialog.getByRole('button', { name: 'Save reminder', exact: true }).click();
  await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
}

async function cancelForm(page) {
  const dialog = await expectFormOpen(page);
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
}

// The payment-label picklist's choices, read from the picker the operator
// actually opens. The caller closes the form afterwards.
async function labelOptionNames(page) {
  const dialog = await expectFormOpen(page);
  const trigger = picker(page, dialog, 'Payment label');
  await trigger.waitFor({ state: 'visible', timeout: WAIT_MS });

  const tag = await trigger
    .evaluate((element) => element.tagName.toLowerCase())
    .catch(() => null);
  if (tag === 'select') {
    const texts = await trigger.locator('option').allInnerTexts();
    return texts.map((text) => text.trim()).filter((text) => text.length > 0);
  }

  await trigger.click();
  const listbox = page.getByRole('listbox').first();
  await listbox.waitFor({ state: 'visible', timeout: WAIT_MS });
  const texts = await listbox.getByRole('option').allInnerTexts();
  await page.keyboard.press('Escape');
  await listbox.waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
  return texts.map((text) => text.trim()).filter((text) => text.length > 0);
}

// --- the last-payment seed ---

function lastPaymentSeed(page) {
  // The marker is the form's own, wherever the form mounts it, so the reader
  // never depends on the panel it sits in.
  return page.locator(SEED_ATTRIBUTE).first();
}

async function lastPaymentSeedText(page) {
  const seed = lastPaymentSeed(page);
  await seed.waitFor({ state: 'visible', timeout: WAIT_MS });
  return (await seed.innerText()).trim();
}

// --- the delete confirmation ---

// The confirmation the "Delete reminder" control opens: a dialog or an inline
// group, whichever container carries the confirm control. The scenario reads
// what it says before choosing, so the wording stays the app's own.
async function deleteConfirm(page) {
  const containers = page.locator('[role="dialog"], [role="alertdialog"], [role="group"]');
  const count = await containers.count();
  for (let index = 0; index < count; index += 1) {
    const container = containers.nth(index);
    if (!(await container.isVisible().catch(() => false))) continue;
    for (const name of ['Delete reminder', 'Delete']) {
      const control = container.getByRole('button', { name, exact: true });
      if ((await control.count()) > 0) return container;
    }
  }
  throw new Error(
    'the reminder delete confirmation did not open as a dialog or group carrying a ' +
      '"Delete reminder" (or "Delete") control'
  );
}

async function askDeleteReminder(page, subject) {
  const row = await expectReminderRow(page, subject);
  await row.getByRole('button', { name: 'Delete reminder', exact: true }).click();
  const confirm = await deleteConfirm(page);
  await confirm.waitFor({ state: 'visible', timeout: WAIT_MS });
  return confirm;
}

// What the opened confirmation says — the loss named before the operator
// chooses. The scenario asserts the copy rather than a sentence of its own.
async function deleteConfirmCopy(confirm) {
  return (await confirm.innerText()).trim();
}

async function confirmDeleteReminder(confirm) {
  for (const name of ['Delete reminder', 'Delete']) {
    const control = confirm.getByRole('button', { name, exact: true });
    if ((await control.count()) > 0) {
      await control.first().click();
      return;
    }
  }
  throw new Error('the reminder delete confirmation carries no confirm control');
}

async function cancelDeleteReminder(confirm) {
  for (const name of ['Keep', 'Cancel']) {
    const control = confirm.getByRole('button', { name, exact: true });
    if ((await control.count()) > 0) {
      await control.first().click();
      return;
    }
  }
  throw new Error('the reminder delete confirmation carries no cancel control');
}

// --- the unreachable state (surface-api-unreachable-state) ---

function unreachableState(page) {
  return page.locator('main').locator('[data-unreachable="reminders"]').first();
}

async function expectUnreachableState(page) {
  const marker = unreachableState(page);
  await marker.waitFor({ state: 'visible', timeout: WAIT_MS });
  return marker;
}

// Breaks the reminders API from the test's side: the page's requests are
// aborted before they leave the browser — exactly the network failure the
// unreachable state names. `onAbort` records what the test itself stopped, so
// a step can prove the failure happened rather than guess it.
async function breakRemindersReachability(page, onAbort = () => {}) {
  await page.route(REMINDERS_URL, async (route) => {
    onAbort(route.request().url());
    await route.abort('failed');
  });
}

async function restoreRemindersReachability(page) {
  await page.unroute(REMINDERS_URL);
}

// What the surface prints while the fetch failed. The scenario asserts that no
// empty list and no zero total stand in for the record: `lists` counts the
// named list, `rows` its items, and `zeroTotals` every "0"-shaped total or
// "no reminders" line the page carries.
async function reminderSurfacePresence(page) {
  const main = page.locator('main');
  const text = await main.innerText().catch(() => '');
  const zeroTotals = [];
  for (const pattern of [
    /₱\s*0(?:[.,]00)?(?!\d)/g,
    /\b0\s+(?:payment\s+)?reminders?\b/gi,
    /\bno\s+(?:payment\s+)?reminders?\b/gi,
  ]) {
    for (const match of text.matchAll(pattern)) zeroTotals.push(match[0].trim());
  }
  return {
    headings: await main
      .getByRole('heading', { level: 1, name: 'Reminders', exact: true })
      .count(),
    addButtons: await addReminderButton(page).count(),
    lists: await main.getByRole('list', { name: LIST_NAME, exact: true }).count(),
    rows: await reminderRows(page).count(),
    zeroTotals,
  };
}

// The browser's local calendar day in the app's own YYYY-MM-DD form — the day
// the surface's pending-past comparison uses (the Local-Date Rule).
async function localToday(page) {
  return page.evaluate(() => {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  });
}

module.exports = {
  WAIT_MS,
  PATH,
  LIST_NAME,
  HISTORY_NAME,
  FORM_NAME,
  FREQUENCY_LABELS,
  remindersUrl,
  open,
  openOn,
  expectSurface,
  addReminderButton,
  reminderList,
  reminderRows,
  reminderRow,
  expectReminderRow,
  reminderRowText,
  historyTable,
  historyRows,
  expectHistory,
  historyRow,
  historyRowText,
  viewHistory,
  markPaidDialog,
  markPaid,
  reminderForm,
  openAddForm,
  expectFormOpen,
  pickProperty,
  pickLabel,
  pickFrequency,
  fillReminderForm,
  saveReminder,
  cancelForm,
  labelOptionNames,
  lastPaymentSeed,
  lastPaymentSeedText,
  deleteConfirm,
  askDeleteReminder,
  deleteConfirmCopy,
  confirmDeleteReminder,
  cancelDeleteReminder,
  unreachableState,
  expectUnreachableState,
  breakRemindersReachability,
  restoreRemindersReachability,
  reminderSurfacePresence,
  localToday,
};
