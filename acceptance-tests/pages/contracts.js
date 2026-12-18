'use strict';

// Page object for the Contracts surface: `/contracts` inside the signed-in
// shell, the Rental contract form (target selector, Lessor, repeatable Lessees,
// term and rent), its inline validation, and the PDF download control.
//
// The contract this file encodes (rental-contract-generation, web-app):
//   - `main` carries the h1 "Contracts" and the region heading "Rental contract";
//   - the form is named "Rental contract" by aria-labelledby and holds the
//     Radix select trigger `#contract-target` (a combobox named "Property or
//     unit"), labelled party and term inputs, and the "Download PDF" button;
//   - each Lessee is a role=group named "Lessee N" with its own fields and a
//     "Remove Lessee N" control (disabled for the last remaining row);
//   - field errors are `p[id$="-error"]` elements inside the form, associated
//     with their inputs through aria-describedby/aria-invalid;
//   - the unreachable properties state mounts `[data-unreachable="properties"]`
//     inside main instead of the form, never the "No properties yet." empty copy;
//   - generation downloads through an anchor with `download` and a PDF blob;
//     no contract data is persisted to browser storage.

const fs = require('node:fs');
const path = require('node:path');

const { state, waitFor } = require('../support/harness');

const WAIT_MS = 20_000;
const PATH = '/contracts';
const TARGET_PLACEHOLDER = 'Select a property or unit';
const DOWNLOAD_DIR = path.join(__dirname, '..', '.extracted', 'downloads');
const LESSEES_ROUTE_PATTERN = /\/api\/property-lessees(\?.*)?$/;
let downloadCounter = 0;

const TARGET_FIELD_ID = 'contract-target';
const FIELD_IDS = {
  target: TARGET_FIELD_ID,
  contractAddress: 'contract-address',
  'lessor.name': 'contract-lessor-name',
  'lessor.idType': 'contract-lessor-id-type',
  'lessor.idNumber': 'contract-lessor-id-number',
  yearFrom: 'contract-year-from',
  yearTo: 'contract-year-to',
  startMonth: 'contract-start-month',
  endMonth: 'contract-end-month',
  monthlyRentalAmount: 'contract-monthly-rental-amount',
  arrearsInterestPercent: 'contract-arrears-interest-percent',
  escalationPercent: 'contract-escalation-percent',
  attorneyFeePercent: 'contract-attorney-fee-percent',
};

function contractsUrl(baseUrl = state.webBaseUrl) {
  return new URL(PATH, baseUrl).toString();
}

function main(page) {
  return page.locator('main');
}

async function open(page) {
  await page.goto(contractsUrl(), { waitUntil: 'networkidle' });
  return expectSurface(page);
}

async function expectSurface(page) {
  await main(page)
    .getByRole('heading', { level: 1, name: 'Contracts', exact: true })
    .waitFor({ state: 'visible', timeout: WAIT_MS });
  return main(page);
}

function contractForm(page) {
  return main(page).getByRole('form', { name: 'Rental contract', exact: true });
}

async function expectFormVisible(page) {
  const form = contractForm(page);
  await form.waitFor({ state: 'visible', timeout: WAIT_MS });
  await targetSelect(page).waitFor({ state: 'visible', timeout: WAIT_MS });
  return form;
}

function targetOptionLabel(propertyName, unitName = null) {
  return `${propertyName} \u2014 ${unitName ?? 'Whole property'}`;
}

function targetSelect(page) {
  return contractForm(page).getByRole('combobox', {
    name: 'Property or unit',
    exact: true,
  });
}

async function targetOptions(page) {
  const select = targetSelect(page);
  await select.click();
  const optionLocator = page.getByRole('option');
  await optionLocator.first().waitFor({ state: 'visible', timeout: WAIT_MS });
  const texts = (await optionLocator.allInnerTexts())
    .map((text) => text.trim())
    .filter((text) => text.length > 0);
  await page.keyboard.press('Escape');
  await optionLocator
    .first()
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {});
  return texts;
}

async function selectedTargetText(page) {
  return (await targetSelect(page).innerText()).trim();
}

async function selectTarget(page, label) {
  const select = targetSelect(page);
  await select.click();
  const option = page.getByRole('option', { name: label, exact: true });
  await option.waitFor({ state: 'visible', timeout: WAIT_MS });
  await option.click();
  await waitFor(
    async () => (await selectedTargetText(page)) === label,
    {
      timeoutMs: WAIT_MS,
      intervalMs: 50,
      label: `the contract target selector to read "${label}"`,
    }
  );
  return selectedTargetText(page);
}

