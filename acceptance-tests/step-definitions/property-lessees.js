'use strict';

// Step definitions for the property-lessees capability: owner-scoped lessee
// records attached to a property or one of its units, lease-period validation,
// current/future/past derivation, cascades, direct Data API closure, and the
// Lessees section on the property details dialog.
//
// Every row is arranged through the authenticated API on a run-stamped probe
// property (or through the property details form for the UI surface scenario),
// and the After hook's property delete cascades those lessees away. The shared
// boundary steps in payment-reminders.js and the shared direct Data API steps
// in properties.js branch on this file's world markers instead of duplicating
// their Gherkin.
//
// Derived status uses local calendar strings in the browser's local today:
// leaseStart > today is future; leaseEnd < today is past; otherwise current.
// No UTC instant is involved.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const {
  assertEnvelope,
  assertPropertyRow,
  assertPropertyLesseeRow,
} = require('../support/api-shapes');
const { waitFor } = require('../support/harness');
const api = require('../support/api-client');
const { queryPropertyLesseesDirectly } = require('../support/data-api-probe');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const propertiesView = require('../pages/properties-view');
const propertyDetails = require('../pages/property-details-dialog');

const WAIT_MS = 20_000;

// ---------------------------------------------------------------------------
// Shared readers, date helpers, and assertions
// ---------------------------------------------------------------------------

function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addCalendarDays(dateString, delta) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + delta);
  return localDateString(date);
}

function localToday() {
  return localDateString();
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lesseeStatus(lessee, today) {
  if (lessee.leaseStart > today) return 'future';
  if (lessee.leaseEnd !== null && lessee.leaseEnd < today) return 'past';
  return 'current';
}

async function arrangeProbeProperty(world, overrides = {}) {
  const response = await world.postProbeProperty(overrides);
  const body = assertEnvelope(response, { status: 201, success: true });
  return assertPropertyRow(body.data, { label: 'arranged property' });
}

async function createProbeLessee(world, payload, subject = undefined) {
  const response = await world.postProbePropertyLessee(payload, subject);
  const body = assertEnvelope(response, { status: 201, success: true });
  const created = assertPropertyLesseeRow(body.data, {
    label: 'arranged lessee',
    propertyId: payload.propertyId,
  });
  assert.strictEqual(
    created.unitId,
    payload.unitId === undefined ? null : payload.unitId,
    'an arranged lessee must carry its requested unit scope'
  );
  assert.strictEqual(created.fullName, payload.fullName.trim(), 'the arranged lessee name must round-trip');
  assert.strictEqual(created.idType, payload.idType.trim(), 'the arranged lessee ID type must round-trip');
  assert.strictEqual(created.idNumber, payload.idNumber.trim(), 'the arranged lessee ID number must round-trip');
  return created;
}

function listedLesseesFrom(response, label) {
  const body = assertEnvelope(response, { status: 200, success: true });
  assert.ok(Array.isArray(body.data), `${label}: data must be an array of lessees`);
  for (const row of body.data) {
    assertPropertyLesseeRow(row, { label });
  }
  return body.data;
}

async function fetchLessees(world, subject = undefined) {
  const response = subject
    ? await world.fetchPropertyLesseesListQuiet(subject)
    : await world.fetchPropertyLesseesListQuiet();
  return listedLesseesFrom(
    response,
    subject ? 'the subject owner’s lessees' : 'the owner’s lessees'
  );
}

function assertNoData(body, label) {
  assert.ok(!('data' in body), `${label} must carry no data`);
}

function assertRefused(response, status, label) {
  const body = assertEnvelope(response, { status, success: false });
  assertNoData(body, label);
  return body;
}

function assertLesseeFields(actual, expected, label) {
  const fields = [
    'propertyId',
    'unitId',
    'fullName',
    'idType',
    'idNumber',
    'contactNumber',
    'previousAddress',
    'leaseStart',
    'leaseEnd',
  ];
  for (const field of fields) {
    if (expected[field] === undefined) continue;
    assert.strictEqual(
      actual[field],
      expected[field],
      `${label}: ${field} must round-trip (expected ${JSON.stringify(expected[field])}, got ${JSON.stringify(actual[field])})`
    );
  }
}

async function openLesseeList(world, property) {
  const page = requirePage(world);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, property.name);
  await propertyDetails.open(page, property.name);
  return page;
}

// ---------------------------------------------------------------------------
// Rule: Lessee records are owner-scoped and lease-period based
// ---------------------------------------------------------------------------

When(
  'the landlord adds a lessee with full name, ID type, ID number, contact number, previous address, and a lease start date in the past',
  async function () {
    assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
    const leaseStart = addCalendarDays(localToday(), -10);
    this.lesseeCreatePayload = {
      propertyId: this.ownedProperty.id,
      fullName: 'Grace Villanueva',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: '  +63 917 555 0101  ',
      previousAddress: '  12 Sampaguita Street, Quezon City  ',
      leaseStart,
    };
    this.lesseeCreateExpected = {
      propertyId: this.ownedProperty.id,
      unitId: null,
      fullName: 'Grace Villanueva',
      idType: 'Passport',
      idNumber: 'P1234567A',
      contactNumber: '+63 917 555 0101',
      previousAddress: '12 Sampaguita Street, Quezon City',
      leaseStart,
      leaseEnd: null,
    };
    this.createLesseeResponse = await this.postPropertyLessee(this.lesseeCreatePayload);
  }
);

Then('the lessee is listed for that property with its contact number and previous address', async function () {
  const body = assertEnvelope(this.createLesseeResponse || this.lastResponse(), {
    status: 201,
    success: true,
  });
  const created = assertPropertyLesseeRow(body.data, {
    label: 'created property lessee',
    propertyId: this.ownedProperty.id,
  });
  assertLesseeFields(created, this.lesseeCreateExpected, 'created property lessee');
  this.createdLessee = created;

  const rows = await fetchLessees(this);
  const listed = rows.find((row) => row.id === created.id);
  assert.ok(listed, `the created lessee ${created.id} must be listed for its owner`);
  assertPropertyLesseeRow(listed, {
    label: 'listed property lessee',
    propertyId: this.ownedProperty.id,
  });
  assertLesseeFields(listed, this.lesseeCreateExpected, 'listed property lessee');
  assert.strictEqual(
    listed.contactNumber,
    '+63 917 555 0101',
    'the contact number must be returned trimmed'
  );
  assert.strictEqual(
    listed.previousAddress,
    '12 Sampaguita Street, Quezon City',
    'the previous address must be returned trimmed'
  );
  this.listedLessee = listed;
});

