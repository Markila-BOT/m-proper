'use strict';

// Step definitions for the web-app capability. The effective spec is the
// redesign-ledger-passbook delta: seven scenarios describe current behavior
// and drive the live web app through Playwright page objects. The two
// ledger scenarios (running balance, column sorting) stayed red — naming
// the missing feature — until that change landed; they now run green
// against the passbook ledger, and deleting, skipping or weakening them
// is not an option.
//
// The critique refinement pass (tasks 6.1–6.8) re-anchored the sort
// scenario's final step to the new chronology truth: the ledger opens
// date-ascending, so one Date click displays newest-first and the rail
// freezes to the book's printed accumulation (caveat line visible). The
// step text is unchanged; the rail is still asserted to work after a
// sort — it now works by auditing the book's order instead of the sort's.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const { state, waitFor, probeTcpPort } = require('../support/harness');
const { assertTransactionRow } = require('../support/api-shapes');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const propertiesView = require('../pages/properties-view');
const addPropertyModal = require('../pages/add-property-modal');
const ledgerView = require('../pages/ledger-view');
const transactionForm = require('../pages/transaction-form');
const signInPage = require('../pages/sign-in');
const authState = require('../support/auth-state');
const authTokens = require('../support/auth-tokens');
const identities = require('../support/identities');
const api = require('../support/api-client');
const { startAppWithUnreachableJwks, stopProbeApp } = require('../support/second-app');
const webBundle = require('../support/web-bundle');

// --- View properties from API ---
//
// The scenario asserts the application displays what the API returns. It
// must not assert the operator's own ledger rows: their names are the
// operator's data, not the app's contract, and they change (this suite once
// hardcoded four and failed when the operator's ledger shrank to one).

Given('the user opens the application with the properties API available', async function () {
  const health = await this.checkApiHealth();
  assert.strictEqual(health.status, 200, `expected the running app's /api/health to answer 200, got ${health.status}`);
  assert.strictEqual(
    health.body && health.body.success,
    true,
    'expected /api/health success true — the properties routes must be available to the application'
  );

  // Accounts own their rows now, so the landlord the suite signs in as starts
  // with an empty ledger. Arrange one row through the API (registered for the
  // After-hook cleanup) so this scenario has something the API returns to
  // display; the assertion still reads whatever the API lists, never a
  // hardcoded name.
  const arranged = await this.postProbeProperty({
    address: 'Acceptance Probe Way 0',
    units: [
      {
        name: 'Unit 1',
        accounts: [
          {
            label: 'Electricity',
            provider: 'Meralco',
            accountNumber: '1234',
          },
        ],
      },
    ],
    accounts: [{ label: 'Property Tax', provider: 'BIR', accountNumber: 'TDN-1' }],
  });
  assert.ok(
    arranged.status === 201 && arranged.body && arranged.body.data && arranged.body.data.id,
    `arrangement failed: could not create a property for this landlord (${arranged.status})`
  );
  this.arrangedPropertyWithDetails = arranged.body.data;

  const page = requirePage(this);
  await shell.open(page);
  await shell.waitForSidebarProperties(page);
});

Then('the application displays properties returned by the API', async function () {
  const page = requirePage(this);
  const list = await this.fetchPropertiesListQuiet();
  const rows = list.body && Array.isArray(list.body.data) ? list.body.data : [];
  assert.ok(rows.length > 0, 'the API returned no properties to display');
  for (const row of rows) {
    await shell.expectSidebarProperty(page, row.name);
  }
  console.log(`[web-app] the sidebar displays all ${rows.length} property row(s) the API returned`);
});

// --- Create property from UI ---

Given('the user submits a valid new property form', async function () {
  const page = requirePage(this);
  await shell.open(page);
  // A uniquely-named smoke property; the After hook deletes what the
  // scenario created so the ledger is left as found.
  this.uiPropertyPayload = this.probePayload({
    address: 'Acceptance Probe Way 2',
    type: 'commercial', // a non-default type proves the Radix select pick
    units: [{ name: 'Unit 1' }, { name: 'Unit 2' }],
  });
  await addPropertyModal.submitProperty(page, this.uiPropertyPayload);
});

Then('the application creates the property through the API', async function () {
  // The UI talks only to the API: the submitted property must exist
  // server-side, shaped exactly as the form sent it.
  const list = await this.fetchPropertiesListQuiet();
  const rows = list.body && Array.isArray(list.body.data) ? list.body.data : [];
  const created = rows.find((row) => row.name === this.uiPropertyPayload.name);
  assert.ok(
    created,
    `the UI-submitted property "${this.uiPropertyPayload.name}" must exist through the API`
  );
  assert.strictEqual(
    created.address,
    this.uiPropertyPayload.address,
    'the address the UI submitted must round-trip through the API'
  );
  assert.strictEqual(
    created.type,
    this.uiPropertyPayload.type,
    'the type picked in the Radix select must round-trip through the API'
  );
  assert.deepStrictEqual(
    created.units.map((unit) => unit.name),
    this.uiPropertyPayload.units.map((unit) => unit.name),
    'the units added in the create form must round-trip through the API'
  );
  assert.deepStrictEqual(created.accounts, [], 'no accounts were added for this form');
  // Register the row for the After-hook cleanup.
  this.createdPropertyIds.push(created.id);
});

Then('the new property appears in the list', async function () {
  const page = requirePage(this);
  await shell.expectSidebarProperty(page, this.uiPropertyPayload.name);
  // The Properties view lists every property as a card.
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.uiPropertyPayload.name);
});

// --- Delete property from UI ---

Given('the user deletes a property', async function () {
  // Arrange a smoke property through the API, then delete it through the UI.
  const probe = await this.postProbeProperty({ address: 'Acceptance Probe Way 3' });
  assert.ok(
    probe.status === 201 && probe.body && probe.body.data && probe.body.data.id,
    `arrangement failed: could not create the property to delete (${probe.status})`
  );
  this.subjectPropertyId = probe.body.data.id;
  this.subjectPropertyName = probe.body.data.name;

  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.deleteProperty(page, this.subjectPropertyName);
});

Then('the application removes it through the API', async function () {
  const list = await this.fetchPropertiesListQuiet();
  const rows = list.body && Array.isArray(list.body.data) ? list.body.data : [];
  assert.ok(
    !rows.some((row) => row.id === this.subjectPropertyId),
    `the UI-deleted property ${this.subjectPropertyId} must be gone through the API`
  );
});

Then('it no longer appears in the list', async function () {
  const page = requirePage(this);
  await propertiesView.expectPropertyAbsent(page, this.subjectPropertyName);
  await shell.expectSidebarPropertyAbsent(page, this.subjectPropertyName);
});

// --- Transactions survive reload (superseded by server-transactions) ---
//
// The main spec's client-side requirement is removed by the active
// server-transactions delta, so this scenario is excluded from the
// effective run. Its steps are kept honest anyway: the ledger is now
// seeded and read through the API as the owner, exactly as every ledger
// scenario is.

Given('the user has recorded transactions and reloads the application', async function () {
  const page = requirePage(this);
  const probe = await this.postProbeProperty({ address: 'Acceptance Probe Way Reload UI' });
  assert.ok(
    probe.status === 201 && probe.body && probe.body.data && probe.body.data.id,
    `arrangement failed: the landlord's property was not created (${probe.status})`
  );
  const created = await this.postProbeTransaction({
    propertyId: probe.body.data.id,
    date: '2026-11-05',
    description: 'Probe rent collection November',
    category: 'Rental Income',
    amount: 12500,
    type: 'income',
  });
  const body = created.body;
  assert.ok(
    created.status === 201 && body && body.data && body.data.id,
    `arrangement failed: the entry was not recorded through the API (${created.status})`
  );
  this.recordedTransaction = body.data;
  await shell.open(page);
  await shell.reload(page);
});

Then('those transactions are still available in the UI', async function () {
  const page = requirePage(this);
  await ledgerView.open(page);
  await ledgerView.expectTransactionVisible(page, this.recordedTransaction);
  // Available because the server holds them, not because a browser store did.
  const rows = await this.fetchTransactionsListQuiet();
  assert.ok(
    Array.isArray(rows.body && rows.body.data) &&
      rows.body.data.some((entry) => entry.id === this.recordedTransaction.id),
    'the recorded transaction must be read back from the server after the reload'
  );
  assert.strictEqual(
    await ledgerView.storedTransactions(page),
    null,
    'the ledger must not keep a browser-side copy of the entries'
  );
});

// --- Same-origin calls need no configured host ---

Given('the web application is deployed at its production origin', async function () {
  // The harness boots one process: the pages and /api share this origin. There
  // is no separate API host, port, or runtime override to configure.
  assert.ok(state.webBaseUrl, 'the harness must have booted the app and recorded its base URL');
  this.deployedOrigin = new URL(state.webBaseUrl).origin;
  const web = await fetch(state.webBaseUrl, { signal: AbortSignal.timeout(10_000) });
  assert.strictEqual(web.status, 200, `the app at ${state.webBaseUrl} must answer 200, got ${web.status}`);

  // Record every request the page sends, so the Then can prove which origin
  // the app's property operations actually target.
  this.pageRequests = [];
  const page = requirePage(this);
  this.landlordPage = page;
  page.on('request', (request) => {
    this.pageRequests.push({ method: request.method(), url: request.url() });
  });
  await shell.open(page);
});

// --- The ledger shows a running balance (red until redesign-ledger-passbook lands) ---

Given('the ledger shows its recorded transactions', async function () {
  await seedLedger(this);
});

Given('the ledger showing its transactions', async function () {
  await seedLedger(this);
});