// --- party fields ---

function partyInput(form, prefix, field) {
  const suffix =
    field === 'idType' ? 'id-type' : field === 'idNumber' ? 'id-number' : 'name';
  return form.locator(`#${prefix}-${suffix}`);
}

async function fillLessor(page, party) {
  const form = contractForm(page);
  for (const field of ['name', 'idType', 'idNumber']) {
    if (party[field] === undefined) continue;
    await partyInput(form, 'contract-lessor', field).fill(String(party[field]));
  }
}

function lesseesSection(page) {
  return contractForm(page).locator(
    'section[aria-labelledby="contract-lessees-heading"]'
  );
}

function savedLesseesNotice(page) {
  return contractForm(page)
    .getByRole('status')
    .filter({ hasText: /saved lessees could not be loaded/i });
}

async function waitForSavedLesseesNotice(page) {
  const notice = savedLesseesNotice(page);
  await notice.waitFor({ state: 'visible', timeout: WAIT_MS });
  return (await notice.innerText()).trim();
}

function lesseeRows(page) {
  return contractForm(page).locator('[role="group"][aria-label^="Lessee "]');
}

async function lesseeRowCount(page) {
  return lesseeRows(page).count();
}

function lesseeRow(page, index) {
  return contractForm(page).locator(
    `[role="group"][aria-label="Lessee ${index + 1}"]`
  );
}

async function fillLessee(page, index, party) {
  const group = lesseeRow(page, index);
  for (const field of ['name', 'idType', 'idNumber']) {
    if (party[field] === undefined) continue;
    await partyInput(group, `contract-lessee-${index}`, field).fill(
      String(party[field])
    );
  }
}

async function addLessee(page) {
  const before = await lesseeRowCount(page);
  await contractForm(page)
    .getByRole('button', { name: 'Add Lessee', exact: true })
    .click();
  await waitFor(async () => (await lesseeRowCount(page)) === before + 1, {
    timeoutMs: WAIT_MS,
    intervalMs: 50,
    label: 'the form to add a Lessee row',
  });
}

function removeLesseeButton(page, index) {
  return contractForm(page).getByRole('button', {
    name: `Remove Lessee ${index + 1}`,
    exact: true,
  });
}

async function removeLessee(page, index) {
  const before = await lesseeRowCount(page);
  await removeLesseeButton(page, index).click();
  await waitFor(async () => (await lesseeRowCount(page)) === before - 1, {
    timeoutMs: WAIT_MS,
    intervalMs: 50,
    label: 'the form to remove a Lessee row',
  });
}

async function lesseeFieldIds(page, index) {
  return lesseeRow(page, index)
    .locator('input')
    .evaluateAll((inputs) => inputs.map((input) => input.id));
}

async function formInputValues(page) {
  return contractForm(page)
    .locator('input')
    .evaluateAll((inputs) => inputs.map((input) => input.value));
}

// --- contract address, term, rent, and percentages ---

async function fillContractAddress(page, value) {
  await contractForm(page)
    .locator('#contract-address')
    .fill(String(value));
}

async function fillTerm(page, values) {
  const form = contractForm(page);
  const ids = {
    yearFrom: '#contract-year-from',
    yearTo: '#contract-year-to',
    startMonth: '#contract-start-month',
    endMonth: '#contract-end-month',
    monthlyRentalAmount: '#contract-monthly-rental-amount',
  };
  for (const key of Object.keys(ids)) {
    if (values[key] === undefined) continue;
    await form.locator(ids[key]).fill(String(values[key]));
  }
}

async function fillPercentages(page, values) {
  const form = contractForm(page);
  const ids = {
    arrearsInterestPercent: '#contract-arrears-interest-percent',
    escalationPercent: '#contract-escalation-percent',
    attorneyFeePercent: '#contract-attorney-fee-percent',
  };
  for (const key of Object.keys(ids)) {
    if (values[key] === undefined) continue;
    await form.locator(ids[key]).fill(String(values[key]));
  }
}

// --- form values and validation errors ---

function lesseeFieldParts(field) {
  const match = /^lessees\.(\d+)\.(name|idType|idNumber)$/.exec(field);
  if (match === null) return null;
  return { index: match[1], field: match[2] };
}