Then('the lessee reads as current', async function () {
  const lessee = this.listedLessee || this.createdLessee;
  assert.ok(lessee && lessee.leaseStart, 'a lessee must have been recorded first');
  const today = localToday();
  assert.strictEqual(
    lesseeStatus(lessee, today),
    'current',
    `a lease from ${lessee.leaseStart} to ${lessee.leaseEnd ?? 'open-ended'} must read as current on ${today}`
  );
  assert.ok(lessee.leaseStart <= today, 'the lease start must be on or before today');
  assert.ok(
    lessee.leaseEnd === null || lessee.leaseEnd >= today,
    'an open-ended or not-yet-ended lease must still be current'
  );
});

Given('a signed-in landlord owns a property with a unit', async function () {
  this.unitLesseeProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Unit Lessee',
    units: [{ name: 'Unit 1' }],
  });
  this.unitLesseeUnit = this.unitLesseeProperty.units.find((unit) => unit.name === 'Unit 1');
  assert.ok(this.unitLesseeUnit, 'the arrangement must create the unit "Unit 1"');
});

When('the landlord adds a lessee to that unit', async function () {
  assert.ok(
    this.unitLesseeProperty && this.unitLesseeUnit,
    'the Given must arrange a property with a unit'
  );
  const leaseStart = addCalendarDays(localToday(), -5);
  this.unitLesseePayload = {
    propertyId: this.unitLesseeProperty.id,
    unitId: this.unitLesseeUnit.id,
    fullName: 'Marco Santos',
    idType: 'Driver License',
    idNumber: 'DL-998877',
    contactNumber: '+63 918 555 0202',
    previousAddress: '8 Narra Lane',
    leaseStart,
  };
  this.unitLesseeExpected = {
    propertyId: this.unitLesseeProperty.id,
    unitId: this.unitLesseeUnit.id,
    fullName: 'Marco Santos',
    idType: 'Driver License',
    idNumber: 'DL-998877',
    contactNumber: '+63 918 555 0202',
    previousAddress: '8 Narra Lane',
    leaseStart,
    leaseEnd: null,
  };
  this.unitLesseeResponse = await this.postPropertyLessee(this.unitLesseePayload);
});

Then('the unit shows the lessee as its current lessee', async function () {
  const body = assertEnvelope(this.unitLesseeResponse || this.lastResponse(), {
    status: 201,
    success: true,
  });
  const created = assertPropertyLesseeRow(body.data, {
    label: 'created unit lessee',
    propertyId: this.unitLesseeProperty.id,
    unitIds: new Set([this.unitLesseeUnit.id]),
  });
  assertLesseeFields(created, this.unitLesseeExpected, 'created unit lessee');
  this.createdUnitLessee = created;

  const rows = await fetchLessees(this);
  const listed = rows.find((row) => row.id === created.id);
  assert.ok(listed, `the created unit lessee ${created.id} must be listed`);
  assertPropertyLesseeRow(listed, {
    label: 'listed unit lessee',
    propertyId: this.unitLesseeProperty.id,
    unitIds: new Set([this.unitLesseeUnit.id]),
  });
  assert.strictEqual(
    listed.unitId,
    this.unitLesseeUnit.id,
    'the lessee must stay attached to the unit'
  );
  assertLesseeFields(listed, this.unitLesseeExpected, 'listed unit lessee');
  assert.strictEqual(
    lesseeStatus(listed, localToday()),
    'current',
    'the unit lessee must read as current'
  );
  this.listedUnitLessee = listed;
});

Then('the lessee is not listed as a property-level lessee', async function () {
  assert.ok(this.listedUnitLessee, 'the Given/When must record a unit lessee first');
  const rows = await fetchLessees(this);
  assert.ok(
    rows.some(
      (row) =>
        row.id === this.listedUnitLessee.id && row.unitId === this.unitLesseeUnit.id
    ),
    'the lessee must be listed against its unit'
  );
  assert.ok(
    !rows.some((row) => row.id === this.listedUnitLessee.id && row.unitId === null),
    'the unit lessee must not also read as property-level'
  );
  const propertyLevel = rows.filter(
    (row) => row.propertyId === this.unitLesseeProperty.id && row.unitId === null
  );
  assert.deepStrictEqual(
    propertyLevel,
    [],
    'the property must carry no property-level lessee for this unit-only record'
  );
});

Given('landlord A owns a lessee record', async function () {
  this.landlordAProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Owner A',
  });
  this.landlordALessee = await createProbeLessee(this, {
    propertyId: this.landlordAProperty.id,
    fullName: `Landlord A Tenant ${this.landlordAProperty.name}`,
    idType: 'Passport',
    idNumber: `A-${this.landlordAProperty.name}`,
    contactNumber: '+63 917 111 2222',
    previousAddress: 'Owner A Previous Address',
    leaseStart: addCalendarDays(localToday(), -3),
  });
  this.landlordASubject = await this.seededSubject('primary');
  this.landlordBSubject = await this.seededSubject('second');
});

When('landlord B lists lessees', async function () {
  this.landlordBListResponse = await this.getPropertyLesseesList(this.landlordBSubject);
});

Then("A's lessee is absent", async function () {
  const response = this.landlordBListResponse || this.lastResponse();
  const rows = listedLesseesFrom(response, 'landlord B’s lessee list');
  assert.ok(
    !rows.some((row) => row.id === this.landlordALessee.id),
    'landlord A’s lessee must be absent from landlord B’s list'
  );
  assert.ok(
    !response.text.includes(this.landlordALessee.id),
    'the raw response must not name landlord A’s lessee id'
  );
  assert.ok(
    !response.text.includes(this.landlordALessee.idNumber),
    'the raw response must not name landlord A’s ID number'
  );
  assert.ok(
    !response.text.includes(this.landlordALessee.fullName),
    'the raw response must not name landlord A’s lessee'
  );
});