async function seedLedger(world) {
  // Arrange realistic entries through the API as the signed-in owner — the
  // same path every ledger scenario uses — then show them in the ledger.
  // Nothing is written to browser storage: the ledger is server-backed.
  const page = requirePage(world);
  const probe = await world.postProbeProperty({ address: 'Acceptance Probe Way Ledger Balance' });
  assert.ok(
    probe.status === 201 && probe.body && probe.body.data && probe.body.data.id,
    `arrangement failed: the ledger's property was not created (${probe.status})`
  );
  const propertyId = probe.body.data.id;
  world.ledgerEntries = [];
  for (const overrides of [
    { date: '2026-10-05', amount: 10000, type: 'income', category: 'Rental Income' },
    { date: '2026-11-05', amount: 12000, type: 'income', category: 'Rental Income' },
    { date: '2026-11-10', amount: 2500, type: 'expense', category: 'Maintenance & Repairs' },
  ]) {
    const created = await world.postProbeTransaction({ propertyId, ...overrides });
    assert.ok(
      created.status === 201 && created.body && created.body.data && created.body.data.id,
      `arrangement failed: a ledger entry was not created (${created.status})`
    );
    world.ledgerEntries.push(created.body.data);
  }
  await shell.open(page);
  await ledgerView.open(page);
  const displayed = await ledgerView.displayedTransactionDescriptions(page);
  for (const entry of world.ledgerEntries) {
    assert.ok(displayed.includes(entry.description), `the ledger must show "${entry.description}"`);
  }
}

// The signed amount of a displayed row: expenses count against the balance.
function signedAmountOf(entries, description) {
  const entry = entries.find((candidate) => candidate.description === description);
  assert.ok(entry, `the displayed row "${description}" must be one of the recorded transactions`);
  return entry.type === 'income' ? entry.amount : -entry.amount;
}

// The running balance the ledger owes each row, in the given display order.
function runningBalanceInOrder(entries, displayedOrder) {
  let running = 0;
  return displayedOrder.map((description) => {
    running += signedAmountOf(entries, description);
    return running;
  });
}

When('the user reads down the ledger', async function () {
  const page = requirePage(this);
  this.ledgerDisplayedOrder = await ledgerView.displayedTransactionDescriptions(page);
  assert.ok(
    this.ledgerDisplayedOrder.length >= 2,
    'the ledger must show at least the recorded transactions in a readable order'
  );
});

Then('a running balance accumulates along the ledger\'s right edge in displayed order', async function () {
  const page = requirePage(this);
  // Throws the missing-feature error today: nothing names a balance in the
  // transactions view. Red by design until redesign-ledger-passbook lands.
  const balances = await ledgerView.balanceColumnValues(page);
  const expected = runningBalanceInOrder(this.ledgerEntries, this.ledgerDisplayedOrder);
  assert.deepStrictEqual(
    balances,
    expected,
    'a running balance must accumulate along the rows’ right edge, following the displayed order'
  );
});

Then('it is derived from the transactions on the page with no opening balance', async function () {
  const page = requirePage(this);
  const balances = await ledgerView.balanceColumnValues(page);
  const firstAmount = signedAmountOf(this.ledgerEntries, this.ledgerDisplayedOrder[0]);
  assert.strictEqual(
    balances[0],
    firstAmount,
    `the first row’s balance must be the first transaction alone (${firstAmount}) — no opening balance`
  );
  const net = this.ledgerDisplayedOrder.reduce(
    (sum, description) => sum + signedAmountOf(this.ledgerEntries, description),
    0
  );
  assert.strictEqual(
    balances[balances.length - 1],
    net,
    'the final balance must be the net of every transaction on the page'
  );
});

// --- The ledger can be sorted by its columns (red until redesign-ledger-passbook lands) ---

When('the user sorts by a column', async function () {
  const page = requirePage(this);
  // Throws the missing-feature error today: no sortable column control
  // exists in the transactions view. Red by design until the redesign lands.
  await ledgerView.sortByColumn(page, 'Date');
});

Then('the rows reorder by that column', async function () {
  const page = requirePage(this);
  const displayed = await ledgerView.displayedTransactionDescriptions(page);
  const dates = displayed.map((description) => signedDateOf(this.ledgerEntries, description));
  const ascending = [...dates].sort();
  const descending = [...ascending].reverse();
  assert.ok(
    JSON.stringify(dates) === JSON.stringify(ascending) ||
      JSON.stringify(dates) === JSON.stringify(descending),
    `the rows must reorder by the Date column in one direction (displayed dates: ${dates.join(', ')})`
  );
});

Then('the running balance follows the new displayed order', async function () {
  const page = requirePage(this);
  // Critique round two's truth: the rail audits the BOOK, not the sort —
  // every entry, date ascending, whatever the rows display. This one
  // click flips Date to newest-first, and each row still carries the
  // balance the book's printed (chronological) accumulation owes it, with
  // the caption caveat naming the divergence. The rail stays the audit.
  const displayed = await ledgerView.displayedTransactionDescriptions(page);
  const balances = await ledgerView.balanceColumnValues(page);
  const printed = printedBalanceByDescription(this.ledgerEntries);
  assert.deepStrictEqual(
    balances,
    displayed.map((description) => printed[description]),
    'the running balance must stay the printed (chronological) accumulation while the rows display newest-first — the rail audits the book, not the sort'
  );
  await ledgerView.expectBalanceCaveat(page);
});

// Each row's balance in the book's printed order: entries accumulated
// date-ascending (stable for equal dates), keyed by description.
function printedBalanceByDescription(entries) {
  const chronological = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const printed = {};
  let running = 0;
  for (const entry of chronological) {
    running += entry.type === 'income' ? entry.amount : -entry.amount;
    printed[entry.description] = running;
  }
  return printed;
}

function signedDateOf(entries, description) {
  const entry = entries.find((candidate) => candidate.description === description);
  assert.ok(entry, `the displayed row "${description}" must be one of the recorded transactions`);
  return entry.date;
}

// --- The unreachable state speaks where the silent zero used to ---
//
// surface-api-unreachable-state: the harness boots exactly as every other
// scenario, and the test breaks reachability from its own side — every
// `/api/properties` request the page makes is aborted before it leaves the
// browser. That is the network failure the shared state names; no product
// affordance points the client at a dead host any more. The route is lifted
// when the scenario's page closes (and explicitly by the After hook).

Given('the web application is open and the properties API is unreachable', async function () {
  const page = requirePage(this);
  // The rejection must be an observable fact, not an assumption: record every
  // request the page sends, every one that fails, and every one the test
  // aborted.
  this.pageRequests = [];
  this.failedPageRequests = [];
  this.abortedApiRequests = [];
  page.on('request', (request) => {
    this.pageRequests.push({ method: request.method(), url: request.url() });
  });
  page.on('requestfailed', (request) => {
    this.failedPageRequests.push({ url: request.url() });
  });
  await shell.breakPropertiesReachability(page, (url) => this.abortedApiRequests.push(url));
  await shell.open(page);
});

When('the properties fetch rejects', async function () {
  // The properties fetch, aborted by the test's own route handler — the fact
  // the shared state keys on. The query retries once; the first failure is
  // already the proof.
  await waitFor(() => this.abortedApiRequests.length > 0, {
    timeoutMs: 15_000,
    intervalMs: 250,
    label: 'a properties request aborted by the test',
  });
  const aborted = this.abortedApiRequests.slice();
  assert.ok(
    aborted.every((url) => new URL(url).pathname.startsWith('/api/properties')),
    `the aborted requests must be the properties route, saw: ${aborted.join(', ')}`
  );
  assert.ok(
    this.failedPageRequests.some((request) => new URL(request.url).pathname.startsWith('/api/properties')),
    'the page must observe the properties fetch fail'
  );
  console.log(
    `[web-app] the properties fetch rejected (${aborted.length} request(s) aborted by the test)`
  );
});

Then('the shared unreachable state appears at the property rail', async function () {
  const page = requirePage(this);
  const state = await shell.expectUnreachableRailState(page);
  assert.strictEqual(
    await state.getAttribute('role'),
    'status',
    'the shared state must announce itself as a status to assistive technology'
  );
});

Then('the same state appears at the properties register', async function () {
  const page = requirePage(this);
  await propertiesView.open(page);
  const state = await propertiesView.expectUnreachableRegisterState(page);
  assert.strictEqual(
    await state.getAttribute('role'),
    'status',
    "the register's state must announce itself as a status to assistive technology"
  );
});

Then('the same state appears at the totals strip', async function () {
  const page = requirePage(this);
  await ledgerView.open(page);
  const state = await ledgerView.expectUnreachableStripState(page);
  assert.strictEqual(
    await state.getAttribute('role'),
    'status',
    "the strip's state must announce itself as a status to assistive technology"
  );
});

Then('the state names the problem and the recovery', async function () {
  const page = requirePage(this);
  // Never exact strings: the state names the problem (the unreachable
  // connection) and the recovery (what to do), in the app's own words.
  const state = await shell.expectUnreachableRailState(page);
  const line = (await state.innerText()).trim();
  assert.match(
    line,
    /unreachab/i,
    'the state must name the problem — the unreachable connection'
  );
  assert.match(line, /reload/i, 'the state must name the recovery');
});

Then("the empty ledger's zeroed figures do not render as though the ledger were merely empty", async function () {
  const page = requirePage(this);
  // While the state shows, the strip's figures stay unwritten: printing
  // ₱0.00 beside a line that says the figures cannot be verified is the
  // exact lie this scenario forbids. The strip region carries the state
  // and no money figure at all.
  await ledgerView.expectUnreachableStripState(page);
  const stripText = await ledgerView.totalsStrip(page).innerText();
  assert.ok(
    !stripText.includes('₱'),
    `the strip must not print money figures while the state shows, but printed: "${stripText.trim()}"`
  );
});

// ===========================================================================
// landlord-accounts: the authenticated shell, the bearer client, and sign-out
// ===========================================================================
//
// Two environment facts shape these scenarios and are stated where they matter:
//
// 1. The project's ES256 private key is unavailable, so a genuinely expired or
//    rejected access token cannot be minted. The browser's stored session
//    carries the two facts the client reads — `expires_at` and the refresh
//    token — so the harness moves `expires_at` into the past (exactly the
//    refresh an hour of waiting would force) or replaces the access token's
//    signature (exactly the 401 a rejected token would earn), keeping the real
//    refresh token. Nothing is stubbed.
// 2. "Sign-out" is a server function that clears the cookie session; the guard
//    sends the visitor to sign-in on the next navigation (web/src/lib/supabase/
//    sign-out.ts, api-client.ts). The steps therefore assert the signed-out
//    state, then observe the guard on a navigation — the app's documented path.