function controlIdForField(field) {
  const lessee = lesseeFieldParts(field);
  if (lessee !== null) {
    const suffix =
      lessee.field === 'idType'
        ? 'id-type'
        : lessee.field === 'idNumber'
          ? 'id-number'
          : 'name';
    return `contract-lessee-${lessee.index}-${suffix}`;
  }
  const id = FIELD_IDS[field];
  if (id === undefined) throw new Error(`Unknown contract field: ${field}`);
  return id;
}

function errorIdForField(field) {
  const lessee = lesseeFieldParts(field);
  if (lessee !== null) {
    const suffix =
      lessee.field === 'idType'
        ? 'id-type'
        : lessee.field === 'idNumber'
          ? 'id-number'
          : 'name';
    return `contract-lessee-${lessee.index}-${suffix}-error`;
  }
  const id = FIELD_IDS[field];
  if (id === undefined) throw new Error(`Unknown contract field: ${field}`);
  return `${id}-error`;
}

function fieldError(page, field) {
  return contractForm(page).locator(`[id="${errorIdForField(field)}"]`);
}

function fieldControl(page, field) {
  return contractForm(page).locator(`[id="${controlIdForField(field)}"]`);
}

async function fieldInvalid(page, field) {
  return fieldControl(page, field).getAttribute('aria-invalid');
}

async function waitForFieldError(page, field, pattern = null) {
  const error = fieldError(page, field);
  if (pattern !== null) {
    await waitFor(
      async () => {
        try {
          if ((await error.count()) === 0) return false;
          const text = (await error.innerText()).trim();
          return pattern.test(text);
        } catch {
          return false;
        }
      },
      {
        timeoutMs: WAIT_MS,
        intervalMs: 50,
        label: `the form to name the invalid ${field} field matching ${pattern}`,
      }
    );
  } else {
    await error.waitFor({ state: 'visible', timeout: WAIT_MS });
  }
  return (await error.innerText()).trim();
}

async function fieldErrorText(page, field) {
  const error = fieldError(page, field);
  if ((await error.count()) === 0) return null;
  try {
    return (await error.innerText()).trim();
  } catch {
    return null;
  }
}

async function fieldErrors(page) {
  const locator = contractForm(page).locator('p[id$="-error"]');
  const count = await locator.count();
  const errors = [];
  for (let index = 0; index < count; index += 1) {
    const item = locator.nth(index);
    errors.push({
      id: await item.getAttribute('id'),
      text: (await item.innerText()).trim(),
    });
  }
  return errors;
}

async function waitForNoFieldErrors(page) {
  await waitFor(
    async () =>
      (await contractForm(page).locator('p[id$="-error"]').count()) === 0,
    {
      timeoutMs: WAIT_MS,
      intervalMs: 50,
      label: 'the form to clear its validation errors',
    }
  );
}

async function formValues(page) {
  const form = contractForm(page);
  const count = await lesseeRowCount(page);
  const lessees = [];
  for (let index = 0; index < count; index += 1) {
    const group = lesseeRow(page, index);
    lessees.push({
      name: await partyInput(group, `contract-lessee-${index}`, 'name').inputValue(),
      idType: await partyInput(group, `contract-lessee-${index}`, 'idType').inputValue(),
      idNumber: await partyInput(
        group,
        `contract-lessee-${index}`,
        'idNumber'
      ).inputValue(),
    });
  }
  return {
    target: await selectedTargetText(page),
    contractAddress: await form.locator('#contract-address').inputValue(),
    lessor: {
      name: await partyInput(form, 'contract-lessor', 'name').inputValue(),
      idType: await partyInput(form, 'contract-lessor', 'idType').inputValue(),
      idNumber: await partyInput(form, 'contract-lessor', 'idNumber').inputValue(),
    },
    lessees,
    yearFrom: await form.locator('#contract-year-from').inputValue(),
    yearTo: await form.locator('#contract-year-to').inputValue(),
    startMonth: await form.locator('#contract-start-month').inputValue(),
    endMonth: await form.locator('#contract-end-month').inputValue(),
    monthlyRentalAmount: await form
      .locator('#contract-monthly-rental-amount')
      .inputValue(),
    arrearsInterestPercent: await form
      .locator('#contract-arrears-interest-percent')
      .inputValue(),
    escalationPercent: await form
      .locator('#contract-escalation-percent')
      .inputValue(),
    attorneyFeePercent: await form
      .locator('#contract-attorney-fee-percent')
      .inputValue(),
  };
}

// --- download ---

function downloadButton(page) {
  return contractForm(page).getByRole('button', {
    name: 'Download PDF',
    exact: true,
  });
}

