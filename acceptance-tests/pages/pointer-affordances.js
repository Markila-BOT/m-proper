'use strict';

// Page object for the app-wide pointer contract (change:
// pointer-affordances). One enumerator reads a representative enabled
// control per surface — the app header, the ledger's filters and sheet,
// the properties register and its Add Property sheet, and the transaction
// form — and reports the cursor each one computes. The other readers here
// cover the contract's edges: the disabled probe, the description-cell /
// trailing-control boundary, the coarse-pointer tap, and the keyboard focus
// ring.
//
// Every control is reached through the same accessible locator a person
// uses (role + name, or the surface's own data hook); this file is the one
// place that knows the DOM. Steps say "the header actions" and hold no
// selectors.
//
// The component reads this file encodes (web/src/components/*):
//   - AppHeader.tsx: Export CSV and "+ Add transaction" are native buttons.
//   - FilterControls.tsx: Reset filters prints only while a filter is active.
//   - TransactionList.tsx: sort column headers are buttons in `main thead`;
//     the row's trailing cell holds "Delete entry".
//   - PropertiesList.tsx: the register row's trailing cell holds
//     "Delete property".
//   - PropertyModal.tsx: the submit is "Create Property", the checkbox's
//     activating Label is a sibling `<label for="isActive">`, and the type
//     Radix select's options are role=option.
//   - TransactionForm.tsx: the Income/Expense radios are wrapped by their
//     labels, so the label is the radio's ancestor.
//   - ui/date-picker.tsx + ui/calendar.tsx: the two picker triggers are
//     "Open calendar" and "Choose date range"; day buttons carry `data-date`.

const { delay } = require('../support/harness');
const shell = require('./app-shell');
const ledgerView = require('./ledger-view');
const propertiesView = require('./properties-view');
const transactionForm = require('./transaction-form');
const addPropertyModal = require('./add-property-modal');
const datePicker = require('./date-picker');

const WAIT_MS = 20_000;

// The id of every representative control the requirement names. The step
// that asserts the contract proves this whole set was read, so a reader
// can never silently shrink to the surfaces that happen to be easy.
const CONTROLS = {
  headerExport: 'header-export',
  headerAdd: 'header-add-transaction',
  filterReset: 'filter-reset',
  registerDelete: 'register-delete',
  sortHeader: 'ledger-sort-header',
  radioLabel: 'form-radio-label',
  modalSubmit: 'modal-submit',
  calendarDay: 'calendar-day',
  selectOption: 'select-option',
  checkboxLabel: 'checkbox-label',
  rangeTrigger: 'date-picker-range-trigger',
  calendarTrigger: 'date-picker-calendar-trigger',
};

const REQUIRED_CONTROLS = Object.values(CONTROLS);

// A control's computed cursor is the contract's observable: the declared
// value, not the cursor a device paints (design §Testing states the limit).
function cursorOf(locator) {
  return locator.evaluate((el) => getComputedStyle(el).cursor);
}

function headerAddTransaction(page) {
  return page.getByRole('button', { name: '+ Add transaction', exact: true });
}

function sortHeader(page, column) {
  // The sheet's sortable headers are the only buttons in `main thead`; the
  // filters above carry controls whose names can contain a column word.
  return page
    .locator('main thead')
    .getByRole('button', { name: new RegExp(`\\b${column}\\b`, 'i') })
    .first();
}

function resetFilters(page) {
  return page.getByRole('button', { name: 'Reset filters', exact: true });
}

// The label that wraps a radio input: the form's radio labels are the
// click target the contract names (design decision 2).
function radioLabel(locator, label) {
  return locator
    .getByRole('radio', { name: label, exact: true })
    .locator('xpath=ancestor::label[1]');
}

