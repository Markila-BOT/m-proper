'use strict';

// Page object for the Property details/edit dialog (PropertyDetailsDialog.tsx):
// property fields, Units (add, rename, delete with confirmation naming attached
// accounts), and Accounts grouped property-level and per unit (add, edit,
// delete with a scope select). The steps stay intent-level; every selector and
// the response waits for each mutation live here.

const propertiesView = require('./properties-view');

const WAIT_MS = 20_000;
const TYPE_LABELS = {
  residential: 'Residential',
  commercial: 'Commercial',
  lot: 'Lot',
};

function dialog(page) {
  return page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Property details', exact: true }) });
}

function waitForApi(page, { method, pathname }) {
  return page.waitForResponse(
    (response) => {
      if (response.request().method() !== method) return false;
      return pathname(new URL(response.url()).pathname);
    },
    { timeout: WAIT_MS }
  );
}

function isCollection(path) {
  return (pathname) => pathname === path;
}

function isItem(path) {
  return (pathname) => pathname.startsWith(`${path}/`);
}

// Open a property's details from its register row.
async function open(page, propertyName) {
  const card = await propertiesView.propertyCard(page, propertyName);
  await card.getByRole('button', { name: 'Edit property details', exact: true }).click();
  const panel = dialog(page);
  await panel.waitFor({ state: 'visible', timeout: WAIT_MS });
  return panel;
}

// --- property fields ---

async function savePropertyDetails(page, changes) {
  const panel = dialog(page);
  if (changes.name !== undefined) {
    await panel.locator('#property-name').fill(changes.name);
  }
  if (changes.address !== undefined) {
    await panel.locator('#property-address').fill(changes.address);
  }
  if (changes.type !== undefined) {
    await panel.getByRole('combobox', { name: 'Property type' }).click();
    await page
      .getByRole('option', { name: TYPE_LABELS[changes.type], exact: true })
      .click();
  }
  if (changes.isActive !== undefined) {
    await panel.locator('#property-isActive').setChecked(changes.isActive);
  }
  const responsePromise = waitForApi(page, {
    method: 'PATCH',
    pathname: (pathname) => /^\/api\/properties\/[^/]+$/.test(pathname),
  });
  await panel.getByRole('button', { name: 'Save Property', exact: true }).click();
  return responsePromise;
}

// --- units ---

async function addUnit(page, name) {
  const panel = dialog(page);
  await panel.locator('#new-unit-name').fill(name);
  const responsePromise = waitForApi(page, {
    method: 'POST',
    pathname: isCollection('/api/property-units'),
  });
  await panel.getByRole('button', { name: 'Add Unit', exact: true }).click();
  return responsePromise;
}

function unitNameInput(page, name) {
  return dialog(page).locator(`input[aria-label="Unit name for ${name}"]`);
}

async function renameUnit(page, currentName, nextName) {
  const panel = dialog(page);
  await unitNameInput(page, currentName).fill(nextName);
  const responsePromise = waitForApi(page, {
    method: 'PATCH',
    pathname: isItem('/api/property-units'),
  });
  await panel.getByRole('button', { name: `Rename ${currentName}`, exact: true }).click();
  return responsePromise;
}

function unitDeleteConfirm(page, name) {
  return dialog(page).getByRole('group', {
    name: `Delete unit ${name}?`,
    exact: true,
  });
}

// Ask to delete a unit without committing: returns the confirmation panel so
// the step can read the accounts it names before choosing.
async function askDeleteUnit(page, name) {
  const panel = dialog(page);
  await panel.getByRole('button', { name: `Delete unit ${name}`, exact: true }).click();
  const confirm = unitDeleteConfirm(page, name);
  await confirm.waitFor({ state: 'visible', timeout: 10_000 });
  return confirm;
}

async function confirmDeleteUnit(page, name) {
  const confirm = unitDeleteConfirm(page, name);
  const responsePromise = waitForApi(page, {
    method: 'DELETE',
    pathname: isItem('/api/property-units'),
  });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  return responsePromise;
}