async function clickDownload(page) {
  await downloadButton(page).waitFor({ state: 'visible', timeout: WAIT_MS });
  await downloadButton(page).click();
}

async function saveDownload(download) {
  const failure = await download.failure();
  if (failure) {
    throw new Error(`the contract download failed: ${failure}`);
  }
  const filename = download.suggestedFilename();
  const downloadedPath = await download.path();
  if (!downloadedPath) {
    throw new Error(`the contract download "${filename}" produced no file`);
  }
  const bytes = fs.readFileSync(downloadedPath);
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  downloadCounter += 1;
  const copyPath = path.join(
    DOWNLOAD_DIR,
    `${Date.now()}-${downloadCounter}-${filename}`
  );
  fs.writeFileSync(copyPath, bytes);
  return { filename, bytes, size: bytes.length, path: copyPath };
}

async function waitForDownloadAck(page) {
  await contractForm(page)
    .getByRole('status')
    .filter({ hasText: 'Contract downloaded.' })
    .waitFor({ state: 'visible', timeout: WAIT_MS });
}

async function clickDownloadAndCapture(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: WAIT_MS * 2 }),
    clickDownload(page),
  ]);
  const saved = await saveDownload(download);
  await waitForDownloadAck(page);
  return saved;
}

// --- surface states and diagnostics ---

async function expectUnreachableState(page) {
  const marker = main(page).locator('[data-unreachable="properties"]').first();
  await marker.waitFor({ state: 'visible', timeout: WAIT_MS });
  return marker;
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

async function mainText(page) {
  return (await main(page).innerText()).trim();
}

async function formPresence(page) {
  return page.evaluate(() => {
    const headings = Array.from(document.querySelectorAll('h1')).filter(
      (heading) => (heading.textContent || '').trim() === 'Contracts'
    ).length;
    return {
      forms: document.querySelectorAll(
        'form[aria-labelledby="rental-contract-heading"]'
      ).length,
      target: document.querySelectorAll('#contract-target').length,
      lessorName: document.querySelectorAll('#contract-lessor-name').length,
      headings,
    };
  });
}

async function storageSnapshot(page) {
  return page.evaluate(() => {
    const dump = (storage) => {
      const entries = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key !== null) {
          entries.push({ key, value: storage.getItem(key) || '' });
        }
      }
      return entries;
    };
    return {
      local: dump(window.localStorage),
      session: dump(window.sessionStorage),
    };
  });
}

function watchActivity(page) {
  const sink = {
    requests: [],
    consoleMessages: [],
    pageErrors: [],
    dialogs: [],
    downloads: [],
  };

  page.on('request', (request) => {
    let postData = '';
    try {
      postData = request.postData() || '';
    } catch {
      postData = '';
    }
    sink.requests.push({
      method: request.method(),
      url: request.url(),
      postData,
      resourceType: request.resourceType(),
    });
  });
  page.on('console', (message) => {
    sink.consoleMessages.push({
      type: message.type(),
      text: message.text(),
    });
  });
  page.on('pageerror', (error) => {
    sink.pageErrors.push(error && error.message ? error.message : String(error));
  });
  page.on('dialog', async (dialog) => {
    sink.dialogs.push({ type: dialog.type(), message: dialog.message() });
    await dialog.dismiss().catch(() => {});
  });
  page.on('download', (download) => {
    sink.downloads.push(download);
  });

  return sink;
}

module.exports = {
  WAIT_MS,
  PATH,
  TARGET_PLACEHOLDER,
  contractsUrl,
  main,
  open,
  expectSurface,
  contractForm,
  expectFormVisible,
  targetOptionLabel,
  targetSelect,
  targetOptions,
  selectedTargetText,
  selectTarget,
  fillLessor,
  lesseesSection,
  savedLesseesNotice,
  waitForSavedLesseesNotice,
  lesseeRows,
  lesseeRowCount,
  lesseeRow,
  fillLessee,
  addLessee,
  removeLesseeButton,
  removeLessee,
  lesseeFieldIds,
  formInputValues,
  fillContractAddress,
  fillTerm,
  fillPercentages,
  fieldError,
  fieldControl,
  fieldInvalid,
  waitForFieldError,
  fieldErrorText,
  fieldErrors,
  waitForNoFieldErrors,
  formValues,
  downloadButton,
  clickDownload,
  clickDownloadAndCapture,
  waitForDownloadAck,
  expectUnreachableState,
  breakLesseesReachability,
  restoreLesseesReachability,
  mainText,
  formPresence,
  storageSnapshot,
  watchActivity,
};