When('landlord B updates or deletes that lessee by id', async function () {
  const subject = this.landlordBSubject || (await this.seededSubject('second'));
  const update = await this.patchPropertyLessee(
    this.landlordALessee.id,
    { fullName: 'Hacked Lessee', idNumber: 'HACKED' },
    subject
  );
  const removal = await this.deletePropertyLesseeById(this.landlordALessee.id, subject);
  this.refusalResponses = [update, removal];
});

Then("A's lessee is unchanged", async function () {
  const rows = await fetchLessees(this, this.landlordASubject);
  const lessee = rows.find((row) => row.id === this.landlordALessee.id);
  assert.ok(lessee, 'landlord A’s lessee must remain after landlord B’s refused requests');
  assertPropertyLesseeRow(lessee, {
    label: 'landlord A surviving lessee',
    propertyId: this.landlordAProperty.id,
  });
  assert.deepStrictEqual(
    lessee,
    this.landlordALessee,
    'landlord A’s lessee must be unchanged after landlord B’s refused update and delete'
  );
});

Given('a lessee request with no access token', async function () {
  this.lesseeAuthProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Unauthenticated',
  });
  this.lesseesBeforeRefusal = await fetchLessees(this);
  this.lesseeAuthRequest = {
    propertyId: this.lesseeAuthProperty.id,
    fullName: 'Unauthenticated Tenant',
    idType: 'Passport',
    idNumber: 'NOAUTH-001',
    leaseStart: addCalendarDays(localToday(), -1),
  };
});

// When('the API answers'), Then('it answers 401 with the standard envelope'),
// and Then('nothing is read or written') live in payment-reminders.js; those
// shared boundary steps branch on this.lesseeAuthRequest.

// ---------------------------------------------------------------------------
// Rule: Invalid lessee details are refused
// ---------------------------------------------------------------------------

When('the landlord adds a lessee with a blank ID number', async function () {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  this.lesseeRefusalPayload = {
    propertyId: this.ownedProperty.id,
    fullName: 'Blank ID Tenant',
    idType: 'Passport',
    idNumber: '   ',
    leaseStart: addCalendarDays(localToday(), -1),
  };
  await this.postPropertyLessee(this.lesseeRefusalPayload);
});

When('the landlord adds a lessee whose lease ends before it starts', async function () {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  this.lesseeRefusalPayload = {
    propertyId: this.ownedProperty.id,
    fullName: 'Backwards Lease Tenant',
    idType: 'Passport',
    idNumber: 'BACKWARDS-001',
    leaseStart: '2026-06-10',
    leaseEnd: '2026-06-09',
  };
  await this.postPropertyLessee(this.lesseeRefusalPayload);
});

// Then('the request answers 400 with success false') lives in
// property-accounts.js and asserts the last recorded response.

Then('no lessee is created', async function () {
  const property = this.ownedProperty;
  assert.ok(property && property.id, 'the Given must arrange an owned property');
  const rows = await fetchLessees(this);
  const attached = rows.filter((row) => row.propertyId === property.id);
  assert.deepStrictEqual(
    attached,
    [],
    `a refused lessee must not persist on property ${property.id}`
  );
  const marker = this.lesseeRefusalPayload;
  if (marker) {
    assert.ok(
      !rows.some((row) => row.idNumber === marker.idNumber || row.fullName === marker.fullName),
      'the refused lessee must not persist under any property'
    );
  }
});

When('the landlord adds a lessee with no contact number or previous address', async function () {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  const leaseStart = addCalendarDays(localToday(), -2);
  this.omittedOptionalsPayload = {
    propertyId: this.ownedProperty.id,
    fullName: 'Optional Fields Tenant',
    idType: 'Passport',
    idNumber: 'OPTIONAL-001',
    leaseStart,
  };
  this.omittedOptionalsResponse = await this.postPropertyLessee(this.omittedOptionalsPayload);
});

Then('the request answers 201 with success true', async function () {
  const body = assertEnvelope(this.omittedOptionalsResponse || this.lastResponse(), {
    status: 201,
    success: true,
  });
  assertPropertyLesseeRow(body.data, {
    label: 'created lessee with omitted optionals',
    propertyId: this.ownedProperty.id,
  });
  this.createdOmittedOptionalsLessee = body.data;
});

Then('the lessee is returned with null contact number and null previous address', async function () {
  const body = assertEnvelope(this.omittedOptionalsResponse || this.lastResponse(), {
    status: 201,
    success: true,
  });
  const created = assertPropertyLesseeRow(body.data, {
    label: 'created lessee with omitted optionals',
    propertyId: this.ownedProperty.id,
  });
  assert.strictEqual(created.contactNumber, null, 'an omitted contact number must return null');
  assert.strictEqual(created.previousAddress, null, 'an omitted previous address must return null');
  assert.strictEqual(created.unitId, null, 'a property-scoped lessee must have no unit id');
  assert.strictEqual(created.leaseEnd, null, 'an omitted lease end date must be open-ended');
});

Given('a property has a lessee named {string}', async function (name) {
  this.editLesseeProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Edit',
  });
  this.editLesseeOriginal = await createProbeLessee(this, {
    propertyId: this.editLesseeProperty.id,
    fullName: name,
    idType: 'Passport',
    idNumber: 'P-000111',
    contactNumber: '+63 917 000 1111',
    previousAddress: 'Old Address 1',
    leaseStart: '2026-01-01',
  });
});

When(
  'the landlord changes the name, ID details, contact number, previous address, or lease period',
  async function () {
    assert.ok(this.editLesseeOriginal, 'the Given must arrange a lessee to edit');
    this.editLesseePayload = {
      fullName: 'Ada Reyes Updated',
      idType: 'National ID',
      idNumber: 'N-222333',
      contactNumber: '  +63 918 222 3333  ',
      previousAddress: '  New Address 2  ',
      leaseStart: '2026-02-01',
      leaseEnd: '2026-12-31',
    };
    this.editLesseeExpected = {
      propertyId: this.editLesseeProperty.id,
      unitId: null,
      fullName: 'Ada Reyes Updated',
      idType: 'National ID',
      idNumber: 'N-222333',
      contactNumber: '+63 918 222 3333',
      previousAddress: 'New Address 2',
      leaseStart: '2026-02-01',
      leaseEnd: '2026-12-31',
    };
    this.editLesseeResponse = await this.patchPropertyLessee(
      this.editLesseeOriginal.id,
      this.editLesseePayload
    );
  }
);