async function cancelDeleteUnit(page, name) {
  const confirm = unitDeleteConfirm(page, name);
  await confirm.getByRole('button', { name: 'Keep', exact: true }).click();
  await confirm.waitFor({ state: 'detached', timeout: 10_000 });
}

// --- accounts ---

function accountsSection(page) {
  return dialog(page).locator('section[aria-label="Accounts"]');
}

function propertyLevelAccounts(page) {
  return dialog(page).getByRole('group', {
    name: 'Property-level accounts',
    exact: true,
  });
}

function unitAccounts(page, unitName) {
  return dialog(page).getByRole('group', {
    name: `Accounts for ${unitName}`,
    exact: true,
  });
}

function accountRow(page, scope, label) {
  return scope
    .locator('li')
    .filter({ has: page.getByText(label, { exact: true }) });
}

async function fillAccountForm(page, form, fields) {
  const mapping = [
    ['label', '#account-form-label'],
    ['provider', '#account-form-provider'],
    ['accountNumber', '#account-form-account-number'],
    ['meterNumber', '#account-form-meter-number'],
    ['notes', '#account-form-notes'],
  ];
  for (const [key, selector] of mapping) {
    if (fields[key] === undefined) continue;
    await form.locator(selector).fill(String(fields[key] ?? ''));
  }
  if (fields.scopeUnitName !== undefined) {
    await form.getByRole('combobox', { name: 'Account scope' }).click();
    const optionName =
      fields.scopeUnitName === null ? 'Property level' : fields.scopeUnitName;
    await page.getByRole('option', { name: optionName, exact: true }).click();
  }
}

async function addAccount(page, fields) {
  const panel = dialog(page);
  await panel.getByRole('button', { name: 'Add Account', exact: true }).click();
  const form = panel.locator('form[aria-label="Add account"]');
  await form.waitFor({ state: 'visible', timeout: 10_000 });
  await fillAccountForm(page, form, fields);
  const responsePromise = waitForApi(page, {
    method: 'POST',
    pathname: isCollection('/api/property-accounts'),
  });
  await form.getByRole('button', { name: 'Add Account', exact: true }).click();
  await responsePromise;
  await form.waitFor({ state: 'detached', timeout: WAIT_MS });
}

async function editAccount(page, currentLabel, changes) {
  const panel = dialog(page);
  await panel
    .getByRole('button', { name: `Edit account ${currentLabel}`, exact: true })
    .click();
  const form = panel.locator('form[aria-label="Edit account"]');
  await form.waitFor({ state: 'visible', timeout: 10_000 });
  await fillAccountForm(page, form, changes);
  const responsePromise = waitForApi(page, {
    method: 'PATCH',
    pathname: isItem('/api/property-accounts'),
  });
  await form.getByRole('button', { name: 'Save Account', exact: true }).click();
  await responsePromise;
  await form.waitFor({ state: 'detached', timeout: WAIT_MS });
}

async function deleteAccount(page, label) {
  const panel = dialog(page);
  const responsePromise = waitForApi(page, {
    method: 'DELETE',
    pathname: isItem('/api/property-accounts'),
  });
  await panel
    .getByRole('button', { name: `Delete account ${label}`, exact: true })
    .click();
  await responsePromise;
}

// --- lessees ---

const LESSEES_ROUTE_PATTERN = /\/api\/property-lessees(\?.*)?$/;

function lesseesSection(page) {
  return dialog(page).locator('section[aria-label="Lessees"]');
}

function propertyLevelLessees(page) {
  return dialog(page).getByRole('group', {
    name: 'Property-level lessees',
    exact: true,
  });
}

function unitLessees(page, unitName) {
  return dialog(page).getByRole('group', {
    name: `Lessees for ${unitName}`,
    exact: true,
  });
}

function currentLesseesList(scope) {
  return scope.locator('ul[aria-label^="Current lessees for"]');
}

function leaseHistoryList(scope) {
  return scope.locator('ul[aria-label^="Lease history for"]');
}

function noCurrentLesseeCopy(scope) {
  return scope.getByText('No current lessee.', { exact: true });
}

function lesseeRow(page, scope, fullName) {
  return scope
    .locator('li')
    .filter({ has: page.getByText(fullName, { exact: true }) });
}

