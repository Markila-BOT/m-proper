'use strict';

// Step definitions for the transactions capability (the server-transactions
// delta). The 13 scenarios cover, one rule at a time:
//
//   - the owner-scoped list (date then id, no owner on the wire),
//   - reload persistence: the ledger is read from the server,
//   - create validation: the owned property, the calendar date, the amount,
//     the description/category/type, and the 400/404/401 statuses,
//   - the owner-scoped id that makes a create idempotent and restore possible,
//   - owner-scoped delete,
//   - the closed direct Data API path,
//   - the date and amount representation.
//
// Every request carries the harness's cookie session — test owner A through
// `seededSubject('primary')`, test owner B through `seededSubject('second')`,
// each in its own jar. No request carries a Bearer credential; the only Bearer
// use is the Data API probe, where the landlord's token is the credential the
// closed table must refuse.
//
// Rows and the properties they hang from are created through the authenticated
// API and deleted in the After hook (`removeScenarioTransactions`, then
// `removeScenarioSmokeRows`) by list-and-delete — never by SQL or storage.

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Given, When, Then } = require('@cucumber/cucumber');

const { assertEnvelope, assertTransactionRow } = require('../support/api-shapes');
const { queryTransactionsDirectly } = require('../support/data-api-probe');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const ledgerView = require('../pages/ledger-view');

// --- shared readers ---

// Every ledger row in a response, with the shape every row must satisfy: the
// camelCase fields, a real calendar day, a positive two-decimal amount, and no
// owner on the wire.
function listedEntries(response, label) {
  const body = assertEnvelope(response, { status: 200, success: true });
  assert.ok(Array.isArray(body.data), `${label}: data must be an array of ledger entries`);
  for (const row of body.data) {
    assertTransactionRow(row, { label });
  }
  return body.data;
}

// The API's list order: `date`, then `id` within a date. Both are compared as
// strings — a calendar day and a uuid both sort lexicographically.
function assertDateThenIdOrder(rows, label) {
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1];
    const current = rows[index];
    const ordered =
      previous.date < current.date ||
      (previous.date === current.date && previous.id <= current.id);
    assert.ok(
      ordered,
      `${label}: rows must be ordered by date then id (row ${index} broke the order: ` +
        `${previous.date}/${previous.id} then ${current.date}/${current.id})`
    );
  }
}

// The ledger rows a named seeded owner holds, read quietly (not recorded).
async function entriesOwnedBy(world, identity) {
  const subject = await world.seededSubject(identity);
  const response = await world.fetchTransactionsListQuiet(subject);
  return listedEntries(response, `the ${identity} owner’s ledger`);
}

// Arrangement: a property the named owner holds, created through the
// authenticated API with that owner's own cookie session. The After hook
// deletes it (and, with it, anything the cascade takes).
async function arrangeOwnedProperty(world, { identity = null, address }) {
  const response = identity
    ? await world.postProbePropertyAs(identity, { address })
    : await world.postProbeProperty({ address });
  assert.ok(
    response.status === 201 && response.body && response.body.data && response.body.data.id,
    `arrangement failed: ${identity || 'the primary'} owner's property was not created (HTTP ${response.status})`
  );
  return response.body.data;
}

// The owners whose ledger this scenario wrote to, so "no entry is persisted"
// looks in every ledger a wrongly-persisted row could land in.
function ownersInPlay(world) {
  const names = new Set(['primary']);
  for (const entry of world.transactionSubjects || []) {
    if (entry.subject && entry.subject.identity) names.add(entry.subject.identity);
  }
  return [...names];
}

// ===========================================================================
// Rule: Ledger entries are owner-scoped API rows
// ===========================================================================