// Reads one representative enabled control on every surface the spec
// names, in one traversal of the signed-in app.
//
// The dialog surfaces are modal, so they are read when their surface is
// open and closed before the next surface is visited. The arrangement
// (`propertyName`) is the row the caller created, because the register's
// delete and the ledger's description cell exist only when a row does.
async function inspectEnabledControls(page, { propertyName } = {}) {
  const readings = [];

  const record = async (id, surface, control, locator) => {
    const target = locator.first();
    await target.waitFor({ state: 'visible', timeout: WAIT_MS });
    readings.push({ id, surface, control, cursor: await cursorOf(target) });
  };

  // --- Overview: the app header's controls ---
  await shell.open(page);
  await record(
    CONTROLS.headerExport,
    'Overview (app header)',
    'header action — Export CSV',
    page.getByRole('button', { name: /^Export CSV/ })
  );
  await record(
    CONTROLS.headerAdd,
    'Overview (app header)',
    'header action — + Add transaction',
    headerAddTransaction(page)
  );

  // --- Transactions: the filter reset, the sort header, the range trigger ---
  await ledgerView.open(page);
  await record(
    CONTROLS.sortHeader,
    'Transactions (ledger)',
    'ledger sort header — Date',
    sortHeader(page, 'Date')
  );
  await record(
    CONTROLS.rangeTrigger,
    'Transactions (ledger filters)',
    'date-picker trigger — Choose date range',
    datePicker.rangeTrigger(page)
  );
  // Reset prints only while a filter is active; a search term is the
  // smallest honest way to make it print, and it is cleared straight after.
  await ledgerView.search(page, 'pointer contract filter');
  try {
    await record(
      CONTROLS.filterReset,
      'Transactions (ledger filters)',
      'filter reset',
      resetFilters(page)
    );
  } finally {
    await ledgerView.clearSearch(page);
  }

  // --- Properties: the register delete, then the Add Property sheet ---
  if (propertyName) {
    await propertiesView.open(page);
    const registerRow = await propertiesView.propertyCard(page, propertyName);
    await record(
      CONTROLS.registerDelete,
      'Properties (register)',
      'register delete — Delete property',
      registerRow.getByRole('button', { name: 'Delete property', exact: true })
    );

    const modal = await addPropertyModal.open(page);
    try {
      await record(
        CONTROLS.modalSubmit,
        'Properties (Add Property modal)',
        'modal submit — Create Property',
        modal.getByRole('button', { name: 'Create Property', exact: true })
      );
      await record(
        CONTROLS.checkboxLabel,
        'Properties (Add Property modal)',
        'checkbox label — Active Property',
        modal.locator('label[for="isActive"]')
      );

      // The Radix select's portal listbox: a real option is only in the DOM
      // while the trigger is open, so it is read here and Escape closes it.
      await modal.getByRole('combobox').click();
      await record(
        CONTROLS.selectOption,
        'Properties (Add Property modal)',
        'select option — Commercial',
        page.getByRole('option', { name: addPropertyModal.TYPE_LABELS.commercial, exact: true })
      );
      await page.keyboard.press('Escape');
      await page.getByRole('listbox').waitFor({ state: 'detached', timeout: WAIT_MS });
    } finally {
      await modal
        .getByRole('button', { name: 'Cancel', exact: true })
        .click()
        .catch(() => {});
      await modal.waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
    }
  }

  // --- The transaction form: the radio label, the calendar day, the trigger ---
  await shell.open(page);
  await transactionForm.open(page);
  const form = await transactionForm.expectOpen(page);
  try {
    await record(
      CONTROLS.radioLabel,
      'transaction form',
      'form radio label — Income',
      radioLabel(form, 'Income')
    );
    await record(
      CONTROLS.calendarTrigger,
      'transaction form',
      'date-picker trigger — Open calendar',
      datePicker.openCalendarTrigger(page)
    );
    await datePicker.openCalendar(page);
    await record(
      CONTROLS.calendarDay,
      'transaction form (calendar)',
      'calendar day',
      datePicker.firstDay(page)
    );
    await page.keyboard.press('Escape');
    await datePicker.expectCalendarClosed(page);
  } finally {
    await form
      .getByRole('button', { name: 'Cancel', exact: true })
      .click()
      .catch(() => {});
    await transactionForm.expectClosed(page).catch(() => {});
  }

  return readings;
}

// --- the non-interactive boundary (design decision 5) ---

// The ledger row's reading column: the description cell is content, not a
// control, so it must keep the reading cursor.
async function descriptionCellCursor(page, description) {
  const row = await ledgerView.entryRow(page, description);
  const cell = row.locator('td').nth(1);
  await cell.waitFor({ state: 'visible', timeout: WAIT_MS });
  return cursorOf(cell);
}

// The same row's trailing actions cell holds the delete control: that edge
// is a control, and the contract's pointer applies to it.
async function trailingDeleteCursor(page, description) {
  const row = await ledgerView.entryRow(page, description);
  const control = row.getByRole('button', { name: 'Delete entry', exact: true });
  // The control is revealed on hover and sits at opacity 0 at rest; it is
  // in the layout (Playwright's visibility ignores opacity), so its
  // computed cursor is readable without moving the pointer onto the row.
  await control.waitFor({ state: 'visible', timeout: WAIT_MS });
  return cursorOf(control);
}

// --- the disabled probe (design decision 3) ---
//
// The probe mutates one real control's `disabled` attribute in the DOM,
// reads its cursor, clicks it, and restores it. The attribute is the only
// mutation, and it is tagged so the restore is exact; the scenario's page
// is closed by the After hook whatever happens, so no app state survives.

const PROBE_ATTRIBUTE = 'data-pointer-probe';

async function disableInDom(locator) {
  return locator.evaluate((el, attribute) => {
    if (!el.disabled) el.setAttribute(attribute, 'was-enabled');
    el.disabled = true;
    return { disabled: el.disabled, cursor: getComputedStyle(el).cursor };
  }, PROBE_ATTRIBUTE);
}