Then('the response returns the updated lessee', async function () {
  const body = assertEnvelope(this.editLesseeResponse || this.lastResponse(), {
    status: 200,
    success: true,
  });
  const updated = assertPropertyLesseeRow(body.data, {
    label: 'updated lessee response',
    propertyId: this.editLesseeProperty.id,
  });
  assert.strictEqual(updated.id, this.editLesseeOriginal.id, 'the PATCH must keep the lessee id');
  assertLesseeFields(updated, this.editLesseeExpected, 'updated lessee response');
  this.updatedLessee = updated;
});

Then("the property's lessee list shows the new values", async function () {
  const rows = await fetchLessees(this);
  const listed = rows.find((row) => row.id === this.editLesseeOriginal.id);
  assert.ok(listed, 'the updated lessee must remain in the owner’s lessee list');
  assertPropertyLesseeRow(listed, {
    label: 'listed updated lessee',
    propertyId: this.editLesseeProperty.id,
  });
  assertLesseeFields(listed, this.editLesseeExpected, 'listed updated lessee');
  assert.ok(
    !rows.some(
      (row) =>
        row.propertyId === this.editLesseeProperty.id &&
        row.fullName === this.editLesseeOriginal.fullName
    ),
    'the old lessee name must no longer be listed for the property'
  );
});

// ---------------------------------------------------------------------------
// Rule: Current, future, and past lessees are derived from the lease period
// ---------------------------------------------------------------------------

async function arrangeStatusLessee(world, { fullName, leaseStart, leaseEnd, expected }) {
  const property = await arrangeProbeProperty(world, {
    address: `Acceptance Probe Way Lessee Status ${fullName}`,
  });
  const lessee = await createProbeLessee(world, {
    propertyId: property.id,
    fullName,
    idType: 'Passport',
    idNumber: `STATUS-${fullName.replace(/[^A-Za-z0-9]/g, '-')}`,
    leaseStart,
    ...(leaseEnd === null ? {} : { leaseEnd }),
  });
  world.lesseeListProperty = property;
  world.lesseeListTarget = lessee;
  world.lesseeListExpected = expected;
}

Given("a lessee's lease started before today and has no end date", async function () {
  const today = localToday();
  await arrangeStatusLessee(this, {
    fullName: 'Open Ended Tenant',
    leaseStart: addCalendarDays(today, -20),
    leaseEnd: null,
    expected: 'current',
  });
});

Given("a lessee's lease ended before today", async function () {
  const today = localToday();
  await arrangeStatusLessee(this, {
    fullName: 'Ended Lease Tenant',
    leaseStart: addCalendarDays(today, -40),
    leaseEnd: addCalendarDays(today, -1),
    expected: 'past',
  });
});

Given("a lessee's lease starts after today", async function () {
  const today = localToday();
  await arrangeStatusLessee(this, {
    fullName: 'Future Lease Tenant',
    leaseStart: addCalendarDays(today, 1),
    leaseEnd: addCalendarDays(today, 30),
    expected: 'future',
  });
});

Given("a lessee's lease end date is today", async function () {
  const today = localToday();
  await arrangeStatusLessee(this, {
    fullName: 'Ending Today Tenant',
    leaseStart: addCalendarDays(today, -10),
    leaseEnd: today,
    expected: 'current',
  });
});

When('the landlord opens the lessee list', async function () {
  assert.ok(
    this.lesseeListProperty && this.lesseeListProperty.name,
    'the Given must arrange a property with a lessee'
  );
  await openLesseeList(this, this.lesseeListProperty);
});

async function assertLesseeReadsAs(world, expected) {
  const page = requirePage(world);
  const lessee = world.lesseeListTarget;
  assert.ok(lessee && lessee.fullName, 'the Given must arrange a lessee');
  assert.strictEqual(
    world.lesseeListExpected,
    expected,
    `the scenario’s arranged lease must derive as ${expected}`
  );
  const group = propertyDetails.propertyLevelLessees(page);
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  const history = propertyDetails.leaseHistoryList(group);
  const current = propertyDetails.currentLesseesList(group);

  if (expected === 'current') {
    await current.waitFor({ state: 'visible', timeout: WAIT_MS });
    const row = propertyDetails.lesseeRow(page, current, lessee.fullName);
    await row.waitFor({ state: 'visible', timeout: WAIT_MS });
    const text = await row.innerText();
    assert.ok(text.includes(lessee.fullName), 'the current lessee row must name the lessee');
    assert.ok(!/\b(Past|Future)\b/i.test(text), 'a current lessee row must not carry a history status');
    if ((await history.count()) > 0) {
      assert.strictEqual(
        await propertyDetails.lesseeRow(page, history, lessee.fullName).count(),
        0,
        'a current lessee must not appear under lease history'
      );
    }
    return;
  }

  await history.waitFor({ state: 'visible', timeout: WAIT_MS });
  const row = propertyDetails.lesseeRow(page, history, lessee.fullName);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await row.innerText();
  assert.ok(text.includes(lessee.fullName), 'the lease history row must name the lessee');
  assert.match(text, new RegExp(`\\b${expected}\\b`, 'i'), `the history row must read as ${expected}`);
  if ((await current.count()) > 0) {
    assert.strictEqual(
      await propertyDetails.lesseeRow(page, current, lessee.fullName).count(),
      0,
      `a ${expected} lessee must not appear among current lessees`
    );
  }
}

Then('that lessee reads as current', async function () {
  await assertLesseeReadsAs(this, 'current');
});

Then('that lessee reads as past', async function () {
  await assertLesseeReadsAs(this, 'past');
});