Given('two landlord accounts each own ledger entries', async function () {
  // Two real owners, two real cookie sessions: owner A's property and entry,
  // then owner B's, each created with the owner who holds it.
  this.firstProperty = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Owner A',
  });
  this.secondProperty = await arrangeOwnedProperty(this, {
    identity: 'second',
    address: 'Acceptance Probe Way Ledger Owner B',
  });

  const firstEntry = await this.postProbeTransaction({
    propertyId: this.firstProperty.id,
    date: '2026-03-02',
    type: 'income',
    amount: 1000.5,
  });
  const secondEntry = await this.postProbeTransactionAs('second', {
    propertyId: this.secondProperty.id,
    date: '2026-03-03',
    type: 'expense',
    amount: 250.25,
  });
  for (const [label, response] of [
    ['the first landlord’s entry', firstEntry],
    ['the second landlord’s entry', secondEntry],
  ]) {
    assert.ok(
      response.status === 201 && response.body && response.body.data && response.body.data.id,
      `arrangement failed: ${label} was not created (HTTP ${response.status})`
    );
    assertTransactionRow(response.body.data, { label });
  }
  this.firstLedgerEntry = firstEntry.body.data;
  this.secondLedgerEntry = secondEntry.body.data;
  this.listSubject = await this.seededSubject('primary');
});

When('one landlord requests the ledger list', async function () {
  // The first landlord (test owner A), with A's own cookie session.
  this.listSubject = this.listSubject || (await this.seededSubject('primary'));
  await this.getTransactionsList(this.listSubject);
});

Then("the response contains only that landlord's entries", async function () {
  const rows = listedEntries(this.lastResponse(), 'the first landlord’s ledger');
  const ids = rows.map((row) => row.id);

  assert.ok(ids.includes(this.firstLedgerEntry.id), "the first landlord's own entry must be listed");
  assert.ok(
    !ids.includes(this.secondLedgerEntry.id),
    "the other landlord's entry must never appear in the first landlord's list"
  );

  // The order the API promises, over the complete owner set.
  assertDateThenIdOrder(rows, 'the first landlord’s ledger');

  // The owner is not on the wire: the shape check forbids any owner field, and
  // the second owner's row (which exists) is absent from A's response.
  const otherRows = await entriesOwnedBy(this, 'second');
  assert.ok(
    otherRows.some((row) => row.id === this.secondLedgerEntry.id),
    'the second landlord must still see their own entry with their own cookie session'
  );
  console.log(
    `[transactions] the owner's ledger returned ${rows.length} row(s), ordered date then id, with no owner on the wire`
  );
});

Then("the other landlord's entries are absent", async function () {
  const response = this.lastResponse();
  assert.ok(
    !response.text.includes(this.secondLedgerEntry.id),
    'the raw response must not even name the other landlord’s entry id'
  );
  assert.ok(
    !response.text.includes(this.secondLedgerEntry.description),
    'the raw response must not carry the other landlord’s entry'
  );
});

Given('a landlord created entries through the API', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Reload',
  });
  this.reloadEntries = [];
  for (const overrides of [
    { date: '2026-03-01', type: 'income', amount: 900.25, category: 'Rent' },
    { date: '2026-03-04', type: 'expense', amount: 120.5, category: 'Maintenance' },
  ]) {
    const created = await this.postProbeTransaction({ propertyId: property.id, ...overrides });
    const body = assertEnvelope(created, { status: 201, success: true });
    this.reloadEntries.push(assertTransactionRow(body.data, { label: 'arranged ledger entry' }));
  }
});

When('the landlord reloads the application', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await shell.reload(page);
});

Then('the entries are still listed from the server', async function () {
  const page = requirePage(this);

  // The server really holds them, read back through the API as the owner.
  const rows = listedEntries(await this.fetchTransactionsListQuiet(), 'the owner’s ledger');
  for (const entry of this.reloadEntries) {
    assert.ok(
      rows.some((row) => row.id === entry.id),
      `the entry ${entry.id} must be listed by the API after the reload`
    );
  }

  // And the app shows them from that server read, not from a browser store.
  await ledgerView.open(page);
  for (const entry of this.reloadEntries) {
    await ledgerView.expectTransactionVisible(page, entry);
  }
  assert.strictEqual(
    await ledgerView.storedTransactions(page),
    null,
    'the ledger must be read from the server, never from browser storage'
  );
});

// ===========================================================================
// Rule: Creating an entry validates the property, date, and amount
// ===========================================================================

Given('a signed-in landlord owns a property', async function () {
  this.ownedProperty = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Create',
  });
});

When('the landlord creates an entry for that property with a positive two-decimal amount', async function () {
  this.createdEntryPayload = this.ledgerPayload({
    propertyId: this.ownedProperty.id,
    date: '2026-03-01',
    category: 'Rent',
    type: 'income',
    amount: 1450.5,
  });
  await this.postTransaction(this.createdEntryPayload);
});