async function fillLesseeForm(page, form, fields) {
  const mapping = [
    ['fullName', '#lessee-form-full-name'],
    ['idType', '#lessee-form-id-type'],
    ['idNumber', '#lessee-form-id-number'],
    ['contactNumber', '#lessee-form-contact-number'],
    ['previousAddress', '#lessee-form-previous-address'],
    ['leaseStart', '#lessee-form-lease-start'],
    ['leaseEnd', '#lessee-form-lease-end'],
  ];
  for (const [key, selector] of mapping) {
    if (fields[key] === undefined) continue;
    await form.locator(selector).fill(String(fields[key] ?? ''));
  }
  if (fields.scopeUnitName !== undefined) {
    await form.getByRole('combobox', { name: 'Lessee scope' }).click();
    const optionName =
      fields.scopeUnitName === null ? 'Property level' : fields.scopeUnitName;
    await page.getByRole('option', { name: optionName, exact: true }).click();
  }
}

async function addLessee(page, fields) {
  const section = lesseesSection(page);
  await section.getByRole('button', { name: 'Add Lessee', exact: true }).click();
  const form = dialog(page).locator('form[aria-label="Add lessee"]');
  await form.waitFor({ state: 'visible', timeout: 10_000 });
  await fillLesseeForm(page, form, fields);
  const responsePromise = waitForApi(page, {
    method: 'POST',
    pathname: isCollection('/api/property-lessees'),
  });
  await form.getByRole('button', { name: 'Add Lessee', exact: true }).click();
  const response = await responsePromise;
  await form.waitFor({ state: 'detached', timeout: WAIT_MS });
  return response;
}

async function editLessee(page, currentFullName, changes) {
  const panel = dialog(page);
  await panel
    .getByRole('button', { name: `Edit lessee ${currentFullName}`, exact: true })
    .click();
  const form = panel.locator('form[aria-label="Edit lessee"]');
  await form.waitFor({ state: 'visible', timeout: 10_000 });
  await fillLesseeForm(page, form, changes);
  const responsePromise = waitForApi(page, {
    method: 'PATCH',
    pathname: isItem('/api/property-lessees'),
  });
  await form.getByRole('button', { name: 'Save Lessee', exact: true }).click();
  const response = await responsePromise;
  await form.waitFor({ state: 'detached', timeout: WAIT_MS });
  return response;
}

async function deleteLessee(page, fullName) {
  const panel = dialog(page);
  const responsePromise = waitForApi(page, {
    method: 'DELETE',
    pathname: isItem('/api/property-lessees'),
  });
  await panel
    .getByRole('button', { name: `Delete lessee ${fullName}`, exact: true })
    .click();
  return responsePromise;
}

async function breakLesseesReachability(page, onAbort = () => {}) {
  await page.route(LESSEES_ROUTE_PATTERN, async (route) => {
    onAbort(route.request().url());
    await route.abort('failed');
  });
}

async function restoreLesseesReachability(page) {
  await page.unroute(LESSEES_ROUTE_PATTERN);
}

async function expectUnreachableLesseesState(page) {
  const state = lesseesSection(page).locator('[data-unreachable="lessees"]');
  await state.waitFor({ state: 'visible', timeout: WAIT_MS });
  return state;
}

module.exports = {
  WAIT_MS,
  dialog,
  open,
  savePropertyDetails,
  addUnit,
  unitNameInput,
  renameUnit,
  unitDeleteConfirm,
  askDeleteUnit,
  confirmDeleteUnit,
  cancelDeleteUnit,
  accountsSection,
  propertyLevelAccounts,
  unitAccounts,
  accountRow,
  addAccount,
  editAccount,
  deleteAccount,
  lesseesSection,
  propertyLevelLessees,
  unitLessees,
  currentLesseesList,
  leaseHistoryList,
  noCurrentLesseeCopy,
  lesseeRow,
  addLessee,
  editLessee,
  deleteLessee,
  breakLesseesReachability,
  restoreLesseesReachability,
  expectUnreachableLesseesState,
};