Then('the record remains available in the lease history', async function () {
  const page = requirePage(this);
  const lessee = this.lesseeListTarget;
  const group = propertyDetails.propertyLevelLessees(page);
  const history = propertyDetails.leaseHistoryList(group);
  await history.waitFor({ state: 'visible', timeout: WAIT_MS });
  const row = propertyDetails.lesseeRow(page, history, lessee.fullName);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await row.innerText();
  assert.ok(text.includes(lessee.fullName), 'the ended lessee must remain listed in lease history');

  const rows = await fetchLessees(this);
  const listed = rows.find((candidate) => candidate.id === lessee.id);
  assert.ok(listed, 'the ended lessee record must remain stored rather than deleted');
  assert.strictEqual(listed.leaseEnd, lessee.leaseEnd, 'the lease end date must remain stored');
});

Then('that lessee reads as future', async function () {
  await assertLesseeReadsAs(this, 'future');
});

Then('it is not counted among the current lessees', async function () {
  const page = requirePage(this);
  const lessee = this.lesseeListTarget;
  const group = propertyDetails.propertyLevelLessees(page);
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  const current = propertyDetails.currentLesseesList(group);
  assert.strictEqual(
    await current.count(),
    0,
    'a future lessee must not populate a current-lessees list'
  );
  const copy = propertyDetails.noCurrentLesseeCopy(group);
  await copy.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.match(await copy.innerText(), /no current lessee/i, 'no current lessee must be stated');
  const history = propertyDetails.leaseHistoryList(group);
  await history.waitFor({ state: 'visible', timeout: WAIT_MS });
  const row = propertyDetails.lesseeRow(page, history, lessee.fullName);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
});

// ---------------------------------------------------------------------------
// Rule: Deleting a property or unit cascades to its lessees
// ---------------------------------------------------------------------------

Given('a property has a property-level lessee and a unit-level lessee', async function () {
  this.cascadeProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Cascade Property',
    units: [{ name: 'Unit 1' }],
  });
  const unit = this.cascadeProperty.units[0];
  assert.ok(unit, 'the arrangement must create a unit');
  this.cascadeUnit = unit;
  this.cascadePropertyLessee = await createProbeLessee(this, {
    propertyId: this.cascadeProperty.id,
    fullName: 'Cascade Property Tenant',
    idType: 'Passport',
    idNumber: 'CASCADE-PROP-1',
    leaseStart: addCalendarDays(localToday(), -10),
  });
  this.cascadeUnitLessee = await createProbeLessee(this, {
    propertyId: this.cascadeProperty.id,
    unitId: unit.id,
    fullName: 'Cascade Unit Tenant',
    idType: 'Passport',
    idNumber: 'CASCADE-UNIT-1',
    leaseStart: addCalendarDays(localToday(), -10),
  });
  this.cascadeOtherProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Cascade Other',
  });
  this.cascadeOtherLessee = await createProbeLessee(this, {
    propertyId: this.cascadeOtherProperty.id,
    fullName: 'Cascade Other Tenant',
    idType: 'Passport',
    idNumber: 'CASCADE-OTHER-1',
    leaseStart: addCalendarDays(localToday(), -10),
  });

  // The property delete confirmation must name the lessees before the API
  // delete in the When step runs the cascade.
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.cascadeProperty.name);
  const confirm = await propertiesView.askDeleteProperty(page, this.cascadeProperty.name);
  await waitFor(
    async () => {
      const text = await confirm.innerText();
      return (
        text.includes(this.cascadePropertyLessee.fullName) &&
        text.includes(this.cascadeUnitLessee.fullName)
      );
    },
    {
      timeoutMs: WAIT_MS,
      intervalMs: 100,
      label: 'the property delete confirmation to name both lessees',
    }
  );
  const copy = await confirm.innerText();
  assert.match(copy, /lessee/i, 'the property delete confirmation must name the lessee loss');
  assert.ok(
    copy.includes(this.cascadePropertyLessee.fullName),
    `the confirmation must name "${this.cascadePropertyLessee.fullName}", got: ${copy}`
  );
  assert.ok(
    copy.includes(this.cascadeUnitLessee.fullName),
    `the confirmation must name "${this.cascadeUnitLessee.fullName}", got: ${copy}`
  );
  assert.ok(
    !copy.includes(this.cascadeOtherLessee.fullName),
    'the confirmation must not name another property’s lessee'
  );
  await propertiesView.cancelPropertyDelete(page, this.cascadeProperty.name);
});

// When('the landlord deletes the property') lives in property-accounts.js and
// deletes this.cascadeProperty through the API; Then('the property is gone')
// lives in properties.js.

Then('both lessee records are gone', async function () {
  const response = this.propertyDeleteResponse || this.lastResponse();
  assertEnvelope(response, { status: 200, success: true });
  const rows = await fetchLessees(this);
  for (const lessee of [this.cascadePropertyLessee, this.cascadeUnitLessee]) {
    assert.ok(
      !rows.some((row) => row.id === lessee.id),
      `the lessee ${lessee.id} must be gone with its property`
    );
    const update = await api.patchPropertyLessee(lessee.id, { fullName: 'Should not exist' });
    assertRefused(update, 404, 'the deleted lessee update');
  }
});

Then("another property's lessees remain", async function () {
  const rows = await fetchLessees(this);
  const remaining = rows.find((row) => row.id === this.cascadeOtherLessee.id);
  assert.ok(
    remaining,
    `the other property’s lessee ${this.cascadeOtherLessee.id} must remain`
  );
  assertPropertyLesseeRow(remaining, {
    label: 'surviving other property lessee',
    propertyId: this.cascadeOtherProperty.id,
  });
  assert.deepStrictEqual(
    remaining,
    this.cascadeOtherLessee,
    'the other property’s lessee must be unchanged by the cascade'
  );
});