Then('the API returns 201 with the created entry', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 201, success: true });
  const created = assertTransactionRow(body.data, { label: 'created ledger entry' });

  // The created row is the submitted row: same property, calendar day,
  // description, category, type, and amount — and it carries its own id and
  // creation time, with the owner kept server-side.
  assert.strictEqual(created.propertyId, this.createdEntryPayload.propertyId, 'propertyId must round-trip');
  assert.strictEqual(created.date, this.createdEntryPayload.date, 'date must round-trip');
  assert.strictEqual(
    created.description,
    this.createdEntryPayload.description,
    'description must round-trip'
  );
  assert.strictEqual(created.category, this.createdEntryPayload.category, 'category must round-trip');
  assert.strictEqual(created.type, this.createdEntryPayload.type, 'type must round-trip');
  assert.strictEqual(created.amount, this.createdEntryPayload.amount, 'amount must round-trip');
  this.createdEntry = created;
});

Then('the entry is listed for that owner', async function () {
  const rows = listedEntries(await this.fetchTransactionsListQuiet(), 'the creator’s ledger');
  const row = rows.find((candidate) => candidate.id === this.createdEntry.id);
  assert.ok(row, `the created entry ${this.createdEntry.id} must appear in the creator's ledger`);
  assert.strictEqual(row.propertyId, this.createdEntryPayload.propertyId, 'listed propertyId must match');
  assert.strictEqual(row.date, this.createdEntryPayload.date, 'listed date must match');
  assert.strictEqual(row.description, this.createdEntryPayload.description, 'listed description must match');
  assert.strictEqual(row.category, this.createdEntryPayload.category, 'listed category must match');
  assert.strictEqual(row.type, this.createdEntryPayload.type, 'listed type must match');
  assert.strictEqual(row.amount, this.createdEntryPayload.amount, 'listed amount must match');
});

Given('a signed-in landlord creates an entry with no property', async function () {
  // The field is absent, not empty: the requirement names a missing
  // `propertyId`, and the API must answer 400 rather than guess the property.
  const payload = this.ledgerPayload({ date: '2026-03-05' });
  delete payload.propertyId;
  await this.postTransaction(payload);
});

Then('the API returns 400 with success false', async function () {
  assert.ok(this.responses.length > 0, 'no request has been made yet');
  for (const response of this.responses) {
    const body = assertEnvelope(response, { status: 400, success: false });
    assert.ok(!('data' in body), 'the 400 refusal must carry no data');
  }
});

Given('a signed-in landlord names a property it does not own', async function () {
  // The second owner's property, named by the primary owner — a real row the
  // caller cannot see, so 404 and not 400 is the answer.
  this.foreignProperty = await arrangeOwnedProperty(this, {
    identity: 'second',
    address: 'Acceptance Probe Way Ledger Foreign',
  });
  this.pendingEntryPayload = this.ledgerPayload({
    propertyId: this.foreignProperty.id,
    date: '2026-03-06',
  });
  // The second owner's ledger is in play for the persisted-nothing check: a
  // leaked row could land in either owner's scope.
  this.noteLedgerSubject(await this.seededSubject('second'));
});

When('the landlord creates an entry', async function () {
  await this.postTransaction(this.pendingEntryPayload);
});

Then('the API returns 404 with success false', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 404, success: false });
  assert.ok(!('data' in body), 'the 404 refusal must carry no data');
});

Given('a signed-in landlord creates an entry with an impossible calendar date or an amount with three decimals', async function () {
  // The scenario names the impossible date and the over-precise amount; the
  // requirement's full invalid-field list is exercised in the same batch so
  // every 400 shape is covered by this one refusal contract: an impossible
  // calendar day, a three-decimal amount, a non-positive amount, an empty
  // description, an empty category, and a type outside income|expense.
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Invalid',
  });
  const invalid = [
    { label: 'an impossible calendar day', overrides: { date: '2026-02-30' } },
    { label: 'an amount with three decimals', overrides: { amount: 12.345 } },
    { label: 'a zero amount', overrides: { amount: 0 } },
    { label: 'an empty description', overrides: { description: '' } },
    { label: 'an empty category', overrides: { category: '' } },
    { label: 'an invalid type', overrides: { type: 'transfer' } },
  ];
  this.invalidEntryLabels = [];
  for (const { label, overrides } of invalid) {
    this.invalidEntryLabels.push(label);
    await this.postTransaction(this.ledgerPayload({ propertyId: property.id, ...overrides }));
  }
  this.invalidEntryCount = invalid.length;
});

