'use strict';

// Per-scenario cleanup contracts, shared by the Before/After hooks and the
// suite's own "Smoke rows and stored state are gone after the run" scenario:
// the scenario invokes the very helpers the hooks run, so it proves the
// mechanism the suite actually uses.
//
// Cleanup owns every kind of state a scenario can create:
//   - smoke properties (deleted through the authenticated API),
//   - browser-stored ledger state,
//   - disposable identities (deleted through the Auth admin API).
// The identity path is guarded by support/identities.js: only addresses with
// the disposable prefix can be removed, so the seeded owners are never at
// risk even if a scenario records the wrong object.

const assert = require('node:assert/strict');

const api = require('./api-client');
const identities = require('./identities');
const { state, isProbeName } = require('./harness');
const authState = require('./auth-state');
const ledgerView = require('../pages/ledger-view');
const shell = require('../pages/app-shell');

// Deletes this scenario's recorded smoke rows through the API client so the
// ledger is left as found even when an assertion failed mid-scenario.
//
// Rows are deleted as the owner who holds them: the primary owner's rows go
// through the default (primary) session, a row arranged for the second owner
// carries that owner's subject, and a row created by a disposable landlord
// carries the browser state that landlord signed in with. A cross-owner
// delete would answer 404 and leave the row behind.
async function removeScenarioSmokeRows(world) {
  const attempted = new Set();

  for (const entry of world.createdProperties || []) {
    if (!entry || !entry.id || attempted.has(entry.id)) continue;
    attempted.add(entry.id);
    await api
      .deletePropertyById(entry.id, entry.subject || undefined)
      .catch(() => {});
  }

  for (const id of world.createdPropertyIds || []) {
    if (!id || attempted.has(id)) continue;
    attempted.add(id);
    await api.deletePropertyById(id).catch(() => {});
  }

  world.createdProperties = [];
  world.createdPropertyIds = [];
}

// Deletes this scenario's ledger rows through the API, as the owner who holds
// them, so the shared ledger is left as found even when an assertion failed
// mid-scenario. Two passes, both over the API — never SQL, never storage:
//
//   1. the rows the scenario recorded (a create and its idempotent replay name
//      the same row, so each pair is attempted once);
//   2. a list-and-delete sweep of every probe-stamped row in each owner's
//      ledger, which also catches a row whose create response never arrived.
//
// A 404 on either pass is fine: the row is already gone (the property it hung
// from was deleted, or an earlier pass removed it).
async function removeScenarioTransactions(world) {
  const attempted = new Set();

  const deleteAs = async (id, subject) => {
    if (!id) return;
    const key = `${JSON.stringify(subject || null)}::${id}`;
    if (attempted.has(key)) return;
    attempted.add(key);
    await api.deleteTransactionById(id, subject || undefined).catch(() => {});
  };

  for (const entry of world.createdTransactions || []) {
    if (!entry) continue;
    await deleteAs(entry.id, entry.subject);
  }
  for (const id of world.createdTransactionIds || []) {
    await deleteAs(id, undefined);
  }

  // Sweep every owner whose ledger this scenario touched — the subjects it
  // read or wrote through, plus the owners that hold a recorded row (a row
  // created as the second owner may never have been listed).
  const subjects = [...(world.transactionSubjects || [])];
  const seenKeys = new Set(subjects.map((entry) => entry.key));
  for (const entry of world.createdTransactions || []) {
    if (!entry || !entry.subject) continue;
    const key = entry.subject.identity ? `identity:${entry.subject.identity}` : 'storageState';
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    subjects.push({ key, subject: entry.subject });
  }

  for (const { subject } of subjects) {
    const list = await api.getTransactionsList(subject || undefined).catch(() => null);
    const rows = list && list.body && Array.isArray(list.body.data) ? list.body.data : [];
    for (const row of rows) {
      if (!isProbeName(row.description)) continue;
      await deleteAs(row.id, subject);
    }
  }

  world.createdTransactions = [];
  world.createdTransactionIds = [];
  world.transactionSubjects = [];
}