const LEDGER_PROPERTY_SELECTION_KEY = 'landlord-selected-property';
// Where the flash detector records the previous landlord's markers it saw.
const FLASH_STORAGE_KEY = 'acceptance-previous-account-flash';

function webOrigin() {
  return new URL(state.webBaseUrl).origin;
}

// The properties routes live under /api on the app's own origin. A page on a
// second app instance (the JWKS-outage probe) reaches them on its own port, so
// the path identifies the route, not a separate API origin.
function isPropertiesUrl(url) {
  return /^\/api\/properties(\/|$)/.test(url.pathname);
}

// Records every property request/response the app sends. A scenario owns its
// listeners through its page, and the After hook closes that page. The server
// refreshes the session at the route boundary, so there is no browser-issued
// refresh request to observe.
function watchApi(page, sink) {
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (isPropertiesUrl(url)) {
      sink.propertyRequests.push({ method: request.method(), url: request.url() });
    }
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (isPropertiesUrl(url)) {
      sink.propertyResponses.push({
        method: response.request().method(),
        status: response.status(),
        url: response.url(),
      });
    }
  });
}

function emptyRequestSink() {
  return { propertyRequests: [], propertyResponses: [] };
}

// The app makes an authenticated request through the real Add Property flow:
// a user action that crosses the bearer client, unlike the load-time list
// fetch which has already happened by the time a scenario attaches.
async function triggerAuthenticatedRequest(world, payload) {
  await addPropertyModal.open(world.landlordPage);
  await addPropertyModal.fill(world.landlordPage, payload);
  await addPropertyModal.submit(world.landlordPage);
}

// ---------------------------------------------------------------------------
// The guard and the return target
// ---------------------------------------------------------------------------

Given('the visitor is signed out', async function () {
  const { context, page } = await authState.newUnsignedContext({ browser: state.browser });
  this.extraContext = context;
  this.visitorPage = page;
  assert.strictEqual(
    authState.hasSessionCookie(await context.storageState()),
    false,
    'the visitor must start with no Supabase session cookie'
  );
});

When('the visitor opens a ledger screen', async function () {
  this.intendedScreen = '/transactions';
  await this.visitorPage.goto(new URL(this.intendedScreen, state.webBaseUrl).toString(), {
    waitUntil: 'networkidle',
  });
  await this.visitorPage.waitForURL((url) => url.pathname.startsWith('/sign-in'), {
    timeout: signInPage.WAIT_MS,
  });
  await this.visitorPage
    .getByRole('heading', { level: 1, name: 'Sign in', exact: true })
    .waitFor({ state: 'visible', timeout: signInPage.WAIT_MS });
  this.signInRedirect = new URL(this.visitorPage.url()).searchParams.get('redirect');
});

Then('the app sends the visitor to sign in', async function () {
  assert.ok(signInPage.isSignInUrl(this.visitorPage), 'the guard must land the visitor on sign-in');
  assert.strictEqual(
    new URL(this.visitorPage.url()).searchParams.get('redirect'),
    this.intendedScreen,
    'the sign-in page must carry the intended screen as the return target'
  );
  assert.strictEqual(
    authState.hasSessionCookie(await this.extraContext.storageState()),
    false,
    'the guard must not sign the visitor in'
  );
});

Then('after a successful sign-in it returns to the intended screen', async function () {
  this.visitor = await this.createDisposableIdentity({ confirmed: true });
  await signInPage.submit(this.visitorPage, {
    email: this.visitor.email,
    password: this.visitor.password,
  });

  await this.visitorPage.waitForURL((url) => url.pathname === this.intendedScreen, {
    timeout: signInPage.WAIT_MS,
  });
  await shell.waitForShell(this.visitorPage);
  await shell.expectSignedInAs(this.visitorPage, this.visitor.email);
  // The intended ledger screen really rendered (not just its URL).
  await this.visitorPage
    .locator('main')
    .getByRole('heading', { name: /Transactions/ })
    .first()
    .waitFor({ state: 'visible', timeout: signInPage.WAIT_MS });
  console.log(`[web-app] the signed-out visit to ${this.intendedScreen} returned there after sign-in`);
});

When('the return target is an absolute URL, a protocol-relative path, or has a scheme', async function () {
  // Every shape the one validator must refuse: an absolute URL, a
  // protocol-relative path, and a scheme (which also covers javascript:).
  this.tamperedTargets = [
    'https://evil.example/transactions',
    '//evil.example/transactions',
    'javascript:alert(1)',
  ];
  this.tamperedLandlord = await this.createDisposableIdentity({ confirmed: true });
});

Then('after sign-in the app lands on the default screen, not the target', async function () {
  const page = this.visitorPage;
  const observed = [];

  for (const target of this.tamperedTargets) {
    // Start each attempt signed out so the sign-in form is the one that acts.
    await this.extraContext.clearCookies();
    assert.strictEqual(
      authState.hasSessionCookie(await this.extraContext.storageState()),
      false,
      `the visitor must be signed out before the "${target}" attempt`
    );

    const signInUrl = new URL('/sign-in', state.webBaseUrl);
    signInUrl.searchParams.set('redirect', target);
    await page.goto(signInUrl.toString(), { waitUntil: 'networkidle' });
    await page
      .getByRole('heading', { level: 1, name: 'Sign in', exact: true })
      .waitFor({ state: 'visible', timeout: signInPage.WAIT_MS });

    await signInPage.submit(page, {
      email: this.tamperedLandlord.email,
      password: this.tamperedLandlord.password,
    });
    await page.waitForURL(
      (url) => url.origin === webOrigin() && url.pathname === '/overview',
      { timeout: signInPage.WAIT_MS }
    );
    await shell.waitForShell(page);

    const landed = new URL(page.url());
    observed.push(`${target} -> ${landed.pathname}`);
    assert.strictEqual(landed.origin, webOrigin(), `a tampered target must never leave the app origin: ${target}`);
    assert.notStrictEqual(
      landed.pathname,
      new URL(target, webOrigin()).pathname,
      `the app must not honour the tampered target "${target}"`
    );
  }

  console.log(`[web-app] tampered return targets fell back to the default screen: ${observed.join('; ')}`);
});

Then("the header shows the landlord's email", async function () {
  await shell.expectSignedInAs(this.landlordPage, this.landlord.email);
  await this.landlordPage
    .getByRole('button', { name: 'Sign out', exact: true })
    .waitFor({ state: 'visible', timeout: signInPage.WAIT_MS });
  console.log(`[web-app] the header names ${this.landlord.email} beside the one sign-out control`);
});

Then('the session ends and a protected screen sends the visitor to sign in', async function () {
  assert.strictEqual(
    authState.hasSessionCookie(await this.extraContext.storageState()),
    false,
    'sign-out must clear the cookie session'
  );
  // The guard is the app's documented "next navigation" path: a protected
  // screen now answers with sign-in and a return target.
  await shell.openProtectedPageExpectingSignIn(this.landlordPage, '/overview');
  assert.strictEqual(
    new URL(this.landlordPage.url()).searchParams.get('redirect'),
    '/overview',
    'the guard must carry the protected screen as the return target'
  );
});

// ---------------------------------------------------------------------------
// The bearer client: a valid token, an expiry, a revocation, an outage
// ---------------------------------------------------------------------------

When('the app requests the properties list', async function () {
  const page = this.landlordPage;

  const matchesList = (urlString, method) => {
    const url = new URL(urlString);
    return method === 'GET' && isPropertiesUrl(url) && url.pathname === '/api/properties';
  };

  // The list request the app makes after a successful UI create: the create
  // invalidates the properties query, and the app re-reads the list through the
  // same bearer client. No navigation is involved, so the response body can be
  // read while the document that owns it is alive.
  const requestSeen = new Promise((resolve) => {
    const onRequest = (request) => {
      if (!matchesList(request.url(), request.method())) return;
      page.off('request', onRequest);
      resolve(request.allHeaders().then((headers) => ({ url: request.url(), headers })));
    };
    page.on('request', onRequest);
  });
  const responseSeen = new Promise((resolve) => {
    const onResponse = (response) => {
      if (!matchesList(response.url(), response.request().method())) return;
      page.off('response', onResponse);
      resolve(response.json().then((body) => ({ status: response.status(), body })).catch(() => ({ status: response.status(), body: null })));
    };
    page.on('response', onResponse);
  });

  // The create that triggers the invalidation, through the real modal.
  this.triggerPayload = this.probePayload({ address: 'Acceptance Probe Way Valid Token' });
  await addPropertyModal.submitProperty(page, this.triggerPayload);

  const [request, response] = await Promise.all([requestSeen, responseSeen]);
  this.observedListRequest = { url: request.url, headers: request.headers };
  assert.ok(response.body, `the list response body must be readable (status ${response.status})`);
  this.observedListResponse = response;
  await shell.waitForSidebarProperties(page);
});

Then('the request carries the session cookie', async function () {
  const observed = this.observedListRequest;
  assert.ok(observed, 'the app must have made a properties request first');

  const headers = observed.headers || {};
  const authorization = headers.authorization || headers.Authorization;
  assert.strictEqual(
    authorization,
    undefined,
    `no Authorization header may be sent to the app (saw ${authorization})`
  );

  const cookie = headers.cookie || headers.Cookie || '';
  assert.match(
    cookie,
    /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/,
    `the request must carry the Supabase session cookie (saw ${observed.url})`
  );

  // And it is the signed-in landlord's own session: the cookie's token subject
  // is the landlord behind the page.
  const stored = await authState.storedSession(this.landlordPage.context(), state.webBaseUrl);
  assert.ok(stored, 'the page context must hold the session the request carried');
  const claims = authTokens.decode(stored.access_token);
  assert.ok(claims, 'the session cookie token must be a JWT');
  assert.strictEqual(
    claims.payload.sub,
    this.landlord.id,
    'the request must carry the signed-in landlord’s own session'
  );
  assert.ok(
    claims.payload.exp * 1000 > Date.now(),
    'the carried token must still be inside its validity window'
  );
});