Then('no entry is persisted', async function () {
  const attempted = this.probeTransactionDescriptions || [];
  assert.ok(attempted.length > 0, 'the scenario must have attempted at least one entry first');

  for (const identity of ownersInPlay(this)) {
    const rows = await entriesOwnedBy(this, identity);
    const persisted = rows.filter((row) => attempted.includes(row.description));
    assert.strictEqual(
      persisted.length,
      0,
      `rejected payloads must not persist anything for the ${identity} owner, found: ` +
        persisted.map((row) => `${row.description} (${row.id})`).join(', ')
    );
  }
  if (this.invalidEntryLabels) {
    console.log(
      `[transactions] ${this.invalidEntryCount} invalid create(s) answered 400 and persisted nothing: ` +
        this.invalidEntryLabels.join('; ')
    );
  }
});

// ===========================================================================
// Rule: The entry id is owner-scoped and idempotent
// ===========================================================================

Given('a landlord created an entry with a client-supplied id', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Idempotent',
  });
  this.clientSuppliedId = randomUUID();
  this.idempotentPayload = this.ledgerPayload({
    propertyId: property.id,
    id: this.clientSuppliedId,
    date: '2026-03-07',
    amount: 321.75,
  });
  const created = await this.postTransaction(this.idempotentPayload);
  const body = assertEnvelope(created, { status: 201, success: true });
  assert.strictEqual(
    body.data.id,
    this.clientSuppliedId,
    'a client-supplied id must be the id the created row carries'
  );
  this.idempotentFirst = assertTransactionRow(body.data, { label: 'the client-supplied entry' });
});

When('the landlord creates the same id again for the same owner', async function () {
  this.idempotentRepeat = await this.postTransaction(this.idempotentPayload);
});

Then('the API returns the existing row', async function () {
  // The repeat is not a new row: the API answers 200 (201 created it the
  // first time) and returns the row it already held — same id, same creation
  // time, same fields.
  const body = assertEnvelope(this.idempotentRepeat, { status: 200, success: true });
  const row = assertTransactionRow(body.data, { label: 'the existing entry' });
  assert.strictEqual(row.id, this.idempotentFirst.id, 'the repeat must return the same id');
  assert.strictEqual(
    row.createdAt,
    this.idempotentFirst.createdAt,
    'the repeat must return the existing row, not a newly created one'
  );
  assert.strictEqual(row.date, this.idempotentFirst.date, 'the existing date must come back');
  assert.strictEqual(row.description, this.idempotentFirst.description, 'the existing description must come back');
  assert.strictEqual(row.amount, this.idempotentFirst.amount, 'the existing amount must come back');
});

Then('no duplicate is persisted', async function () {
  const rows = listedEntries(await this.fetchTransactionsListQuiet(), 'the owner’s ledger');
  const matching = rows.filter((row) => row.id === this.clientSuppliedId);
  assert.strictEqual(
    matching.length,
    1,
    `the id ${this.clientSuppliedId} must be held once for this owner, found ${matching.length} row(s)`
  );
});

Given('one landlord holds an entry with an id', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Shared A',
  });
  this.sharedId = randomUUID();
  const created = await this.postProbeTransaction({
    propertyId: property.id,
    id: this.sharedId,
    date: '2026-03-08',
    type: 'income',
    amount: 500,
  });
  const body = assertEnvelope(created, { status: 201, success: true });
  this.firstOwnerEntry = assertTransactionRow(body.data, { label: 'the first owner’s entry' });
});

When('another landlord creates an entry with the same id', async function () {
  // The second owner, in its own jar, with the same client id and its own
  // property: the composite owner+id key makes it a separate row.
  this.secondOwnerProperty = await arrangeOwnedProperty(this, {
    identity: 'second',
    address: 'Acceptance Probe Way Ledger Shared B',
  });
  const payload = this.ledgerPayload({
    propertyId: this.secondOwnerProperty.id,
    id: this.sharedId,
    date: '2026-03-09',
    type: 'expense',
    amount: 42.5,
  });
  this.secondOwnerEntryResponse = await this.postTransaction(
    payload,
    await this.seededSubject('second')
  );
});