// Deletes this scenario's payment labels and reminders through the API, as the
// owner who holds them, so the suite's account is left as found even when an
// assertion failed mid-scenario. Two passes, both over the API:
//
//   1. the rows the scenario recorded — reminders first, then labels, because a
//      label still referenced by a reminder refuses deletion (409) by design, and
//      a label the scenario already deleted answers 404 (both are fine);
//   2. a list-and-delete sweep of every run-stamped probe label and reminder in
//      the primary owner's account, which also catches a row whose create
//      response never arrived. Reminders again go first. Labels are per-owner,
//      so the sweep can never touch another landlord's labels; a label named in
//      a scenario ("Realty Tax") is removed by pass 1, and a stranded one is
//      cleared by the next run's arrangement.
//
// A cleanup failure must never mask the scenario's own failure: the whole pass
// reports and swallows, and each delete is best-effort.
async function removeScenarioPaymentRecords(world) {
  const attemptedReminders = new Set();
  const attemptedLabels = new Set();

  const deleteReminder = async (id, subject) => {
    if (!id) return;
    const key = `${JSON.stringify(subject || null)}::${id}`;
    if (attemptedReminders.has(key)) return;
    attemptedReminders.add(key);
    await api.deletePaymentReminderById(id, subject || undefined).catch(() => {});
  };

  const deleteLabel = async (id, subject) => {
    if (!id) return;
    const key = `${JSON.stringify(subject || null)}::${id}`;
    if (attemptedLabels.has(key)) return;
    attemptedLabels.add(key);
    await api.deletePaymentLabelById(id, subject || undefined).catch(() => {});
  };

  try {
    for (const entry of world.createdPaymentReminders || []) {
      if (!entry) continue;
      await deleteReminder(entry.id, entry.subject);
    }
    for (const id of world.createdPaymentReminderIds || []) {
      await deleteReminder(id, undefined);
    }
    for (const entry of world.createdPaymentLabels || []) {
      if (!entry) continue;
      await deleteLabel(entry.id, entry.subject);
    }
    for (const id of world.createdPaymentLabelIds || []) {
      await deleteLabel(id, undefined);
    }

    // The sweep: run-stamped probes in the primary owner's account, reminders
    // before the labels they pin.
    const reminderList = await api.getPaymentRemindersList().catch(() => null);
    const reminderRows =
      reminderList && reminderList.body && Array.isArray(reminderList.body.data)
        ? reminderList.body.data
        : [];
    for (const row of reminderRows) {
      if (isProbeName(row.propertyName) || isProbeName(row.labelName)) {
        await deleteReminder(row.id, undefined);
      }
    }

    const labelList = await api.getPaymentLabelsList().catch(() => null);
    const labelRows =
      labelList && labelList.body && Array.isArray(labelList.body.data) ? labelList.body.data : [];
    for (const row of labelRows) {
      if (isProbeName(row.name)) await deleteLabel(row.id, undefined);
    }
  } catch (error) {
    console.error(`[harness] payment-record cleanup failed: ${error && error.message}`);
  } finally {
    world.createdPaymentLabels = [];
    world.createdPaymentReminders = [];
    world.createdPaymentLabelIds = [];
    world.createdPaymentReminderIds = [];
  }
}

// Stops every second app instance the scenario started, then proves nothing is
// still listening on its port. The outage and config-refusal probes must not
// outlive the scenario even when an assertion failed. second-app is required
// lazily so this module stays free of a load-order dependency on the process
// plumbing.
async function stopScenarioProbeApps(world) {
  const probes = world.probeApps || [];
  world.probeApps = [];
  const results = [];
  const { stopProbeApp } = require('./second-app');
  for (const probe of probes) {
    try {
      results.push({ port: probe.port, stopped: await stopProbeApp(probe) });
    } catch (error) {
      results.push({ port: probe && probe.port, stopped: false, error: error.message });
    }
  }
  return results;
}