Then('the response is accepted', async function () {
  const observed = this.observedListResponse;
  assert.strictEqual(observed.status, 200, `the app must accept the cookie (got ${observed.status})`);
  assert.strictEqual(observed.body.success, true, 'the accepted response must carry success true');
  assert.ok(Array.isArray(observed.body.data), 'the accepted response must carry the property list');
  console.log('[web-app] the app sent the landlord’s session cookie and the app accepted the list request');
});

Then('the request targets the same origin', async function () {
  const observed = this.observedListRequest;
  assert.ok(observed, 'the app must have made a properties request first');
  const url = new URL(observed.url);
  assert.strictEqual(
    url.origin,
    this.deployedOrigin || webOrigin(),
    `the properties request must target the app's own origin (saw ${url.origin})`
  );
  assert.strictEqual(url.pathname, '/api/properties', `the route must be /api/properties (saw ${url.pathname})`);
});

Then('no separate API base URL was configured', async function () {
  assert.strictEqual(
    process.env.VITE_API_BASE_URL,
    undefined,
    'the harness must not configure a separate API base URL for the app'
  );
  const webEnv = webBundle.readPublicWebEnv();
  assert.ok(
    !('VITE_API_BASE_URL' in webEnv),
    'web/.env must not configure a separate API base URL'
  );
  const override = await shell.retiredApiBaseUrlOverride(this.landlordPage);
  assert.strictEqual(
    override,
    null,
    'the retired runtime override must not redirect the calls (and nothing writes it)'
  );
});

Given("the session's access token has expired and the refresh token is valid", async function () {
  this.landlord = await this.createDisposableIdentity({ confirmed: true });
  const session = await authState.newSignedInContext({
    browser: state.browser,
    origin: state.webBaseUrl,
    email: this.landlord.email,
    password: this.landlord.password,
  });
  this.extraContext = session.context;
  this.landlordPage = session.page;

  const before = authState.sessionFromStorageState(session.storageState);
  assert.ok(before && before.access_token && before.refresh_token, 'the sign-in must store a full session');
  this.sessionBeforeExpiry = before;
  this.expiryForced = true;

  // The expiry is forced by rewriting the stored session, not by waiting: the
  // real access token and the real refresh token stay, only `expires_at` moves
  // an hour into the past — the state supabase-js treats as an expired access
  // token. The project's ES256 key is unavailable, so this is how a real
  // expiry is simulated; nothing about the refresh path is stubbed.
  const rewritten = await authState.expireStoredSession(session.context, {
    origin: state.webBaseUrl,
  });
  assert.ok(
    rewritten.expires_at * 1000 < Date.now(),
    'the stored session must say the access token has already expired'
  );
  assert.strictEqual(rewritten.access_token, before.access_token, 'the access token itself is the real one');
  assert.strictEqual(rewritten.refresh_token, before.refresh_token, 'the refresh token is the real one');
});

Given('the session can no longer be refreshed', async function () {
  this.landlord = await this.createDisposableIdentity({ confirmed: true });
  const session = await authState.newSignedInContext({
    browser: state.browser,
    origin: state.webBaseUrl,
    email: this.landlord.email,
    password: this.landlord.password,
  });
  this.extraContext = session.context;
  this.landlordPage = session.page;

  const before = authState.sessionFromStorageState(session.storageState);
  assert.ok(before && before.access_token && before.refresh_token, 'the sign-in must store a full session');
  this.sessionBeforeRevocation = before;
  this.revocationForced = true;

  // Revoke the session for real: the Auth admin API deletes the account, so
  // the stored refresh token can no longer be exchanged.
  await identities.deleteDisposableUser(this.landlord);
  assert.strictEqual(
    await identities.getAdminUser(this.landlord.id),
    null,
    'the disposable account must be gone before its session is used'
  );

  // Move the stored expiry into the past so the server's boundary refresh runs
  // on the next request. The refresh token is dead, so the refresh fails
  // exactly as a genuinely revoked session's would — nothing is stubbed.
  const rewritten = await authState.expireStoredSession(session.context, {
    origin: state.webBaseUrl,
  });
  assert.ok(
    rewritten.expires_at * 1000 < Date.now(),
    'the stored session must say the access token has already expired'
  );
  assert.strictEqual(rewritten.access_token, before.access_token, 'the access token itself is the real one');
});

When('the app makes a request', async function () {
  if (this.outageProbe) {
    // The page's own load-time fetch already targeted the key-set-outage app.
    await waitFor(
      () => this.outageResponses.some((response) => response.path === '/api/properties' && response.status === 503),
      {
        timeoutMs: 30_000,
        label: 'the app’s properties request reached the key-set-outage app and was refused with 503',
      }
    );
    return;
  }

  const page = this.landlordPage;
  this.requestSink = emptyRequestSink();
  watchApi(page, this.requestSink);

  if (this.revocationForced) {
    // The app makes a document request. Its boundary refresh tries the dead
    // refresh token, fails, and clears the session cookies on the response;
    // the guard then has no identity and sends the landlord to sign-in.
    await page.reload({ waitUntil: 'networkidle' });
    await waitFor(
      async () => !authState.hasSessionCookie(await this.extraContext.storageState()),
      {
        timeoutMs: 60_000,
        intervalMs: 500,
        label: 'the server’s failed refresh to clear the session',
      }
    );
    return;
  }

  this.triggerPayload = this.probePayload({ address: 'Acceptance Probe Way Token Refresh' });
  const postSeen = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && isPropertiesUrl(new URL(response.url())),
    { timeout: signInPage.WAIT_MS }
  ).catch(() => null);

  await triggerAuthenticatedRequest(this, this.triggerPayload);

  if (this.expiryForced) {
    // The server refreshes the session at the route boundary before serving
    // the request; the browser makes no refresh call of its own. Wait for the
    // POST to settle and record its envelope and any rotated cookies.
    const response = await postSeen;
    assert.ok(response, 'the app’s POST must have reached the route boundary');
    const headers = await response.allHeaders();
    this.triggerResponse = {
      status: response.status(),
      body: await response.json().catch(() => null),
      setCookie: headers['set-cookie'] || '',
    };
  }
});

Then('the server refreshes the session once and answers with rotated cookies', async function () {
  const sink = this.requestSink;
  assert.ok(sink, 'the app must have made a request first');
  const posts = () => sink.propertyRequests.filter((request) => request.method === 'POST');
  assert.strictEqual(
    posts().length,
    1,
    `the app must make exactly one POST — no client retry (saw ${posts().length})`
  );

  // The response carried the rotated session cookies.
  assert.match(
    this.triggerResponse.setCookie || '',
    /sb-[^=;]+-auth-token(?:\.\d+)?=/,
    `the response must carry the rotated session cookie (saw "${this.triggerResponse.setCookie}")`
  );

  // The stored session really rotated and is valid again: a second refresh
  // would rotate it again, so the value must stay put.
  const rotated = await authState.storedSession(this.extraContext, state.webBaseUrl);
  assert.ok(rotated, 'the refreshed session must be stored in the browser');
  assert.notStrictEqual(
    rotated.access_token,
    this.sessionBeforeExpiry.access_token,
    'the refresh must have rotated the access token'
  );
  assert.ok(rotated.expires_at * 1000 > Date.now(), 'the refreshed session must be valid again');

  await this.landlordPage.waitForTimeout(750);
  const stable = await authState.storedSession(this.extraContext, state.webBaseUrl);
  assert.strictEqual(
    stable.access_token,
    rotated.access_token,
    'the server must refresh once, not in a loop — the rotated token must not change again'
  );
  assert.strictEqual(posts().length, 1, 'no second client round trip may be made');
  console.log('[web-app] the server refreshed the expired session once and rotated the cookies on the response');
});

Then('the request succeeds without a second client round trip', async function () {
  const observed = this.triggerResponse;
  assert.ok(observed, 'the request must have completed');
  assert.strictEqual(observed.status, 201, `the POST must succeed after the boundary refresh (got ${observed.status})`);
  assert.strictEqual(observed.body.success, true, 'the response must carry success true');

  const sink = this.requestSink;
  assert.strictEqual(
    sink.propertyRequests.filter((request) => request.method === 'POST').length,
    1,
    'the request must succeed in one round trip — no retry after the server-side refresh'
  );

  if (observed.body.data && observed.body.data.id) {
    this.createdProperties.push({
      id: observed.body.data.id,
      subject: { storageState: await this.extraContext.storageState() },
    });
  }
});

Then('the landlord is signed out and sent to sign in', async function () {
  // The server's boundary refresh tried the dead refresh token once and
  // failed; its response cleared the session cookies, which is the sign-out.
  // The browser holds no session now, and the guard refuses the next
  // protected screen.
  assert.strictEqual(
    authState.hasSessionCookie(await this.extraContext.storageState()),
    false,
    'the failed refresh must clear the session cookie (the landlord is signed out)'
  );
  assert.strictEqual(
    await authState.storedSession(this.extraContext, state.webBaseUrl),
    null,
    'the browser must hold no Supabase session after the failed refresh'
  );

  // The app's documented path: the guard sends the signed-out visitor to
  // sign-in on the next navigation, carrying the protected screen back.
  await shell.openProtectedPageExpectingSignIn(this.landlordPage, '/overview');
  assert.strictEqual(
    new URL(this.landlordPage.url()).searchParams.get('redirect'),
    '/overview',
    'the guard must carry the protected screen as the return target'
  );
  console.log('[web-app] the failed server-side refresh signed the landlord out; the guard then sent them to sign in');
});

