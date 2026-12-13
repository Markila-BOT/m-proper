'use strict';

// Page object for the Settings surface: `/settings` inside the signed-in
// shell, carrying the Payment labels manager. Routes, the label list's
// structure, and the create/delete control names live here — the step
// definitions read as intent and hold no selectors.
//
// The contract this file encodes (payment-reminders, web-app):
//   - `main` carries the h1 "Settings" and the section h2 "Payment labels";
//   - the labels print as a `ul` named "Payment labels", one `li` per label,
//     each `li` naming the label and carrying a delete control whose
//     accessible name is `Delete <label name>`;
//   - the create form names its input "Payment label name", its category
//     picker "Expense category" (offering "Unmapped" and the expense
//     categories), and its submit "Add label";
//   - a refused delete prints the API's 409 message in a `role="alert"` and
//     the label stays in the list.
//
// The unreachable label list (the payment-reminders delta's third web-app
// requirement) is not exercised by these three scenarios; its hook belongs
// here when that scenario is implemented.

const { state } = require('../support/harness');

const WAIT_MS = 20_000;
const PATH = '/settings';

function settingsUrl() {
  return new URL(PATH, state.webBaseUrl).toString();
}

// The signed-in Settings surface: the route, then the two headings that carry
// it. A missing route lands on the app's own "Page not found" document, so the
// wait names exactly what is absent instead of an opaque navigation error.
async function open(page) {
  await page.goto(settingsUrl(), { waitUntil: 'networkidle' });
  return expectSurface(page);
}

// The same two headings without navigating: the header control's own proof
// that following it reached the Settings surface.
async function expectSurface(page) {
  await page
    .locator('main')
    .getByRole('heading', { level: 1, name: 'Settings', exact: true })
    .waitFor({ state: 'visible', timeout: WAIT_MS });
  await paymentLabelsHeading(page).waitFor({ state: 'visible', timeout: WAIT_MS });
  return page.locator('main');
}

function paymentLabelsHeading(page) {
  return page
    .locator('main')
    .getByRole('heading', { level: 2, name: 'Payment labels', exact: true });
}

// The label list itself: the `<ul>` whose accessible name is the only one the
// manager owns, so no other list on the page can be mistaken for it.
function labelList(page) {
  return page
    .locator('main')
    .getByRole('list', { name: 'Payment labels', exact: true });
}

function labelRows(page) {
  return labelList(page).getByRole('listitem');
}

// One label's row, found by the name it prints.
function labelRow(page, name) {
  return labelRows(page).filter({ hasText: name });
}

async function expectLabelRow(page, name) {
  const row = labelRow(page, name).first();
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  return row;
}

// The visible text of every label row, in the order the manager prints them.
async function labelNames(page) {
  const texts = await labelRows(page).allInnerTexts();
  return texts
    .map((text) => text.trim())
    .filter((text) => text.length > 0);
}

// The category picker is one control with one accessible name; whether the
// implementation paints it as a native select or as a combobox button, the
// step only names the category to choose.
async function pickCategory(page, category) {
  const picker = page.getByLabel('Expense category', { exact: true });
  await picker.waitFor({ state: 'visible', timeout: WAIT_MS });
  const tag = await picker
    .evaluate((element) => element.tagName.toLowerCase())
    .catch(() => null);
  if (tag === 'select') {
    await picker.selectOption({ label: category });
    return;
  }
  await picker.click();
  await page.getByRole('option', { name: category, exact: true }).click();
}

// Create a label: its name, its (optional) mapped category, then Add. The
// returned row is the manager's own proof that the label landed in the list.
async function createLabel(page, { name, category }) {
  await page.getByLabel('Payment label name', { exact: true }).fill(name);
  if (category !== undefined) await pickCategory(page, category);
  await page.getByRole('button', { name: 'Add label', exact: true }).click();
  return expectLabelRow(page, name);
}

// Ask to delete one label: the row's own control, found by its accessible
// name so a neighbouring label's delete is never pressed.
async function deleteLabel(page, name) {
  const row = await expectLabelRow(page, name);
  await row.getByRole('button', { name: `Delete ${name}`, exact: true }).click();
}

// The refusal the manager prints: the API's own 409 message, in the alert the
// page announces.
async function errorMessage(page) {
  const alert = page.locator('main').getByRole('alert').first();
  await alert.waitFor({ state: 'visible', timeout: WAIT_MS });
  return (await alert.innerText()).trim();
}

// How many of the manager's markers the current document carries. A signed-out
// visitor on the sign-in surface must read zeros on every one of them: the
// route, its section heading, its label list, and its create control.
async function labelManagerPresence(page) {
  const main = page.locator('main');
  return {
    headings: await main
      .getByRole('heading', { level: 1, name: 'Settings', exact: true })
      .count(),
    sections: await main
      .getByRole('heading', { level: 2, name: 'Payment labels', exact: true })
      .count(),
    lists: await main.getByRole('list', { name: 'Payment labels', exact: true }).count(),
    createForms: await page.getByRole('button', { name: 'Add label', exact: true }).count(),
  };
}

module.exports = {
  WAIT_MS,
  PATH,
  settingsUrl,
  open,
  expectSurface,
  paymentLabelsHeading,
  labelList,
  labelRows,
  labelRow,
  expectLabelRow,
  labelNames,
  createLabel,
  deleteLabel,
  errorMessage,
  labelManagerPresence,
};
