'use strict';

// Page object for the Properties view: the ruled register (one line per
// property, web/src/components/PropertiesList.tsx) and the per-property
// delete flow — the trailing-cell delete control, then the inline stamp
// confirm (Delete / Keep) that appears on the same register line.
//
// Critique round two replaced the card grid with the register: each
// property is one ruled table row whose h2 names it, and the destructive
// confirm prints the stamp question with a stamp-ground Delete. This file
// is the one place that knows the row shape.

const shell = require('./app-shell');

const WAIT_MS = 20_000;

async function open(page) {
  await shell.openTab(page, 'properties');
  // Scope to main: the sidebar carries a "Properties" heading too.
  await page
    .locator('main')
    .getByRole('heading', { name: 'Properties', exact: true })
    .waitFor({ state: 'visible', timeout: WAIT_MS });
}

// Each property renders as one register line — a table row whose h2
// heading names it. Scope to main so the sidebar's property entries never
// match.
async function propertyCard(page, name) {
  return page
    .locator('main')
    .getByRole('heading', { name, exact: true })
    .locator('xpath=ancestor::tr[1]');
}

async function expectProperty(page, name) {
  const card = await propertyCard(page, name);
  await card.waitFor({ state: 'visible', timeout: WAIT_MS });
  return card;
}

async function expectPropertyAbsent(page, name) {
  const card = await propertyCard(page, name);
  await card.waitFor({ state: 'detached', timeout: WAIT_MS });
}

async function propertyNames(page) {
  // The Properties view names every register line with a level-2 heading.
  const titles = await page.locator('main').getByRole('heading', { level: 2 }).allTextContents();
  return titles.map((title) => title.trim()).filter((title) => title.length > 0);
}

function propertyDeleteConfirm(page, name) {
  // The inline stamp cluster the register line opens: question, Delete,
  // Keep, and — since server-transactions — the ledger loss it names.
  return page
    .locator('main')
    .getByRole('heading', { name, exact: true })
    .locator('xpath=ancestor::tr[1]')
    .getByRole('group', { name: 'Delete this property?' });
}

// Ask to delete without committing: the row's control opens the confirm
// cluster and the caller reads what it says before choosing.
async function askDeleteProperty(page, name) {
  const card = await propertyCard(page, name);
  await card.getByRole('button', { name: 'Delete property' }).click();
  const confirm = propertyDeleteConfirm(page, name);
  await confirm.waitFor({ state: 'visible', timeout: 5000 });
  return confirm;
}

// What the opened confirm says — the loss named before the operator chooses.
// The ledger count and, since payment-reminders, the payment reminders and
// their history print here; the scenario reads the copy rather than assuming
// a sentence, so the wording stays the app's own.
async function confirmationCopy(confirm) {
  return (await confirm.innerText()).trim();
}

async function cancelPropertyDelete(page, name) {
  await propertyDeleteConfirm(page, name)
    .getByRole('button', { name: 'Keep', exact: true })
    .click();
}

async function deleteProperty(page, name) {
  // The trailing-cell delete control, then the inline stamp confirm that
  // appears on the same register line while the delete is in flight.
  const card = await propertyCard(page, name);
  await card.getByRole('button', { name: 'Delete property' }).click();
  const confirm = card.getByRole('button', { name: 'Delete', exact: true });
  await confirm.waitFor({ state: 'visible', timeout: 5000 });
  await confirm.click();
  // The list refetches and the register line disappears.
  await card.waitFor({ state: 'detached', timeout: WAIT_MS });
}

// --- the due reading (property-due-status) ---

// The due cell is the same row's accessible group. Its accessible name
// carries the full reading (day/label or Delayed count), while its visible
// text is the line an operator reads; the icon inside is decorative.
const DUE_REMINDERS_URL = /\/api\/payment-reminders(?:\/|$|\?)/;

function dueCell(page, name) {
  return page
    .locator('main')
    .getByRole('heading', { name, exact: true })
    .locator('xpath=ancestor::tr[1]')
    .getByRole('group')
    .first();
}

async function readDueCell(cell) {
  const text = (await cell.innerText()).trim();
  const accessibleLabel = ((await cell.getAttribute('aria-label')) || '').trim();
  const icons = cell.locator('svg');
  const iconCount = await icons.count();
  const iconAriaHidden = [];
  for (let index = 0; index < iconCount; index += 1) {
    iconAriaHidden.push(await icons.nth(index).getAttribute('aria-hidden'));
  }
  return { text, accessibleLabel, iconCount, iconAriaHidden };
}

async function dueReading(page, name, { timeout = WAIT_MS } = {}) {
  const cell = dueCell(page, name);
  await cell.waitFor({ state: 'visible', timeout });
  return readDueCell(cell);
}

// Every register line's due reading, in the table's order. Used by the
// loading and unavailable scenarios, which speak about every property's cell
// rather than only the arranged probe.
async function dueReadings(page) {
  const rows = page.locator('main table tbody tr');
  const count = await rows.count();
  const readings = [];
  for (let index = 0; index < count; index += 1) {
    const row = rows.nth(index);
    const heading = row.locator('h2').first();
    if ((await heading.count()) === 0) continue;
    const propertyName = (await heading.innerText()).trim();
    const cell = row.getByRole('group').first();
    if ((await cell.count()) === 0) continue;
    const reading = await readDueCell(cell);
    readings.push({ propertyName, ...reading });
  }
  return readings;
}

// Holds the reminders fetch open so the loading state can be observed while
// the schedule is genuinely still unknown. The returned function lifts the
// hold and removes the route; page close also lifts it so a failed scenario
// cannot leave a handler waiting.
async function holdRemindersReachability(page, onHold = () => {}) {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    release();
  };
  const handler = async (route) => {
    onHold(route.request().url());
    await gate;
    await route.continue().catch(() => {});
  };
  await page.route(DUE_REMINDERS_URL, handler);
  page.once('close', releaseOnce);
  return async () => {
    await page.unroute(DUE_REMINDERS_URL, handler).catch(() => {});
    releaseOnce();
  };
}

// --- the shared unreachable state (surface-api-unreachable-state) ---

async function expectUnreachableRegisterState(page) {
  // The register's mount of the shared state: on the Properties route the
  // register is the only state carrier inside main (the totals strip
  // lives on the other routes), so the marker there is the register's.
  const state = page.locator('main').locator('[data-unreachable="properties"]');
  await state.waitFor({ state: 'visible', timeout: WAIT_MS });
  return state;
}

module.exports = {
  open,
  propertyCard,
  expectProperty,
  expectPropertyAbsent,
  propertyNames,
  deleteProperty,
  askDeleteProperty,
  cancelPropertyDelete,
  propertyDeleteConfirm,
  confirmationCopy,
  dueCell,
  dueReading,
  dueReadings,
  holdRemindersReachability,
  expectUnreachableRegisterState,
};