Given('the API cannot verify tokens because the key set is unavailable', async function () {
  // A real second app whose JWKS location is a closed port: every verification
  // fails to fetch a key and fails closed with 503. The page is opened on that
  // instance's own origin, so the app's own client — not a stub — receives the
  // 503. The session cookie is host-scoped, so the signed-in landlord is still
  // signed in there.
  const page = requirePage(this);
  this.outageProbe = await startAppWithUnreachableJwks();
  this.probeApps.push(this.outageProbe);

  this.outageResponses = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (/^\/api\/properties(\/|$)/.test(url.pathname)) {
      this.outageResponses.push({ path: url.pathname, status: response.status() });
    }
  });

  await shell.openAt(page, this.outageProbe.baseUrl);
  assert.ok(!signInPage.isSignInUrl(page), 'the signed-in landlord must still reach the shell');
});

Then('the app shows the unreachable state', async function () {
  const page = requirePage(this);
  const stateElement = await shell.expectUnreachableRailState(page);
  assert.strictEqual(
    await stateElement.getAttribute('role'),
    'status',
    'the shared state must announce itself as a status'
  );
  assert.ok(
    this.outageResponses.some((response) => response.path === '/api/properties' && response.status === 503),
    `the app's properties request must have been refused by the outage app with 503 ` +
      `(observed: ${JSON.stringify(this.outageResponses)})`
  );
});

Then('the session is not cleared', async function () {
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
  assert.ok(
    state.auth && state.auth.primaryEmail,
    'the harness must know the signed-in landlord'
  );
  await shell.expectSignedInAs(page, state.auth.primaryEmail);
  assert.ok(!signInPage.isSignInUrl(page), 'an auth outage must not send the landlord to sign-in');

  // The probe app is this scenario's; stop it and prove its port is free.
  this.probeApps = this.probeApps.filter((probe) => probe !== this.outageProbe);
  const stopped = await stopProbeApp(this.outageProbe);
  assert.strictEqual(stopped, true, `the outage app's port ${this.outageProbe.port} must be free after the scenario`);
  assert.strictEqual(await probeTcpPort(this.outageProbe.port), false, 'nothing may still listen on the outage app port');
  console.log('[web-app] a 503 auth outage mounts the unreachable state and leaves the session intact');
});

// ---------------------------------------------------------------------------
// Sign-out clears the visible state
// ---------------------------------------------------------------------------

// The next account's documents carry a MutationObserver that records any
// sighting of the previous landlord's markers. It starts at document creation,
// so even a pre-hydration flash is caught; the record survives navigations in
// sessionStorage.
async function installFlashDetector(context, markers) {
  await context.addInitScript(
    ({ key, markers: watched }) => {
      try {
        const record = () => {
          const text = document.body ? document.body.innerText : '';
          if (!text) return;
          let seen = [];
          try {
            seen = JSON.parse(window.sessionStorage.getItem(key) || '[]');
          } catch {
            seen = [];
          }
          let changed = false;
          for (const marker of watched) {
            if (text.includes(marker) && !seen.includes(marker)) {
              seen.push(marker);
              changed = true;
            }
          }
          if (changed) window.sessionStorage.setItem(key, JSON.stringify(seen));
        };
        const start = () => {
          record();
          const observer = new MutationObserver(record);
          observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
        };
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', start, { once: true });
        } else {
          start();
        }
      } catch {
        /* storage unavailable: nothing to record through */
      }
    },
    { key: FLASH_STORAGE_KEY, markers }
  );
}

async function flashSeen(page) {
  return page.evaluate((key) => {
    try {
      const raw = window.sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }, FLASH_STORAGE_KEY);
}

Given('a signed-in landlord with properties and a ledger on screen', async function () {
  this.landlord = await this.createDisposableIdentity({ confirmed: true });
  const session = await authState.newSignedInContext({
    browser: state.browser,
    origin: state.webBaseUrl,
    email: this.landlord.email,
    password: this.landlord.password,
  });
  this.extraContext = session.context;
  this.landlordPage = session.page;

  const stored = authState.sessionFromStorageState(session.storageState);
  assert.ok(stored && stored.access_token, 'the landlord must hold a real session');
  this.landlordToken = stored.access_token;

  // A property this landlord owns, created with their own cookie session (the
  // After hook deletes it with that state; deleting the account cascades too).
  const owned = await api.postProperty(
    this.probePayload({ address: 'Acceptance Probe Way Sign Out' }),
    { storageState: session.storageState }
  );
  assert.ok(
    owned.status === 201 && owned.body && owned.body.data && owned.body.data.id,
    `arrangement failed: the landlord's property was not created (HTTP ${owned.status})`
  );
  this.landlordProperty = owned.body.data;
  this.createdProperties.push({ id: this.landlordProperty.id, subject: { storageState: session.storageState } });

  // A ledger on screen: an entry recorded through the API with this
  // landlord's own cookie session, then shown in the Transactions view. The
  // description is unique so a flash is detectable. The row is registered
  // for the After hook's ledger sweep with the same state that created it.
  this.ledgerMarker = `Acceptance previous account ledger ${Date.now()}`;
  const recorded = await api.postTransaction(
    {
      propertyId: this.landlordProperty.id,
      date: '2026-11-05',
      description: this.ledgerMarker,
      category: 'Rental Income',
      type: 'income',
      amount: 4200,
    },
    { storageState: session.storageState }
  );
  assert.ok(
    recorded.status === 201 && recorded.body && recorded.body.data && recorded.body.data.id,
    `arrangement failed: the landlord's ledger entry was not recorded (HTTP ${recorded.status})`
  );
  this.createdTransactions.push({
    id: recorded.body.data.id,
    subject: { storageState: session.storageState },
  });
  this.ledgerEntries = [recorded.body.data];
  await shell.reload(this.landlordPage);
  await shell.waitForSidebarProperties(this.landlordPage);
  await shell.expectSidebarProperty(this.landlordPage, this.landlordProperty.name);
  await ledgerView.open(this.landlordPage);
  await ledgerView.expectTransactionVisible(this.landlordPage, this.ledgerEntries[0]);

  // The persisted property selection: choosing the property writes the store's
  // entry, which the sign-out must remove.
  await shell.selectProperty(this.landlordPage, this.landlordProperty.name);
  await waitFor(
    async () =>
      (await ledgerView.storedSelectedProperty(this.landlordPage)) === this.landlordProperty.id,
    {
      timeoutMs: 10_000,
      intervalMs: 250,
      label: 'the property selection to be persisted before the sign-out',
    }
  );
});

Then('the visible ledger, property list, and cached queries are cleared', async function () {
  const page = this.landlordPage;

  // The visible ledger and property list are gone: the signed-out document is
  // the sign-in surface and carries none of the previous landlord's content.
  assert.ok(signInPage.isSignInUrl(page), 'sign-out must have left the ledger for sign-in');
  assert.strictEqual(
    await page.locator('main table tbody tr').count(),
    0,
    'the visible ledger must hold no rows after sign-out'
  );
  assert.strictEqual(
    await page.getByText(this.ledgerMarker, { exact: false }).count(),
    0,
    'no ledger entry may remain on screen after sign-out'
  );
  assert.strictEqual(
    await page.getByRole('button', { name: /All Properties/ }).count(),
    0,
    'the property list must not remain on screen after sign-out'
  );

  // The in-memory property selection's persisted entry is removed.
  const selection = await ledgerView.storedSelectedProperty(page);
  assert.strictEqual(
    selection,
    null,
    `the selected-property storage entry (${LEDGER_PROPERTY_SELECTION_KEY}) must be removed, found "${selection}"`
  );

  // The ledger is server-backed now: nothing in this browser is the book,
  // and no ledger key may survive the sign-out. The selected-property entry
  // was asserted above; the ledger's own keys must be gone too.
  const transactionKeys = await ledgerView.storedTransactionKeys(page);
  assert.deepStrictEqual(
    transactionKeys,
    [],
    `no landlord-transactions* key may survive sign-out, found: ${transactionKeys.join(', ')}`
  );
  console.log(
    '[web-app] sign-out cleared the visible ledger, the property list, the selected property, ' +
      'and left no browser ledger key — the ledger lives on the server'
  );

  // The query cache is empty: the next account's first load is a fresh server
  // read that returns no rows — never the previous landlord's cached list. The
  // body is read inside the handler, while the document that owns it is alive.
  const next = await this.createDisposableIdentity({ confirmed: true });
  await installFlashDetector(this.extraContext, [this.landlordProperty.name, this.ledgerMarker]);

  const listResponse = new Promise((resolve) => {
    const onResponse = (response) => {
      const url = new URL(response.url());
      if (response.request().method() !== 'GET' || !isPropertiesUrl(url)) return;
      page.off('response', onResponse);
      resolve(
        response
          .json()
          .then((body) => ({ status: response.status(), body }))
          .catch(() => ({ status: response.status(), body: null }))
      );
    };
    page.on('response', onResponse);
  });

  await signInPage.submit(page, { email: next.email, password: next.password });
  await page.waitForURL((url) => url.pathname === '/overview', { timeout: signInPage.WAIT_MS });
  await shell.waitForShell(page);

  const response = await listResponse;
  assert.strictEqual(response.status, 200, 'the next account’s fresh list read must succeed');
  assert.ok(response.body, 'the fresh list response body must be readable');
  assert.strictEqual(response.body.success, true, 'the fresh list read must carry success true');
  assert.deepStrictEqual(
    response.body.data,
    [],
    'the next account must load an empty list — a cached previous-account list would mean the cache survived'
  );
  await shell.waitForSidebarProperties(page);
  assert.strictEqual(
    await page.getByText(this.landlordProperty.name, { exact: false }).count(),
    0,
    'the next account must not render the previous landlord’s property'
  );
});

Then("the next account does not see the previous landlord's data flash on screen", async function () {
  const page = this.landlordPage;
  const seen = await flashSeen(page);
  assert.deepStrictEqual(
    seen,
    [],
    `the next account's documents must never render the previous landlord's data, but saw: ${seen.join(', ')}`
  );

  // The previous landlord's server rows are gone from the picker; the next
  // account's screen shows its own empty state.
  await shell.expectSidebarPropertyAbsent(page, this.landlordProperty.name);
  assert.strictEqual(
    await page.getByText(this.ledgerMarker, { exact: false }).count(),
    0,
    'the previous ledger must not appear on the next account’s screen'
  );

  // The detector's record is scenario state; remove it so nothing survives.
  await page.evaluate((key) => window.sessionStorage.removeItem(key), FLASH_STORAGE_KEY);
  console.log('[web-app] the next account’s first paint carried none of the previous landlord’s data');
});


// ===========================================================================
// server-transactions: the server-backed ledger and the retired local ledger
// ===========================================================================
//
// The web-app delta's scenarios, one rule at a time:
//
//   - the ledger is read from the server after a reload, and its totals,
//     running balance, sorting, filters, and export derive from those rows,
//   - a failed fetch is the unreachable state, never the empty state, and
//     the offered retry recovers,
//   - a failed create keeps the form and reuses the line's id on retry,
//   - a failed delete keeps the row and names the failure inline,
//   - the undo window lives in memory, so a reload ends it,
//   - another device's load sees the committed deletion, while the first
//     session's in-memory snapshot is untouched,
//   - the populated legacy ledger is exported and discarded (the download is
//     captured and its rows read), and the malformed one is never imported.
//
// Every entry and property here is created through the authenticated API and
// removed by the After hook (list-and-delete), never through browser storage.
// The two legacy-notice scenarios are the only ones that seed the retired
// key; they clear it themselves and the storage sweep still names survivors.

const PESO = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'PHP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// Arrangement: an owned property, created through the API as the signed-in
// owner. The After hook deletes it (and the cascade takes nothing extra).
async function arrangeLedgerProperty(world, address) {
  const created = await world.postProbeProperty({ address });
  assert.ok(
    created.status === 201 && created.body && created.body.data && created.body.data.id,
    `arrangement failed: the ledger's property was not created (HTTP ${created.status})`
  );
  return created.body.data;
}

// Arrangement: a ledger entry through the API as the signed-in owner.
async function arrangeLedgerEntry(world, overrides) {
  const created = await world.postProbeTransaction(overrides);
  assert.ok(
    created.status === 201 && created.body && created.body.data && created.body.data.id,
    `arrangement failed: the ledger entry was not created (HTTP ${created.status})`
  );
  return assertTransactionRow(created.body.data, { label: 'arranged ledger entry' });
}

// The owner's complete fetched ledger, read through the API (unrecorded).
async function ownerLedgerRows(world) {
  const response = await world.fetchTransactionsListQuiet();
  const body = response.body;
  assert.ok(
    response.status === 200 && body && body.success === true && Array.isArray(body.data),
    'the owner’s ledger must be readable through the API'
  );
  for (const row of body.data) assertTransactionRow(row, { label: 'the owner’s ledger' });
  return body.data;
}

// The book's accumulation in the order the API returned it (date then id),
// which is the order the sheet's rail audits. Rounded to the cent because
// the rail prints money to two decimals.
function expectedBalancesByDescription(rows) {
  const balances = new Map();
  let running = 0;
  for (const row of rows) {
    running += row.type === 'income' ? row.amount : -row.amount;
    balances.set(row.description, Number(running.toFixed(2)));
  }
  return balances;
}

function sumsOf(rows) {
  let income = 0;
  let expenses = 0;
  for (const row of rows) {
    if (row.type === 'income') income += row.amount;
    else expenses += row.amount;
  }
  return {
    income: Number(income.toFixed(2)),
    expenses: Number(expenses.toFixed(2)),
    net: Number((income - expenses).toFixed(2)),
  };
}

// --- The ledger lists the owner's entries after a reload ---

When('the landlord reloads the ledger', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await ledgerView.open(page);
  // The ledger page itself is reloaded: the rows must come back from the
  // server, not from anything the document held.
  await shell.reload(page);
  await page
    .locator('main')
    .getByRole('heading', { name: /Transactions/ })
    .first()
    .waitFor({ state: 'visible', timeout: 20_000 });
});