Given('a property has a property-level lessee and two units each with a lessee', async function () {
  this.unitCascadeProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Unit Cascade',
    units: [{ name: 'Unit 1' }, { name: 'Unit 2' }],
  });
  assert.strictEqual(this.unitCascadeProperty.units.length, 2, 'two units must be arranged');
  this.unitToDelete = this.unitCascadeProperty.units[0];
  this.survivingUnit = this.unitCascadeProperty.units[1];
  this.propertyLevelLessee = await createProbeLessee(this, {
    propertyId: this.unitCascadeProperty.id,
    fullName: 'Unit Cascade Property Tenant',
    idType: 'Passport',
    idNumber: 'UNIT-CASCADE-PROP',
    leaseStart: addCalendarDays(localToday(), -10),
  });
  this.deletedUnitLessee = await createProbeLessee(this, {
    propertyId: this.unitCascadeProperty.id,
    unitId: this.unitToDelete.id,
    fullName: 'Unit Cascade Deleted Tenant',
    idType: 'Passport',
    idNumber: 'UNIT-CASCADE-DEL',
    leaseStart: addCalendarDays(localToday(), -10),
  });
  this.survivingUnitLessee = await createProbeLessee(this, {
    propertyId: this.unitCascadeProperty.id,
    unitId: this.survivingUnit.id,
    fullName: 'Unit Cascade Surviving Tenant',
    idType: 'Passport',
    idNumber: 'UNIT-CASCADE-KEEP',
    leaseStart: addCalendarDays(localToday(), -10),
  });

  // The unit delete confirmation must name the unit's attached lessee; cancel
  // it and let the When step delete the unit through the API for the cascade.
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.unitCascadeProperty.name);
  await propertyDetails.open(page, this.unitCascadeProperty.name);
  const confirm = await propertyDetails.askDeleteUnit(page, this.unitToDelete.name);
  await waitFor(
    async () => {
      const text = await confirm.innerText();
      return text.includes(this.deletedUnitLessee.fullName);
    },
    {
      timeoutMs: WAIT_MS,
      intervalMs: 100,
      label: 'the unit delete confirmation to name its lessee',
    }
  );
  const copy = await confirm.innerText();
  assert.match(copy, /lessee/i, 'the unit delete confirmation must name the lessee loss');
  assert.ok(
    copy.includes(this.deletedUnitLessee.fullName),
    `the unit confirmation must name "${this.deletedUnitLessee.fullName}", got: ${copy}`
  );
  assert.ok(
    !copy.includes(this.propertyLevelLessee.fullName),
    'the unit confirmation must not name a property-level lessee'
  );
  assert.ok(
    !copy.includes(this.survivingUnitLessee.fullName),
    'the unit confirmation must not name the other unit’s lessee'
  );
  await propertyDetails.cancelDeleteUnit(page, this.unitToDelete.name);
});

// When('the landlord deletes one unit') lives in property-accounts.js and
// deletes this.unitToDelete through the API.

Then("that unit's lessee is gone", async function () {
  assertEnvelope(this.unitDeleteResponse || this.lastResponse(), {
    status: 200,
    success: true,
  });
  const rows = await fetchLessees(this);
  assert.ok(
    !rows.some((row) => row.id === this.deletedUnitLessee.id),
    'the deleted unit’s lessee must be gone'
  );
  const update = await api.patchPropertyLessee(this.deletedUnitLessee.id, {
    fullName: 'Should not exist',
  });
  assertRefused(update, 404, 'the deleted unit lessee update');
});

Then('the property-level lessee remains', async function () {
  const rows = await fetchLessees(this);
  const remaining = rows.find((row) => row.id === this.propertyLevelLessee.id);
  assert.ok(remaining, 'the property-level lessee must remain after deleting a unit');
  assertPropertyLesseeRow(remaining, {
    label: 'surviving property-level lessee',
    propertyId: this.unitCascadeProperty.id,
  });
  assert.strictEqual(remaining.unitId, null, 'the property-level lessee must stay property-level');
  assert.deepStrictEqual(
    remaining,
    this.propertyLevelLessee,
    'the property-level lessee must be unchanged by the unit delete'
  );
});

Then("the other unit's lessee remains", async function () {
  const rows = await fetchLessees(this);
  const remaining = rows.find((row) => row.id === this.survivingUnitLessee.id);
  assert.ok(remaining, 'the other unit’s lessee must remain after deleting a unit');
  assertPropertyLesseeRow(remaining, {
    label: 'surviving other unit lessee',
    propertyId: this.unitCascadeProperty.id,
    unitIds: new Set([this.survivingUnit.id]),
  });
  assert.strictEqual(
    remaining.unitId,
    this.survivingUnit.id,
    'the other unit’s lessee must still belong to that unit'
  );
  assert.deepStrictEqual(
    remaining,
    this.survivingUnitLessee,
    'the other unit’s lessee must be unchanged by the unit delete'
  );

  const propertiesResponse = await this.fetchPropertiesListQuiet();
  const propertiesBody = assertEnvelope(propertiesResponse, { status: 200, success: true });
  const property = propertiesBody.data.find(
    (row) => row.id === this.unitCascadeProperty.id
  );
  assert.ok(property, 'the property must remain');
  assert.ok(
    property.units.some((unit) => unit.id === this.survivingUnit.id),
    'the other unit must remain'
  );
});

// ---------------------------------------------------------------------------
// Rule: Lessees are closed to the direct Data API
// ---------------------------------------------------------------------------

// Given("a landlord's access token") lives in properties.js and arranges the
// owned property, its lessee, and this.directApiToken.

When('the client queries the property_lessees table directly through the Supabase Data API', async function () {
  const response = await queryPropertyLesseesDirectly({
    accessToken: this.dataApiToken,
  });
  this.directApiResponses = [{ table: 'property_lessees', response }];
});

// Then('the request is refused') lives in properties.js and branches on
// this.directApiResponses.

Then('no lessee rows are returned', async function () {
  const responses = this.directApiResponses;
  assert.ok(
    Array.isArray(responses) && responses.length === 1,
    'the scenario must have probed property_lessees'
  );
  const entry = responses.find((item) => item.table === 'property_lessees');
  assert.ok(entry, 'the scenario must have probed property_lessees');
  const lessee = this.directApiLessee;
  assert.ok(lessee && lessee.id, 'the arrangement must own a lessee row for the refusal to hide');

  const response = entry.response;
  assert.ok(
    !Array.isArray(response.body),
    'the refusal must not hand back an array of lessee rows'
  );
  assert.ok(
    !(response.body && Array.isArray(response.body.data)),
    'the refusal must not carry a data row array'
  );
  for (const detail of [
    lessee.id,
    lessee.fullName,
    lessee.idNumber,
    lessee.contactNumber,
    lessee.previousAddress,
  ]) {
    if (typeof detail !== 'string' || detail.length === 0) continue;
    assert.ok(
      !response.text.includes(detail),
      `the refusal must not name the lessee detail ${JSON.stringify(detail)}`
    );
  }
});

