'use strict';

// Page object for the add-transaction dialog (web/src/components/
// TransactionForm.tsx): the sheet the shell opens from "+ Add
// transaction". The ids, labels, and roles here are the form's own DOM
// contract; steps say "a new entry" and hold no selectors.
//
// The form mints the line's id before its first request and keeps it
// across a failed attempt, so the caller can observe the POST bodies to
// prove a retry re-sends the same id.

const WAIT_MS = 20_000;

function dialog(page) {
  // The sheet's accessible name; the category and date popovers are also
  // role=dialog, so the name is what tells the form apart from its own
  // popovers (a closed one can remain in the DOM).
  return page.getByRole('dialog', { name: 'Write a line into the ledger' });
}

async function open(page) {
  await page.getByRole('button', { name: '+ Add transaction' }).click();
  await expectOpen(page);
}

async function expectOpen(page) {
  await dialog(page).waitFor({ state: 'visible', timeout: WAIT_MS });
  return dialog(page);
}

async function expectClosed(page) {
  await dialog(page).waitFor({ state: 'detached', timeout: WAIT_MS });
}

function descriptionInput(page) {
  return dialog(page).locator('#transaction-description');
}

function amountInput(page) {
  return dialog(page).locator('#transaction-amount');
}

function dateInput(page) {
  return dialog(page).locator('#transaction-date');
}

function propertyTrigger(page) {
  return dialog(page).locator('#transaction-property');
}

function categoryTrigger(page) {
  return dialog(page).getByRole('combobox', { name: 'Category', exact: true });
}

async function chooseProperty(page, propertyName) {
  await propertyTrigger(page).click();
  const option = page.getByRole('option', { name: propertyName, exact: true });
  await option.waitFor({ state: 'visible', timeout: WAIT_MS });
  await option.click();
}

async function chooseCategory(page, categoryName) {
  // The searchable combobox filters as the hand writes; the pointer then
  // picks the option the filter left.
  await categoryTrigger(page).click();
  const search = page.getByRole('combobox', { name: 'Search categories', exact: true });
  await search.waitFor({ state: 'visible', timeout: WAIT_MS });
  await search.fill(categoryName);
  const option = page.getByRole('option', { name: categoryName, exact: true });
  await option.waitFor({ state: 'visible', timeout: WAIT_MS });
  await option.click();
}

async function chooseType(page, type) {
  // Changing the type clears the category, so the type is chosen first.
  const label = type === 'income' ? 'Income' : 'Expense';
  await dialog(page).getByRole('radio', { name: label, exact: true }).check();
}

// Writes one line into the sheet: type, property, date, description,
// category, amount — the order the form's own state depends on.
async function fill(page, entry) {
  await expectOpen(page);
  await chooseType(page, entry.type || 'income');
  if (entry.propertyName) await chooseProperty(page, entry.propertyName);
  if (entry.date) {
    await dateInput(page).fill(entry.date);
    await dateInput(page).press('Enter');
  }
  await descriptionInput(page).fill(entry.description);
  if (entry.category) await chooseCategory(page, entry.category);
  if (entry.amount !== undefined) await amountInput(page).fill(String(entry.amount));
}

async function submit(page) {
  await dialog(page).getByRole('button', { name: 'Record entry', exact: true }).click();
}

function inlineError(page) {
  return dialog(page).getByRole('alert');
}

async function expectInlineError(page, pattern) {
  const alert = inlineError(page);
  await alert.waitFor({ state: 'visible', timeout: WAIT_MS });
  const message = (await alert.innerText()).trim();
  if (pattern) {
    if (!pattern.test(message)) {
      throw new Error(`the form's inline error did not match ${pattern}: "${message}"`);
    }
  }
  return message;
}

// Every field the sheet holds, read from the controls themselves — the
// committed category and property come from the triggers' state, not from
// a screenshot of the label.
async function values(page) {
  await expectOpen(page);
  return {
    description: await descriptionInput(page).inputValue(),
    amount: await amountInput(page).inputValue(),
    date: await dateInput(page).inputValue(),
    category: await categoryTrigger(page).getAttribute('data-value'),
    categoryLabel: (await categoryTrigger(page).innerText()).trim(),
    property: (await propertyTrigger(page).innerText()).trim(),
    type: (await dialog(page).getByRole('radio', { name: 'Income', exact: true }).isChecked())
      ? 'income'
      : 'expense',
  };
}

module.exports = {
  open,
  expectOpen,
  expectClosed,
  fill,
  submit,
  inlineError,
  expectInlineError,
  values,
  descriptionInput,
  amountInput,
  dateInput,
  propertyTrigger,
  categoryTrigger,
};