Then('the entries are listed from the server', async function () {
  const page = requirePage(this);
  const rows = await ownerLedgerRows(this);
  for (const entry of this.reloadEntries) {
    assert.ok(
      rows.some((row) => row.id === entry.id),
      `the entry ${entry.id} must be listed by the API after the reload`
    );
    await ledgerView.expectTransactionVisible(page, entry);
  }
  assert.strictEqual(
    await ledgerView.storedTransactions(page),
    null,
    'the ledger must be read from the server, never from browser storage'
  );
});

Then('the totals, running balance, sorting, filters, and export reflect those rows', async function () {
  const page = requirePage(this);
  const rows = await ownerLedgerRows(this);

  // The totals strip totals the displayed slice — at rest, the whole book.
  const sums = sumsOf(rows);
  const stripText = await ledgerView.totalsStrip(page).innerText();
  for (const [label, value] of [
    ['income', sums.income],
    ['expenses', sums.expenses],
    ['net', sums.net],
  ]) {
    assert.ok(
      stripText.includes(PESO.format(value)),
      `the totals strip must print the ${label} (${PESO.format(value)}), saw: "${stripText.trim()}"`
    );
  }

  // The running balance: the book's own accumulation, per displayed row.
  const byDescription = expectedBalancesByDescription(rows);
  const displayed = await ledgerView.displayedTransactionDescriptions(page);
  const balances = await ledgerView.balanceColumnValues(page);
  assert.deepStrictEqual(
    balances,
    displayed.map((description) => byDescription.get(description)),
    'the running balance must accumulate over the fetched rows in the displayed order'
  );

  // Sorting: one Date click flips the sheet to newest-first.
  await ledgerView.sortByColumn(page, 'Date');
  const dateByDescription = new Map(rows.map((row) => [row.description, row.date]));
  const sortedDates = (await ledgerView.displayedTransactionDescriptions(page)).map((description) =>
    dateByDescription.get(description)
  );
  for (let index = 1; index < sortedDates.length; index += 1) {
    assert.ok(
      sortedDates[index - 1] >= sortedDates[index],
      `one Date click must display newest-first (saw ${sortedDates.join(', ')})`
    );
  }

  // Filters: the search narrows the sheet to the matching row and says how
  // many of the book it shows.
  const target = rows[0];
  await ledgerView.search(page, target.description);
  assert.deepStrictEqual(
    await ledgerView.displayedTransactionDescriptions(page),
    [target.description],
    'the search filter must display exactly the matching entry'
  );
  const caption = (await page.locator('main header p').first().innerText()).trim();
  assert.strictEqual(
    caption,
    `1 of ${rows.length} entries`,
    'the count caption must name the displayed slice against the book'
  );
  await ledgerView.clearSearch(page);
  await ledgerView.expectTransactionVisible(page, target);

  // Export: the header writes the displayed (unfiltered) book as CSV.
  const { filename, content } = await ledgerView.exportLedgerCsv(page);
  assert.match(filename, /^landlord-ledger-all-entries-.*\.csv$/, `unexpected export name: ${filename}`);
  const lines = content.split(/\r?\n/);
  assert.strictEqual(lines[0], 'Date,Description,Category,Type,Amount,Property', 'the export header');
  assert.strictEqual(
    lines.length,
    rows.length + 1,
    `the export must carry one line per fetched row (${lines.length} lines for ${rows.length} rows)`
  );
  for (const row of rows) {
    assert.ok(
      content.includes(row.description),
      `the export must carry the fetched row "${row.description}"`
    );
  }
  console.log(
    `[web-app] ${rows.length} fetched row(s) drove the totals, rail, sort, filters, and the export`
  );
});

// --- A failed fetch is never the empty state ---

Given('the API cannot be reached', async function () {
  // Arrangement precedes the break: a property and an entry the retry can
  // recover to, created through the API while it is still reachable.
  this.unreachableProperty = await arrangeLedgerProperty(
    this,
    'Acceptance Probe Way Ledger Unreachable'
  );
  this.unreachableEntry = await arrangeLedgerEntry(this, {
    propertyId: this.unreachableProperty.id,
    date: '2026-03-02',
    description: `${this.unreachableProperty.name} rent`,
    category: 'Rental Income',
    type: 'income',
    amount: 310.25,
  });

  // The failure is the test's own, and it is observable: every ledger
  // request the page makes is aborted before it leaves the browser.
  this.abortedLedgerRequests = [];
  const page = requirePage(this);
  await ledgerView.breakTransactionsReachability(page, {
    onAbort: (request) => this.abortedLedgerRequests.push(request),
  });
  await shell.open(page);
});

When('the ledger loads', async function () {
  const page = requirePage(this);
  await ledgerView.open(page);
  await ledgerView.expectUnreachableLedgerState(page);
  await ledgerView.expectUnreachableLedgerStripState(page);
  await waitFor(
    () => this.abortedLedgerRequests.some((request) => request.method === 'GET'),
    {
      timeoutMs: 20_000,
      intervalMs: 100,
      label: 'a ledger read aborted by the test',
    }
  );
});

Then('the unreachable state names the failure and offers a retry', async function () {
  const page = requirePage(this);
  const sheet = await ledgerView.expectUnreachableLedgerState(page);
  const strip = await ledgerView.expectUnreachableLedgerStripState(page);

  for (const [label, state] of [
    ['the sheet', sheet],
    ['the totals strip', strip],
  ]) {
    const line = (await state.innerText()).trim();
    assert.match(line, /unreachab/i, `${label}'s state must name the problem`);
    assert.match(line, /try again|retry/i, `${label}'s state must name the recovery`);
    assert.strictEqual(
      await state.getAttribute('role'),
      'status',
      `${label}'s state must announce itself as a status`
    );
  }
  await ledgerView.totalsStrip(page)
    .getByRole('button', { name: 'Try again', exact: true })
    .waitFor({ state: 'visible', timeout: 20_000 });
});