// The Before-side sweep: the cached signed-in storage state is cleaned of
// every ledger-state key before the scenario's context is created from it, so
// a scenario never inherits another's rows. A no-op when chromium is missing
// (no context is created then).
function prepareScenarioStorageState() {
  const storageState = authState.getStorageState({
    origin: state.webBaseUrl,
    identity: 'primary',
  });
  return storageState ? ledgerView.clearLedgerStateFromStorageState(storageState) : null;
}

// Clears the browser-stored state the scenarios seeded — every
// `landlord-transactions*` key (the legacy key and the retired per-account
// keys) and the persisted property selection — so nothing a scenario stored
// survives the run. A no-op when this scenario never opened a page. The
// unreachable scenario's route interception is removed with the page itself;
// `restorePropertiesReachability` also lifts it explicitly.
//
// The sweep is the same for every scenario, and it names whatever survives.
// One narrow exemption: the legacy-notice scenarios (and only them) may seed
// the retired key, and they must clear it themselves. The sweep still removes
// and asserts as usual; for an exempt scenario a key found here is also
// reported as the scenario's own contract failure — the scenario said it
// cleared the key, and it did not.
//
// Then it asserts the sweep actually worked: a scenario that leaves a ledger
// key behind fails with the surviving keys named. This is the per-scenario
// proof of the acceptance-suite requirement "Every account ledger is cleared".
async function clearScenarioBrowserState(world) {
  if (!world.page) return { removed: [], remaining: [] };

  // A scenario that never navigated has an about:blank page: no document
  // origin, no localStorage, and nothing a previous scenario could reach.
  if (!/^https?:/i.test(world.page.url())) return { removed: [], remaining: [] };

  // Read before the sweep removes anything. Only the exempt scenarios are
  // held to "you cleared it yourself"; every other scenario is swept
  // silently, exactly as before.
  const keysBeforeSweep = await ledgerView.storedLedgerKeys(world.page).catch(() => []);
  const legacyKeySurvived =
    world.legacyLedgerExempt === true && keysBeforeSweep.includes(ledgerView.STORAGE_KEY);

  const removed = await ledgerView.clearStoredTransactions(world.page).catch(() => []);
  await shell.restorePropertiesReachability(world.page).catch(() => {});

  const remaining = await ledgerView.storedLedgerKeys(world.page).catch((error) => {
    throw new Error(`could not verify the browser's ledger keys after cleanup: ${error.message}`);
  });
  assert.deepStrictEqual(
    remaining,
    [],
    `browser storage still holds ledger key(s) after cleanup: ${remaining.join(', ')} — ` +
      'no landlord-transactions* key or landlord-selected-property entry may survive a scenario'
  );
  if (legacyKeySurvived) {
    throw new Error(
      `the legacy-notice scenario left its own ${ledgerView.STORAGE_KEY} key behind: the ` +
        'exempt scenarios must clear the old key themselves before the sweep runs'
    );
  }
  return { removed, remaining };
}

// Deletes the disposable identities this scenario created. Runs even when the
// scenario failed; failures are reported but never stop the remaining
// deletes (identities.deleteDisposableUsers attempts every account).
async function removeScenarioDisposableUsers(world) {
  const created = world.disposableIdentities || [];
  if (created.length === 0) return { deleted: [], failed: [] };

  const summary = await identities.deleteDisposableUsers(created.slice());
  world.disposableIdentities = [];

  if (summary.failed.length > 0) {
    console.error(
      `[harness] disposable-account cleanup failed for: ` +
        summary.failed.map((entry) => entry.email || '(unknown email)').join(', ')
    );
  }
  return summary;
}

module.exports = {
  prepareScenarioStorageState,
  removeScenarioSmokeRows,
  removeScenarioTransactions,
  removeScenarioPaymentRecords,
  stopScenarioProbeApps,
  clearScenarioBrowserState,
  removeScenarioDisposableUsers,
};