// ---------------------------------------------------------------------------
// Rule: The property and unit surfaces show current lessees and history
// ---------------------------------------------------------------------------

Given(
  'a property has a current lessee with contact number and previous address and a past lessee',
  async function () {
    this.lesseeDetailsProperty = await arrangeProbeProperty(this, {
      address: 'Acceptance Probe Way Lessee Details UI',
    });
    this.propertyDetailsSubject = this.lesseeDetailsProperty;
    const today = localToday();
    const property = this.lesseeDetailsProperty;
    const current = {
      fullName: `Elena Cruz ${property.name}`,
      idType: 'Passport',
      idNumber: 'P-778899',
      contactNumber: '+63 917 123 4567',
      previousAddress: '45 Mabini Street',
      leaseStart: addCalendarDays(today, -10),
      leaseEnd: null,
    };
    const past = {
      fullName: `Ramon Bautista ${property.name}`,
      idType: 'Driver License',
      idNumber: 'DL-112233',
      contactNumber: null,
      previousAddress: null,
      leaseStart: addCalendarDays(today, -60),
      leaseEnd: addCalendarDays(today, -2),
    };
    this.lesseeDetailsCurrent = current;
    this.lesseeDetailsPast = past;

    // Arrange the lessees through the property details add/edit/delete
    // controls so this scenario also proves the surface can manage them.
    const page = requirePage(this);
    await shell.open(page);
    await propertiesView.open(page);
    await propertiesView.expectProperty(page, property.name);
    await propertyDetails.open(page, property.name);
    const scope = propertyDetails.propertyLevelLessees(page);

    // Delete flow: add a throwaway lessee and delete it.
    const disposableName = `Disposable Tenant ${property.name}`;
    await propertyDetails.addLessee(page, {
      fullName: disposableName,
      idType: 'Passport',
      idNumber: 'TEMP-000',
      leaseStart: addCalendarDays(today, -5),
      scopeUnitName: null,
    });
    const disposableRow = propertyDetails.lesseeRow(page, scope, disposableName);
    await disposableRow.waitFor({ state: 'visible', timeout: WAIT_MS });
    await propertyDetails.deleteLessee(page, disposableName);
    await disposableRow.waitFor({ state: 'detached', timeout: WAIT_MS });

    // Edit flow: add the past lessee draft, then edit every field to the
    // final past values (including clearing optional fields to null).
    const draftEditName = `Ramon Bautista Draft ${property.name}`;
    await propertyDetails.addLessee(page, {
      fullName: draftEditName,
      idType: 'Passport',
      idNumber: 'DRAFT-112233',
      contactNumber: 'Temporary Contact',
      previousAddress: 'Temporary Address',
      leaseStart: addCalendarDays(today, -20),
      leaseEnd: addCalendarDays(today, -1),
      scopeUnitName: null,
    });
    await propertyDetails
      .lesseeRow(page, scope, draftEditName)
      .waitFor({ state: 'visible', timeout: WAIT_MS });
    await propertyDetails.editLessee(page, draftEditName, {
      fullName: past.fullName,
      idType: past.idType,
      idNumber: past.idNumber,
      contactNumber: '',
      previousAddress: '',
      leaseStart: past.leaseStart,
      leaseEnd: past.leaseEnd,
    });
    await propertyDetails
      .lesseeRow(page, scope, draftEditName)
      .waitFor({ state: 'detached', timeout: WAIT_MS });
    await propertyDetails
      .lesseeRow(page, scope, past.fullName)
      .waitFor({ state: 'visible', timeout: WAIT_MS });

    // Add flow: add the current lessee through the form.
    await propertyDetails.addLessee(page, { ...current, scopeUnitName: null });
    await propertyDetails
      .lesseeRow(page, scope, current.fullName)
      .waitFor({ state: 'visible', timeout: WAIT_MS });

    const rows = await fetchLessees(this);
    const storedCurrent = rows.find(
      (row) => row.propertyId === property.id && row.fullName === current.fullName
    );
    const storedPast = rows.find(
      (row) => row.propertyId === property.id && row.fullName === past.fullName
    );
    assert.ok(storedCurrent, 'the UI add lessee form must persist the current lessee');
    assert.ok(storedPast, 'the UI edit flow must persist the past lessee');
    assertPropertyLesseeRow(storedCurrent, {
      label: 'UI-created current lessee',
      propertyId: property.id,
    });
    assertPropertyLesseeRow(storedPast, {
      label: 'UI-edited past lessee',
      propertyId: property.id,
    });
    assert.strictEqual(
      storedCurrent.contactNumber,
      current.contactNumber,
      'the UI contact number must round-trip'
    );
    assert.strictEqual(
      storedCurrent.previousAddress,
      current.previousAddress,
      'the UI previous address must round-trip'
    );
    assert.strictEqual(storedPast.contactNumber, null, 'clearing contact through the form must store null');
    assert.strictEqual(storedPast.previousAddress, null, 'clearing previous address must store null');
    assert.strictEqual(storedPast.leaseEnd, past.leaseEnd, 'the edited lease end date must round-trip');
  }
);

// When('the landlord opens the property details') lives in property-accounts.js
// and opens this.propertyDetailsSubject.