Then('the empty state is not shown', async function () {
  const page = requirePage(this);

  // While the fetch fails, the sheet and strip say so and print no claim of
  // emptiness: no "No entries" line, no ₱0.00 figure.
  assert.strictEqual(
    await page.locator('main').getByText('No entries', { exact: true }).count(),
    0,
    'the empty state must never stand in for a failed fetch'
  );
  assert.strictEqual(
    await ledgerView.entryRows(page).count(),
    0,
    'a failed fetch must not print entry rows'
  );
  const stripText = await ledgerView.totalsStrip(page).innerText();
  assert.ok(
    !stripText.includes('₱'),
    `the strip must print no money figure while the fetch fails, saw: "${stripText.trim()}"`
  );

  // The offered retry is a real recovery: lift the break, press it, and the
  // entry the API holds appears.
  await ledgerView.restoreTransactionsReachability(page);
  await ledgerView.totalsStrip(page)
    .getByRole('button', { name: 'Try again', exact: true })
    .click();
  await ledgerView.expectTransactionVisible(page, this.unreachableEntry);
  await waitFor(
    async () => (await ledgerView.totalsStrip(page).innerText()).includes('₱'),
    {
      timeoutMs: 20_000,
      intervalMs: 100,
      label: 'the totals strip to print money after the retry',
    }
  );
  console.log('[web-app] a failed ledger fetch mounted the unreachable state; the retry recovered the rows');
});

// --- A failed create keeps the form populated ---

When('the landlord submits a new entry', async function () {
  const page = requirePage(this);

  // The line the form will hold: a probe description and the arranged
  // property, with every field filled so a lost value is observable.
  this.pendingFormEntry = {
    type: 'income',
    propertyName: this.unreachableProperty.name,
    date: '2026-04-01',
    description: `${this.unreachableProperty.name} deposit`,
    category: 'Rental Income',
    amount: 845.5,
  };
  this.probeTransactionDescriptions.push(this.pendingFormEntry.description);

  this.createAttemptBodies = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !ledgerView.isTransactionsUrl(request.url())) return;
    try {
      this.createAttemptBodies.push(request.postDataJSON());
    } catch {
      /* a body the test cannot read proves nothing here */
    }
  });

  await transactionForm.open(page);
  await transactionForm.fill(page, this.pendingFormEntry);
  await transactionForm.submit(page);
  await transactionForm.expectInlineError(page);
  await waitFor(() => this.abortedLedgerRequests.some((request) => request.method === 'POST'), {
    timeoutMs: 20_000,
    intervalMs: 100,
    label: 'the create refused by the test',
  });
});

Then('the form keeps its values', async function () {
  const page = requirePage(this);
  const entry = this.pendingFormEntry;
  await transactionForm.expectOpen(page);
  const values = await transactionForm.values(page);

  assert.strictEqual(values.description, entry.description, 'the description must survive the failure');
  assert.strictEqual(values.amount, String(entry.amount), 'the amount must survive the failure');
  assert.strictEqual(values.date, entry.date, 'the date must survive the failure');
  assert.strictEqual(values.category, entry.category, 'the chosen category must survive the failure');
  assert.match(values.property, new RegExp(entry.propertyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    'the chosen property must survive the failure');
  assert.strictEqual(values.type, 'income', 'the chosen type must survive the failure');
  assert.strictEqual(await transactionForm.descriptionInput(page).inputValue(), entry.description);
});

Then('an inline error names the failure and the recovery', async function () {
  const page = requirePage(this);
  const message = await transactionForm.expectInlineError(page, /not recorded/i);
  assert.match(message, /unreachable|try again/i, 'the inline error must name the recovery');

  // Prove the recovery: the route is lifted, Record is pressed again, and
  // the retry sends the very id the first attempt minted — the server then
  // holds exactly one row under that id.
  assert.ok(this.createAttemptBodies.length >= 1, 'the failed create must have sent a request');
  const firstBody = this.createAttemptBodies[0];
  await ledgerView.restoreTransactionsReachability(page);

  const responseSeen = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && ledgerView.isTransactionsUrl(response.url()),
    { timeout: 20_000 }
  );
  await transactionForm.submit(page);
  const response = await responseSeen;
  assert.strictEqual(response.status(), 201, `the retry must create the row (got ${response.status()})`);
  const body = await response.json();
  assert.ok(body && body.data && body.data.id, 'the retry must answer with the created row');
  assert.strictEqual(body.data.id, firstBody.id, 'the retry must reuse the line’s original id');
  await transactionForm.expectClosed(page);

  assert.strictEqual(this.createAttemptBodies.length, 2, 'the retry is one more request, no twins');
  assert.strictEqual(
    this.createAttemptBodies[1].id,
    firstBody.id,
    'both attempts must carry the same client id'
  );
  this.createdTransactionIds.push(body.data.id);

  const rows = await ownerLedgerRows(this);
  const matching = rows.filter((row) => row.id === firstBody.id);
  assert.strictEqual(matching.length, 1, `the id ${firstBody.id} must be held once, found ${matching.length}`);
  assert.strictEqual(matching[0].description, this.pendingFormEntry.description);
  console.log('[web-app] a failed create kept every field and the retry created one row under the same id');
});

// --- A failed delete keeps the row ---

Given('the API refuses the delete', async function () {
  const property = await arrangeLedgerProperty(this, 'Acceptance Probe Way Ledger Delete Failure');
  this.deleteTargetEntry = await arrangeLedgerEntry(this, {
    propertyId: property.id,
    date: '2026-03-16',
    description: `${property.name} utilities`,
    category: 'Utilities',
    type: 'expense',
    amount: 64.5,
  });

  const page = requirePage(this);
  await shell.open(page);
  await ledgerView.open(page);
  await ledgerView.expectTransactionVisible(page, this.deleteTargetEntry);

  // Only the delete is refused; the reads stay up so the row can be shown.
  this.abortedLedgerRequests = [];
  await ledgerView.breakTransactionsReachability(page, {
    methods: ['DELETE'],
    onAbort: (request) => this.abortedLedgerRequests.push(request),
  });
});

When('the landlord deletes an entry', async function () {
  const page = requirePage(this);
  await ledgerView.confirmDeleteEntry(page, this.deleteTargetEntry.description);
  await waitFor(() => this.abortedLedgerRequests.some((request) => request.method === 'DELETE'), {
    timeoutMs: 20_000,
    intervalMs: 100,
    label: 'the delete refused by the test',
  });
});

Then('the row remains visible', async function () {
  const page = requirePage(this);
  await ledgerView.expectTransactionVisible(page, this.deleteTargetEntry);
  assert.ok(
    (await ledgerView.displayedTransactionDescriptions(page)).includes(this.deleteTargetEntry.description),
    'the refused delete must leave its row in the sheet'
  );
  const rows = await ownerLedgerRows(this);
  assert.ok(
    rows.some((row) => row.id === this.deleteTargetEntry.id),
    'the refused delete must leave the row on the server too'
  );
});

Then('an error names the failure', async function () {
  const page = requirePage(this);
  const alert = page.locator('main').getByRole('alert').filter({ hasText: /not deleted/i }).first();
  await alert.waitFor({ state: 'visible', timeout: 20_000 });
  const message = (await alert.innerText()).trim();
  assert.match(message, /still in the book/i, 'the error must say the row was kept');
  console.log('[web-app] a refused delete kept its row and printed the failure inline');
});

// --- The undo window ends with a reload ---

Given('a landlord deleted an entry', async function () {
  const property = await arrangeLedgerProperty(this, 'Acceptance Probe Way Ledger Undo');
  this.deletedEntry = await arrangeLedgerEntry(this, {
    propertyId: property.id,
    date: '2026-03-17',
    description: `${property.name} rent March`,
    category: 'Rental Income',
    type: 'income',
    amount: 210.75,
  });

  const page = requirePage(this);
  await shell.open(page);
  await ledgerView.open(page);
  await ledgerView.expectTransactionVisible(page, this.deletedEntry);

  // The other device's signed-in session is warmed before the deletion, so
  // the only work inside the five-second window is its own load of the
  // ledger. It sees the row first, which makes the deletion observable.
  this.extraContext = await authState.newContextForIdentity(state.browser, {
    origin: state.webBaseUrl,
    identity: 'primary',
  });
  this.observerPage = await this.extraContext.newPage();
  await shell.open(this.observerPage);
  await ledgerView.open(this.observerPage);
  await ledgerView.expectTransactionVisible(this.observerPage, this.deletedEntry);

  // The delete commits at once and opens the in-memory five-second window.
  await ledgerView.deleteEntry(page, this.deletedEntry.description);
});

When('the landlord reloads the page before restoring it', async function () {
  const page = requirePage(this);
  await shell.reload(page);
  await page
    .locator('main')
    .getByRole('heading', { name: /Transactions/ })
    .first()
    .waitFor({ state: 'visible', timeout: 20_000 });
});

Then('the entry remains deleted', async function () {
  const page = requirePage(this);
  const rows = await ownerLedgerRows(this);
  assert.ok(
    !rows.some((row) => row.id === this.deletedEntry.id),
    `the deleted entry ${this.deletedEntry.id} must stay gone on the server`
  );
  assert.ok(
    !(await ledgerView.displayedTransactionDescriptions(page)).includes(this.deletedEntry.description),
    'the reloaded ledger must not display the deleted entry'
  );
});

Then('no undo is offered', async function () {
  const page = requirePage(this);
  const offer = await ledgerView.countUndoOffer(page);
  assert.strictEqual(offer.undo, 0, 'a reload must drop the undo snapshot');
  assert.strictEqual(offer.deletedLine, 0, 'a reload must drop the "Entry deleted" line');
});

// --- Another device sees the deletion immediately ---

When('another signed-in session loads the ledger', async function () {
  assert.ok(this.observerPage, 'the other signed-in session must have been warmed');
  await shell.reload(this.observerPage);
  await this.observerPage
    .locator('main')
    .getByRole('heading', { name: /Transactions/ })
    .first()
    .waitFor({ state: 'visible', timeout: 20_000 });
});