async function restoreInDom(locator) {
  return locator.evaluate((el, attribute) => {
    if (el.getAttribute(attribute) === 'was-enabled') el.disabled = false;
    el.removeAttribute(attribute);
    return el.disabled;
  }, PROBE_ATTRIBUTE);
}

// A disabled button receives no click event at all: dispatching one in the
// page is the DOM-level proof that the control does not activate, whether
// or not the platform also withholds the pointer event.
async function clickInDom(locator) {
  await locator.evaluate((el) => el.click());
}

function addTransactionActions(page) {
  // The action a click would perform: the add-transaction sheet opening.
  return page.getByRole('dialog', { name: 'Write a line into the ledger' }).count();
}

// --- the coarse-pointer tap (design decision 4) ---

function navigationLink(page, label) {
  return page.getByRole('link', { name: label, exact: true }).first();
}

function primaryPointerCanHover(page) {
  return page.evaluate(() => window.matchMedia('(hover: hover)').matches);
}

async function linkColour(page, label) {
  const link = navigationLink(page, label);
  await link.waitFor({ state: 'visible', timeout: WAIT_MS });
  return link.evaluate((el) => getComputedStyle(el).color);
}

// The world's own hover colour, resolved by the browser from the token
// (styles.css: `a:hover { color: var(--color-print) }`). Read through a
// throwaway span so the comparison names the paint value, not a literal.
async function hoverColour(page) {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--color-print)';
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  });
}

// Taps the link, returns by history (no pointer event, so a latched hover
// is not cleared by the return itself), and reads the link's colour again.
async function tapNavigationLinkAndReturn(page, label) {
  const resting = await linkColour(page, label);
  const hover = await hoverColour(page);

  const link = navigationLink(page, label);
  const destination = new URL(await link.getAttribute('href'), page.url()).pathname;
  await link.tap();
  await page.waitForURL((url) => url.pathname === destination, { timeout: WAIT_MS });

  // The still-hovered link right after the tap: diagnostic only, never
  // asserted — the scenario's claim is about the link after the return.
  const afterTap = await linkColour(page, label);

  await page.evaluate(() => window.history.back());
  await page.waitForFunction(
    (path) => window.location.pathname !== path,
    destination,
    { timeout: WAIT_MS }
  );
  await shell.waitForShell(page);

  // The tab's active/inactive colour transition (150ms) is still running
  // right after the return; read once the computed colour has settled. A
  // hover that really latched stops at the hover colour and is then caught
  // by the caller's assertion.
  let afterReturn = await linkColour(page, label);
  for (let settledReads = 0; settledReads < 20; settledReads += 1) {
    await delay(50);
    const next = await linkColour(page, label);
    if (next === afterReturn) break;
    afterReturn = next;
  }
  return { resting, hover, afterTap, afterReturn };
}

// --- the keyboard focus regression ---

async function focusedControl(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || el === document.body) return null;
    const style = getComputedStyle(el);
    return {
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role'),
      name: (el.getAttribute('aria-label') || el.innerText || el.textContent || '')
        .replace(/\s+/g, ' ')
        .trim(),
      focusVisible: el.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      outlineColor: style.outlineColor,
      boxShadow: style.boxShadow,
    };
  });
}

// Reaches a control with the keyboard alone. The document body is not a
// control; a handful of Tabs is allowed so a browser-level focus stop the
// shell does not own cannot be mistaken for "no control is reachable".
async function focusControlByKeyboard(page, { attempts = 3 } = {}) {
  await page.bringToFront();
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await page.keyboard.press('Tab');
    const snapshot = await focusedControl(page);
    if (snapshot) return snapshot;
  }
  throw new Error(
    `pressing Tab ${attempts} time(s) left focus on the document body; no control was reachable by keyboard`
  );
}

// A focus-visible ring is a painted outline or a ring-shadow; an element
// that merely matches :focus-visible without either would be invisible.
function hasVisibleFocusRing(snapshot) {
  const width = Number.parseFloat(snapshot.outlineWidth || '0');
  const paintedOutline =
    snapshot.outlineStyle !== 'none' &&
    Number.isFinite(width) &&
    width > 0 &&
    snapshot.outlineColor !== 'rgba(0, 0, 0, 0)';
  const paintedShadow = Boolean(snapshot.boxShadow) && snapshot.boxShadow !== 'none';
  return paintedOutline || paintedShadow;
}

module.exports = {
  CONTROLS,
  REQUIRED_CONTROLS,
  inspectEnabledControls,
  headerAddTransaction,
  descriptionCellCursor,
  trailingDeleteCursor,
  disableInDom,
  restoreInDom,
  clickInDom,
  addTransactionActions,
  primaryPointerCanHover,
  tapNavigationLinkAndReturn,
  focusControlByKeyboard,
  hasVisibleFocusRing,
};