Then('the second owner gets its own row', async function () {
  const body = assertEnvelope(this.secondOwnerEntryResponse, { status: 201, success: true });
  const row = assertTransactionRow(body.data, { label: 'the second owner’s entry' });
  assert.strictEqual(row.id, this.sharedId, 'the client id is the same on both rows');
  assert.strictEqual(
    row.propertyId,
    this.secondOwnerProperty.id,
    'the second owner’s row must hang from the second owner’s property'
  );
  assert.notStrictEqual(
    row.description,
    this.firstOwnerEntry.description,
    'the second owner’s row must be its own row, not the first owner’s'
  );
  this.secondOwnerEntry = row;

  const ownRows = await entriesOwnedBy(this, 'second');
  const listed = ownRows.find((candidate) => candidate.id === this.sharedId);
  assert.ok(listed, 'the second owner must see their own row with their own cookie session');
  assert.strictEqual(listed.description, row.description, 'the second owner must get their own row back');
  assert.strictEqual(listed.amount, 42.5, 'the second owner’s own amount must come back');
});

Then("neither owner can see the other's entry", async function () {
  const firstRows = await entriesOwnedBy(this, 'primary');
  const secondRows = await entriesOwnedBy(this, 'second');

  const firstRow = firstRows.find((row) => row.id === this.sharedId);
  const secondRow = secondRows.find((row) => row.id === this.sharedId);
  assert.ok(firstRow, 'the first owner must still see their own row');
  assert.ok(secondRow, 'the second owner must see their own row');

  assert.strictEqual(firstRow.description, this.firstOwnerEntry.description, 'A’s list must hold A’s row');
  assert.strictEqual(secondRow.description, this.secondOwnerEntry.description, 'B’s list must hold B’s row');
  assert.notStrictEqual(firstRow.description, secondRow.description, 'the two rows must be distinct');
  assert.notStrictEqual(firstRow.propertyId, secondRow.propertyId, 'the two rows hang from different properties');

  assert.ok(
    !firstRows.some((row) => row.description === this.secondOwnerEntry.description),
    'A’s ledger must not carry B’s row'
  );
  assert.ok(
    !secondRows.some((row) => row.description === this.firstOwnerEntry.description),
    'B’s ledger must not carry A’s row'
  );
  console.log('[transactions] one id under two owners: two separate rows, neither visible to the other owner');
});

// ===========================================================================
// Rule: Deleting an entry is owner-scoped and restore is idempotent
// ===========================================================================

Given('an entry belongs to another landlord', async function () {
  this.otherOwnerProperty = await arrangeOwnedProperty(this, {
    identity: 'second',
    address: 'Acceptance Probe Way Ledger Delete Other',
  });
  const created = await this.postProbeTransactionAs('second', {
    propertyId: this.otherOwnerProperty.id,
    date: '2026-03-10',
    amount: 77.25,
  });
  const body = assertEnvelope(created, { status: 201, success: true });
  this.otherOwnerEntry = assertTransactionRow(body.data, { label: 'the other landlord’s entry' });
  // The primary owner's delete targets this id; the shared delete step (the
  // properties capability's, dispatched in properties.js) uses it.
  this.subjectTransactionId = this.otherOwnerEntry.id;
  this.secondOwnerSubject = await this.seededSubject('second');
});

Then('the entry remains', async function () {
  const rows = await entriesOwnedBy(this, 'second');
  assert.ok(
    rows.some((row) => row.id === this.subjectTransactionId),
    `the other owner's entry ${this.subjectTransactionId} must remain after the refused delete`
  );
  assert.strictEqual(
    rows.find((row) => row.id === this.subjectTransactionId).description,
    this.otherOwnerEntry.description,
    'the surviving entry must be unchanged'
  );
});