Then('it does not list the entry', async function () {
  const displayed = await ledgerView.displayedTransactionDescriptions(this.observerPage);
  assert.ok(
    !displayed.includes(this.deletedEntry.description),
    'the other signed-in session must not list the committed deletion'
  );
  const rows = await ownerLedgerRows(this);
  assert.ok(
    !rows.some((row) => row.id === this.deletedEntry.id),
    'the deletion is committed on the server, not only in the first document'
  );
});

Then('the first session still holds the undo snapshot', async function () {
  const page = requirePage(this);
  await ledgerView.expectUndoOffered(page);
  console.log('[web-app] the committed delete reached another session; the first session’s undo stayed in memory');
});

// --- A populated legacy ledger is exported and discarded ---

Given('the browser holds entries from the old local ledger', async function () {
  // The exemption: this scenario may write the retired key, and it clears
  // it itself (the After sweep still runs and names any survivor).
  this.legacyLedgerExempt = true;
  this.legacyProperty = await arrangeLedgerProperty(this, 'Acceptance Probe Way Legacy Export');
  const stamp = Date.now();
  this.legacyEntries = [
    {
      id: `probe-legacy-${stamp}-1`,
      date: '2026-09-01',
      description: 'Old ledger rent September',
      category: 'Rental Income',
      type: 'income',
      amount: 1234.5,
      property: this.legacyProperty.id,
    },
    {
      id: `probe-legacy-${stamp}-2`,
      date: '2026-09-08',
      description: 'Old ledger repair September',
      category: 'Maintenance & Repairs',
      type: 'expense',
      amount: 89.25,
      property: this.legacyProperty.id,
    },
  ];

  const page = requirePage(this);
  await shell.open(page);
  await ledgerView.seedLegacyLedger(page, this.legacyEntries, { exempt: this.legacyLedgerExempt });
  assert.deepStrictEqual(
    await ledgerView.storedTransactions(page),
    this.legacyEntries,
    'the browser must hold the old ledger before the notice reads it'
  );
});

When('the landlord opens the ledger', async function () {
  await ledgerView.open(requirePage(this));
});

Then('the app offers a legacy CSV export and states that the entries are not imported', async function () {
  const page = requirePage(this);
  const notice = await ledgerView.expectLegacyNotice(page, 'readable');
  const text = await notice.innerText();
  assert.match(
    text,
    new RegExp(`${this.legacyEntries.length} old entries`),
    'the notice must name how many old entries the browser holds'
  );
  assert.match(text, /not imported/i, 'the notice must state that the entries are not imported');
  await notice
    .getByRole('button', { name: 'Export old entries (CSV)', exact: true })
    .waitFor({ state: 'visible', timeout: 20_000 });
});

When('the landlord exports and continues', async function () {
  const page = requirePage(this);
  this.legacyDownload = await ledgerView.exportLegacyLedger(page);
});

Then('the old key is cleared', async function () {
  const page = requirePage(this);
  assert.strictEqual(
    await ledgerView.storedLegacyLedgerRaw(page),
    null,
    'the export must clear the retired landlord-transactions key'
  );
  assert.deepStrictEqual(
    await ledgerView.storedTransactionKeys(page),
    [],
    'no ledger key may survive the export and discard'
  );
  assert.strictEqual(
    await ledgerView.legacyNotice(page).count(),
    0,
    'the offer must not return after the discard'
  );
});

Then('the server ledger starts empty', async function () {
  const page = requirePage(this);
  const { filename, content } = this.legacyDownload;
  assert.match(filename, /^landlord-legacy-ledger-.*\.csv$/, `unexpected legacy export name: ${filename}`);

  // The downloaded file is the old export: header, then one row per old
  // entry in its old columns, with the property's printed name.
  const lines = content.split(/\r?\n/);
  assert.strictEqual(lines[0], 'Date,Description,Category,Type,Amount,Property', 'the legacy CSV header');
  assert.strictEqual(
    lines.length,
    this.legacyEntries.length + 1,
    `the legacy CSV must carry one line per old entry, saw ${lines.length} line(s)`
  );
  this.legacyEntries.forEach((entry, index) => {
    const expected = [
      entry.date,
      entry.description,
      entry.category,
      entry.type,
      String(entry.amount),
      this.legacyProperty.name,
    ].join(',');
    assert.strictEqual(lines[index + 1], expected, `the legacy CSV row ${index + 1}`);
  });

  // Nothing was imported: the server ledger is empty, and the sheet shows
  // no old entry.
  const rows = await ownerLedgerRows(this);
  assert.deepStrictEqual(rows, [], 'the server ledger must start empty — the old entries are never imported');
  assert.deepStrictEqual(
    await ledgerView.displayedTransactionDescriptions(page),
    [],
    'the sheet must not display any old entry'
  );
  console.log(
    `[web-app] the legacy export wrote ${this.legacyEntries.length} row(s) to ${filename}; nothing was imported`
  );
});

// --- A malformed legacy ledger is not imported ---

Given('the old local ledger holds unreadable data', async function () {
  this.legacyLedgerExempt = true;
  const page = requirePage(this);
  await shell.open(page);
  this.malformedLegacyRaw = '{"entries": [ this is not json';
  await ledgerView.seedLegacyLedgerRaw(page, this.malformedLegacyRaw, {
    exempt: this.legacyLedgerExempt,
  });
  assert.strictEqual(
    await ledgerView.storedLegacyLedgerRaw(page),
    this.malformedLegacyRaw,
    'the browser must hold the unreadable payload before the notice reads it'
  );
});

Then('the app says the old data cannot be read', async function () {
  const page = requirePage(this);
  const notice = await ledgerView.expectLegacyNotice(page, 'malformed');
  const text = await notice.innerText();
  assert.match(text, /cannot be read/i, 'the notice must name the unreadable data');
  assert.match(text, /not imported/i, 'the notice must state that nothing is imported');
  assert.strictEqual(
    await notice.getByRole('button', { name: 'Export old entries (CSV)' }).count(),
    0,
    'unreadable data has nothing honest to export'
  );
});

Then('nothing is imported', async function () {
  const page = requirePage(this);

  const rows = await ownerLedgerRows(this);
  assert.deepStrictEqual(rows, [], 'an unreadable legacy payload must import nothing');
  assert.deepStrictEqual(
    await ledgerView.displayedTransactionDescriptions(page),
    [],
    'the sheet must not display anything from the unreadable payload'
  );

  // The explicit discard: the unreadable data can still be cleared, and the
  // scenario clears its own exempt key before the sweep runs.
  await ledgerView.discardLegacyLedger(page, { readable: false });
  assert.strictEqual(
    await ledgerView.storedLegacyLedgerRaw(page),
    null,
    'the explicit discard must clear the unreadable payload'
  );
  assert.deepStrictEqual(await ledgerView.storedTransactionKeys(page), []);
  console.log('[web-app] unreadable legacy data was named, imported nothing, and was discarded explicitly');
});

// --- The property delete confirmation names the ledger entries ---
//
// This Given also arranges the properties capability's cascade scenario: one
// property with entries (the subject), a second property with its own entry
// (the contrast that must remain), and a third with none (the zero case).

Given('a property has ledger entries', async function () {
  this.ledgerProperty = await arrangeLedgerProperty(this, 'Acceptance Probe Way Ledger Cascade');
  this.ledgerPropertyEntries = [];
  for (const overrides of [
    { date: '2026-05-01', amount: 1500, type: 'income', category: 'Rental Income' },
    { date: '2026-05-02', amount: 220.5, type: 'expense', category: 'Utilities' },
    { date: '2026-05-03', amount: 310.25, type: 'income', category: 'Late Fees' },
  ]) {
    this.ledgerPropertyEntries.push(
      await arrangeLedgerEntry(this, { propertyId: this.ledgerProperty.id, ...overrides })
    );
  }

  this.otherLedgerProperty = await arrangeLedgerProperty(
    this,
    'Acceptance Probe Way Ledger Cascade Other'
  );
  this.otherLedgerEntry = await arrangeLedgerEntry(this, {
    propertyId: this.otherLedgerProperty.id,
    date: '2026-05-04',
    amount: 99.5,
    type: 'expense',
    category: 'Property Insurance',
  });

  this.zeroLedgerProperty = await arrangeLedgerProperty(
    this,
    'Acceptance Probe Way Ledger Cascade Empty'
  );

  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.ledgerProperty.name);
  await propertiesView.expectProperty(page, this.otherLedgerProperty.name);
  await propertiesView.expectProperty(page, this.zeroLedgerProperty.name);
});

When('the operator asks to delete the property', async function () {
  const page = requirePage(this);
  this.propertyConfirm = await propertiesView.askDeleteProperty(page, this.ledgerProperty.name);
});

Then('the confirmation names the ledger entries that will be deleted', async function () {
  const page = requirePage(this);

  // The count comes from the loaded ledger; wait for it rather than reading
  // the "still loading" copy as if it were a count.
  await waitFor(
    async () => /Its 3 ledger entries will be deleted with it\./i.test(await this.propertyConfirm.innerText()),
    {
      timeoutMs: 20_000,
      intervalMs: 100,
      label: 'the confirmation to name the property’s three ledger entries',
    }
  );

  // The zero case: a property with no entries says so, and never claims a
  // loss it does not have.
  await propertiesView.cancelPropertyDelete(page, this.ledgerProperty.name);
  const zeroConfirm = await propertiesView.askDeleteProperty(page, this.zeroLedgerProperty.name);
  await waitFor(
    async () => /No ledger entries are recorded against it\./i.test(await zeroConfirm.innerText()),
    {
      timeoutMs: 20_000,
      intervalMs: 100,
      label: 'the confirmation to name the empty ledger',
    }
  );
  await propertiesView.cancelPropertyDelete(page, this.zeroLedgerProperty.name);
  console.log('[web-app] the property confirmation named 3 ledger entries; the empty property claimed none');
});