Then(
  'the current lessee is listed with name, ID type, ID number, contact number, previous address, and lease period',
  async function () {
    const page = requirePage(this);
    const expected = this.lesseeDetailsCurrent;
    assert.ok(expected, 'the Given must arrange a current lessee');
    const group = propertyDetails.propertyLevelLessees(page);
    await group.waitFor({ state: 'visible', timeout: WAIT_MS });
    const current = propertyDetails.currentLesseesList(group);
    await current.waitFor({ state: 'visible', timeout: WAIT_MS });
    const row = propertyDetails.lesseeRow(page, current, expected.fullName);
    await row.waitFor({ state: 'visible', timeout: WAIT_MS });
    const text = await row.innerText();
    assert.ok(text.includes(expected.fullName), 'the current lessee row must show its full name');
    assert.match(
      text,
      new RegExp(`ID type:\\s*${escapeRegExp(expected.idType)}`),
      'the current lessee row must show its ID type'
    );
    assert.match(
      text,
      new RegExp(`ID number:\\s*${escapeRegExp(expected.idNumber)}`),
      'the current lessee row must show its ID number'
    );
    assert.match(
      text,
      new RegExp(`Contact number:\\s*${escapeRegExp(expected.contactNumber)}`),
      'the current lessee row must show its contact number'
    );
    assert.match(
      text,
      new RegExp(`Previous address:\\s*${escapeRegExp(expected.previousAddress)}`),
      'the current lessee row must show its previous address'
    );
    assert.ok(
      text.includes(`${expected.leaseStart} \u2013 open-ended`),
      `the lease period must show as "${expected.leaseStart} – open-ended", got: ${text}`
    );
    assert.ok(!/null/i.test(text), 'blank optional fields must not render as null text');

    const history = propertyDetails.leaseHistoryList(group);
    if ((await history.count()) > 0) {
      assert.strictEqual(
        await propertyDetails.lesseeRow(page, history, expected.fullName).count(),
        0,
        'a current lessee must not appear under the lease history'
      );
    }
  }
);

Then('the past lessee appears under the lease history', async function () {
  const page = requirePage(this);
  const expected = this.lesseeDetailsPast;
  assert.ok(expected, 'the Given must arrange a past lessee');
  const group = propertyDetails.propertyLevelLessees(page);
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  const history = propertyDetails.leaseHistoryList(group);
  await history.waitFor({ state: 'visible', timeout: WAIT_MS });
  const row = propertyDetails.lesseeRow(page, history, expected.fullName);
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await row.innerText();
  assert.ok(text.includes(expected.fullName), 'the past lessee row must show its full name');
  assert.match(text, /\bPast\b/i, 'the past lessee must be marked past in the lease history');
  assert.ok(
    text.includes(`${expected.leaseStart} \u2013 ${expected.leaseEnd}`),
    `the past lease period must show "${expected.leaseStart} – ${expected.leaseEnd}", got: ${text}`
  );
  assert.ok(!/Contact number:/i.test(text), 'a blank contact number must be omitted from display');
  assert.ok(
    !/Previous address:/i.test(text),
    'a blank previous address must be omitted from display'
  );
  assert.ok(!/null/i.test(text), 'blank optional fields must not render as null text');

  const current = propertyDetails.currentLesseesList(group);
  if ((await current.count()) > 0) {
    assert.strictEqual(
      await propertyDetails.lesseeRow(page, current, expected.fullName).count(),
      0,
      'a past lessee must not appear among current lessees'
    );
  }
});

Given('a property has no current lessee', async function () {
  this.lesseeEmptyProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Empty',
  });
  this.propertyDetailsSubject = this.lesseeEmptyProperty;
});

Then('the surface says there is no current lessee', async function () {
  const page = requirePage(this);
  const group = propertyDetails.propertyLevelLessees(page);
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  const copy = propertyDetails.noCurrentLesseeCopy(group);
  await copy.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = (await copy.innerText()).trim();
  assert.match(
    text,
    /no current lessee/i,
    `the surface must say there is no current lessee, got: "${text}"`
  );
});

Then('it does not show an empty unexplained list', async function () {
  const page = requirePage(this);
  const group = propertyDetails.propertyLevelLessees(page);
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.strictEqual(
    await propertyDetails.currentLesseesList(group).count(),
    0,
    'no empty current-lessees list may stand in for the no-current message'
  );
  assert.strictEqual(
    await propertyDetails.leaseHistoryList(group).count(),
    0,
    'no empty lease-history list may stand in for the no-current message'
  );
  const copy = propertyDetails.noCurrentLesseeCopy(group);
  await copy.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = (await group.innerText()).trim();
  assert.ok(text.length > 0, 'the property-level lessees group must carry the explanation');
  assert.match(text, /no current lessee/i, 'the group must explain that there is no current lessee');
});

Given('the lessees API is unreachable', async function () {
  this.lesseeUnreachableProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Lessee Unreachable',
  });
  this.propertyDetailsSubject = this.lesseeUnreachableProperty;
  this.lesseeUnreachable = true;
  this.lesseeAborts = [];
  const page = requirePage(this);
  await propertyDetails.breakLesseesReachability(page, (url) => {
    this.lesseeAborts.push(url);
  });
});

// Then('the surface names the failed connection and the recovery') lives in
// payment-reminders-web.js and branches on this.lesseeUnreachable.

Then('it does not show an empty current-lessee list as though the record were empty', async function () {
  const page = requirePage(this);
  const section = propertyDetails.lesseesSection(page);
  const marker = await propertyDetails.expectUnreachableLesseesState(page);
  assert.strictEqual(
    await marker.getAttribute('role'),
    'status',
    'the unreachable lessees state must announce itself as a status'
  );
  assert.strictEqual(
    await propertyDetails.currentLesseesList(section).count(),
    0,
    'a failed lessees fetch must not render a current-lessees list'
  );
  assert.strictEqual(
    await propertyDetails.leaseHistoryList(section).count(),
    0,
    'a failed lessees fetch must not render a lease-history list'
  );
  const sectionText = await section.innerText();
  assert.ok(
    !/no current lessee/i.test(sectionText),
    `a failed lessees fetch must not print the no-current copy (saw: "${sectionText.trim()}")`
  );
  await waitFor(() => this.lesseeAborts.length > 0, {
    timeoutMs: 30_000,
    intervalMs: 250,
    label: 'the surface’s lessees request to reach the aborted route',
  });
  assert.ok(
    this.lesseeAborts.every((url) => new URL(url).pathname.startsWith('/api/property-lessees')),
    `the aborted requests must be the property-lessees route, saw: ${this.lesseeAborts.join(', ')}`
  );
  await propertyDetails.restoreLesseesReachability(page);
});