Given('a landlord deleted an entry and still holds its snapshot', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Restore',
  });
  this.restoreSnapshot = this.ledgerPayload({
    propertyId: property.id,
    id: randomUUID(),
    date: '2026-03-11',
    category: 'Maintenance',
    type: 'expense',
    amount: 88.5,
  });
  const created = await this.postTransaction(this.restoreSnapshot);
  const body = assertEnvelope(created, { status: 201, success: true });
  this.restoreRow = assertTransactionRow(body.data, { label: 'the entry to delete and restore' });

  const deleted = await this.deleteTransactionById(this.restoreRow.id);
  assertEnvelope(deleted, { status: 200, success: true });

  // The state the scenario names is observable: the row is gone before the
  // restore is attempted.
  const afterDelete = listedEntries(await this.fetchTransactionsListQuiet(), 'the owner’s ledger');
  assert.ok(
    !afterDelete.some((row) => row.id === this.restoreRow.id),
    `the delete must remove ${this.restoreRow.id} from the ledger before the restore`
  );
});

When('the landlord restores it with the same id', async function () {
  // Restore is the create-with-id rule over the snapshot the undo holds.
  this.restoreResponse = await this.postTransaction(this.restoreSnapshot);
});

Then('the entry is listed again with its date, description, category, type, and amount', async function () {
  const body = assertEnvelope(this.restoreResponse, { status: 201, success: true });
  const restored = assertTransactionRow(body.data, { label: 'the restored entry' });
  assert.strictEqual(restored.id, this.restoreSnapshot.id, 'the restore must keep the original id');

  const rows = listedEntries(await this.fetchTransactionsListQuiet(), 'the owner’s ledger');
  const row = rows.find((candidate) => candidate.id === this.restoreSnapshot.id);
  assert.ok(row, `the restored entry ${this.restoreSnapshot.id} must be listed again`);
  assert.strictEqual(row.date, this.restoreSnapshot.date, 'the restored date must be the snapshot’s');
  assert.strictEqual(
    row.description,
    this.restoreSnapshot.description,
    'the restored description must be the snapshot’s'
  );
  assert.strictEqual(row.category, this.restoreSnapshot.category, 'the restored category must be the snapshot’s');
  assert.strictEqual(row.type, this.restoreSnapshot.type, 'the restored type must be the snapshot’s');
  assert.strictEqual(row.amount, this.restoreSnapshot.amount, 'the restored amount must be the snapshot’s');
});

// ===========================================================================
// Rule: The transactions table is closed to the direct Data API
// ===========================================================================
//
// The Given ("a landlord's access token") and the refusal Then ("the request
// is refused") are the properties capability's, and they already assert the
// landlord's own token with the public key, never the service key.

When('the client queries the transactions table directly through the Supabase Data API', async function () {
  // Arrangement, so "no ledger entries are returned" has a concrete row to be
  // absent: an entry this landlord really owns, hanging from the property the
  // Given arranged. It is deleted by the After hook.
  const property = this.directApiRow;
  assert.ok(
    property && property.id,
    'the landlord’s access token step must have arranged an owned property first'
  );
  const owned = await this.postProbeTransaction({ propertyId: property.id, date: '2026-03-13' });
  const body = assertEnvelope(owned, { status: 201, success: true });
  this.directApiEntry = assertTransactionRow(body.data, { label: 'the landlord’s own entry' });

  // The browser-shaped request: the public publishable key as `apikey` and the
  // landlord's real access token as the Bearer credential.
  this.directApiResponse = await queryTransactionsDirectly({ accessToken: this.dataApiToken });
});

Then('no ledger entries are returned', async function () {
  const response = this.directApiResponse;
  const entry = this.directApiEntry;
  assert.ok(entry && entry.id, 'the scenario must have arranged an owned entry first');

  assert.ok(!response.text.includes(entry.id), 'the refusal must not carry the landlord’s own entry id');
  assert.ok(
    !response.text.includes(entry.description),
    'the refusal must not carry the landlord’s own entry'
  );
  assert.ok(
    !Array.isArray(response.body) && !(response.body && Array.isArray(response.body.data)),
    'the refusal must not hand back a row array in any shape'
  );
});

// ===========================================================================
// Rule: Dates and amounts keep their existing representation
// ===========================================================================

Given('a landlord creates an entry dated 2026-03-01', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Date',
  });
  this.dateEntryPayload = this.ledgerPayload({
    propertyId: property.id,
    date: '2026-03-01',
    amount: 640.4,
  });
  const created = await this.postTransaction(this.dateEntryPayload);
  const body = assertEnvelope(created, { status: 201, success: true });
  this.dateEntry = assertTransactionRow(body.data, { label: 'the dated entry' });
  assert.strictEqual(body.data.date, '2026-03-01', 'the create must carry the calendar day unchanged');
});

When('the entry is listed', async function () {
  await this.getTransactionsList();
});

Then('its date is exactly 2026-03-01 in every time zone', async function () {
  const rows = listedEntries(this.lastResponse(), 'the owner’s ledger');
  const row = rows.find((candidate) => candidate.id === this.dateEntry.id);
  assert.ok(row, `the entry ${this.dateEntry.id} must be listed`);

  // A calendar day is zone-free by construction: the value carries no time
  // component and no offset, so every client — whatever its time zone — reads
  // the same day. A zone-shifted value could only arrive as an instant (a `T`
  // with a `Z` or an offset), which this refuses outright.
  assert.strictEqual(row.date, '2026-03-01', 'the listed date must be exactly 2026-03-01');
  assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/, 'the wire date must be a bare YYYY-MM-DD calendar day');
  assert.ok(!row.date.includes('T'), 'the wire date must carry no time component');
  assert.ok(!/[TZ]|[+-]\d{2}:?\d{2}$/.test(row.date), 'the wire date must carry no time-zone offset');

  // And the three components are exactly the day the landlord submitted, in
  // the order a calendar reads them.
  const [year, month, day] = row.date.split('-').map(Number);
  assert.deepStrictEqual([year, month, day], [2026, 3, 1], 'the date must be the same calendar day');
  console.log(
    '[transactions] the date round-tripped as the bare calendar day 2026-03-01, with no instant or offset to shift it'
  );
});

Given('a landlord creates an entry of 1450.50', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Ledger Amount',
  });
  this.amountEntryPayload = this.ledgerPayload({
    propertyId: property.id,
    date: '2026-03-12',
    type: 'income',
    amount: 1450.5,
  });
  const created = await this.postTransaction(this.amountEntryPayload);
  const body = assertEnvelope(created, { status: 201, success: true });
  this.amountEntry = assertTransactionRow(body.data, { label: 'the priced entry' });
  assert.strictEqual(body.data.amount, 1450.5, 'the create must carry the amount to the cent');
});

When('the entry is listed and summed', async function () {
  await this.getTransactionsList();
});

Then('the amount is 1450.50 and the total is exact to the cent', async function () {
  const rows = listedEntries(this.lastResponse(), 'the owner’s ledger');
  const row = rows.find((candidate) => candidate.id === this.amountEntry.id);
  assert.ok(row, `the entry ${this.amountEntry.id} must be listed`);

  // The amount round-trips to the cent: the JSON number is 1450.5 and it
  // denotes exactly 1450.50 pesos.
  assert.strictEqual(row.amount, 1450.5, 'the listed amount must round-trip');
  assert.strictEqual(row.amount.toFixed(2), '1450.50', 'the amount is pesos with exactly two decimal places');
  assert.strictEqual(Math.round(row.amount * 100), 145050, 'the amount is exactly 145050 cents');

  // The total over the owner's complete set is integer arithmetic in cents,
  // so summing cannot drift: the float sum and the cents sum agree exactly,
  // and the total formats back to its own cents.
  const cents = rows.map((entry) => Math.round(entry.amount * 100));
  for (const [index, entryCents] of cents.entries()) {
    assert.ok(
      Math.abs(rows[index].amount * 100 - entryCents) < 1e-6,
      `${rows[index].id}: the amount must be exact to the cent`
    );
  }
  const totalCents = cents.reduce((sum, entryCents) => sum + entryCents, 0);
  assert.ok(Number.isInteger(totalCents), 'the total must be a whole number of cents');
  const floatTotal = rows.reduce((sum, entry) => sum + entry.amount, 0);
  assert.strictEqual(
    Math.round(floatTotal * 100),
    totalCents,
    'the summed total must equal the cents sum exactly'
  );
  assert.strictEqual(
    Number((totalCents / 100).toFixed(2)),
    totalCents / 100,
    'the total must format to its own cents with no rounding drift'
  );
  console.log(
    `[transactions] 1450.50 round-tripped exactly; the ${rows.length}-row total is ${totalCents} cents`
  );
});
