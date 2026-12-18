'use strict';

// Step definitions for the property-accounts capability and the properties /
// web-app deltas it carries: explicit units, flexible accounts, update/cascade
// rules, the closed Data API tables, and the create/edit/details surfaces.
//
// Every row is arranged through the authenticated API on a run-stamped probe
// property, and the After hook's property delete cascades those units and
// accounts away. UI-created properties are looked up through the API and
// registered for the same cleanup as soon as the create settles.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const {
  assertEnvelope,
  assertPropertyRow,
  assertPropertyUnitRow,
  assertPropertyAccountRow,
} = require('../support/api-shapes');
const { waitFor } = require('../support/harness');
const api = require('../support/api-client');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const propertiesView = require('../pages/properties-view');
const addPropertyModal = require('../pages/add-property-modal');
const propertyDetails = require('../pages/property-details-dialog');

const WAIT_MS = 20_000;

// ---------------------------------------------------------------------------
// Shared readers and assertion helpers
// ---------------------------------------------------------------------------

function listedProperties(response, label = 'property list') {
  const body = assertEnvelope(response, { status: 200, success: true });
  assert.ok(Array.isArray(body.data), `${label}: data must be an array of properties`);
  for (const row of body.data) {
    assertPropertyRow(row, { label });
  }
  return body.data;
}

async function fetchOwnedProperties(world, subject = undefined) {
  const response = subject
    ? await world.fetchPropertiesListAsQuiet(subject)
    : await world.fetchPropertiesListQuiet();
  return listedProperties(response, subject ? 'the subject owner’s list' : 'the owner’s list');
}

async function refreshProperty(world, propertyId, subject = undefined) {
  const rows = await fetchOwnedProperties(world, subject);
  const row = rows.find((candidate) => candidate.id === propertyId);
  assert.ok(row, `the property ${propertyId} must still be listed`);
  return row;
}

async function arrangeProbeProperty(world, overrides = {}) {
  const response = await world.postProbeProperty(overrides);
  const body = assertEnvelope(response, { status: 201, success: true });
  return assertPropertyRow(body.data, { label: 'arranged property' });
}

function assertNoData(body, label) {
  assert.ok(!('data' in body), `${label} must carry no data`);
}

function assertRefusedResponse(response, status, label = 'refusal') {
  const body = assertEnvelope(response, { status, success: false });
  assertNoData(body, label);
  return body;
}

function assertLastRefusal(world, status) {
  if (Array.isArray(world.refusalResponses) && world.refusalResponses.length > 0) {
    for (const response of world.refusalResponses) {
      assertRefusedResponse(response, status, 'refusal response');
    }
    return;
  }
  assertRefusedResponse(world.lastResponse(), status, 'the refusal');
}

function unitIdsOf(row) {
  return new Set(row.units.map((unit) => unit.id));
}

function expectedOptionalValue(account, key) {
  const value = account[key];
  return value === undefined || value === null ? null : value;
}

/** Assert that a property carries the units and accounts of a create payload. */
function assertCreatedDetails(row, payload, label) {
  const expectedUnits = payload.units || [];
  assert.strictEqual(
    row.units.length,
    expectedUnits.length,
    `${label}: expected ${expectedUnits.length} unit(s), found ${row.units.length}`
  );
  expectedUnits.forEach((expectedUnit, index) => {
    assert.strictEqual(
      row.units[index].name,
      expectedUnit.name,
      `${label}: unit ${index} must round-trip its name`
    );
  });

  const unitByName = new Map(row.units.map((unit) => [unit.name, unit]));
  const expectedAccounts = [];
  for (const unit of expectedUnits) {
    for (const account of unit.accounts || []) {
      expectedAccounts.push({ ...account, unitId: unitByName.get(unit.name).id });
    }
  }
  for (const account of payload.accounts || []) {
    expectedAccounts.push({ ...account, unitId: null });
  }

  assert.strictEqual(
    row.accounts.length,
    expectedAccounts.length,
    `${label}: expected ${expectedAccounts.length} account(s), found ${row.accounts.length}`
  );
  for (const expected of expectedAccounts) {
    const match = row.accounts.find((account) => account.label === expected.label);
    assert.ok(match, `${label}: the account "${expected.label}" must be listed`);
    assert.strictEqual(match.unitId, expected.unitId, `${label}: "${expected.label}" scope must match`);
    assert.strictEqual(match.provider, expectedOptionalValue(expected, 'provider'), `${label}: provider`);
    assert.strictEqual(
      match.accountNumber,
      expectedOptionalValue(expected, 'accountNumber'),
      `${label}: accountNumber`
    );
    assert.strictEqual(
      match.meterNumber,
      expectedOptionalValue(expected, 'meterNumber'),
      `${label}: meterNumber`
    );
    assert.strictEqual(match.notes, expectedOptionalValue(expected, 'notes'), `${label}: notes`);
  }
}

function initialPayloadOnWorld(world) {
  const payload = world.unitsAndAccountsPayload || world.initialUnitsAccountsPayload;
  assert.ok(payload, 'the create payload must have been arranged first');
  return payload;
}

async function postRejectedInitialAccount(world) {
  const payload = world.probePayload();
  const unitName = `Rollback Unit ${payload.name}`;
  const accountNumber = `ROLLBACK-${payload.name}`;
  world.rollbackMarkers = { unitName, accountNumber };
  await world.postProperty({
    ...payload,
    units: [{ name: unitName }],
    accounts: [{ label: '   ', provider: 'Meralco', accountNumber }],
  });
}

async function assertNoRejectedRows(world) {
  const rows = await fetchOwnedProperties(world);
  const persisted = rows.filter((row) => world.probeNames.includes(row.name));
  assert.deepStrictEqual(
    persisted.map((row) => row.name),
    [],
    'rejected payloads must not persist a property'
  );

  const markers = world.rollbackMarkers;
  if (!markers) return;
  for (const row of rows) {
    for (const unit of row.units) {
      assert.notStrictEqual(
        unit.name,
        markers.unitName,
        `the rejected unit "${markers.unitName}" must not be persisted`
      );
    }
    for (const account of row.accounts) {
      assert.notStrictEqual(
        account.accountNumber,
        markers.accountNumber,
        `the rejected account "${markers.accountNumber}" must not be persisted`
      );
    }
  }
}

function registerCreatedUiProperty(world, row) {
  if (!world.createdPropertyIds.includes(row.id)) {
    world.createdPropertyIds.push(row.id);
  }
}

async function findOwnedPropertyByName(world, name) {
  const rows = await fetchOwnedProperties(world);
  const row = rows.find((candidate) => candidate.name === name);
  assert.ok(row, `the UI-created property "${name}" must exist through the API`);
  return assertPropertyRow(row, { label: 'UI-created property' });
}

async function registerUiCreatedProperty(world, name) {
  const row = await findOwnedPropertyByName(world, name);
  registerCreatedUiProperty(world, row);
  return row;
}

function isUiAccountContext(world) {
  return world.uiAccountContext === true;
}

// ---------------------------------------------------------------------------
// properties delta: updated list, create, update, delete
// ---------------------------------------------------------------------------

Then('each property carries its units array and accounts array', async function () {
  const rows = listedProperties(this.lastResponse(), 'the owner’s ordered properties');
  for (const row of rows) {
    assert.ok(Array.isArray(row.units), `property ${row.id}.units must be an array`);
    assert.ok(Array.isArray(row.accounts), `property ${row.id}.accounts must be an array`);
    for (const unit of row.units) {
      assertPropertyUnitRow(unit, { propertyId: row.id, label: 'listed property unit' });
    }
    for (const account of row.accounts) {
      assertPropertyAccountRow(account, {
        propertyId: row.id,
        unitIds: unitIdsOf(row),
        label: 'listed property account',
      });
    }
  }
});

Then('their units and accounts are absent', async function () {
  const response = this.lastResponse();
  const other = this.secondOwnerRow;
  assert.ok(other, 'the Given must have arranged the other owner’s property');
  assert.ok(other.units.length > 0, 'the arrangement must give the other owner a unit');
  assert.ok(other.accounts.length > 0, 'the arrangement must give the other owner an account');

  for (const unit of other.units) {
    assert.ok(!response.text.includes(unit.id), 'the other owner’s unit id must be absent');
    assert.ok(!response.text.includes(unit.name), 'the other owner’s unit name must be absent');
  }
  for (const account of other.accounts) {
    assert.ok(!response.text.includes(account.id), 'the other owner’s account id must be absent');
    assert.ok(!response.text.includes(account.label), 'the other owner’s account label must be absent');
  }
  const rows = listedProperties(response, 'the owner’s list');
  for (const row of rows) {
    assert.notStrictEqual(row.id, other.id, 'the other owner’s property must be absent');
    for (const unit of row.units) {
      assert.ok(
        !other.units.some((otherUnit) => otherUnit.id === unit.id),
        'the other owner’s units must not hang from another property'
      );
    }
    for (const account of row.accounts) {
      assert.ok(
        !other.accounts.some((otherAccount) => otherAccount.id === account.id),
        'the other owner’s accounts must not hang from another property'
      );
    }
  }
});

Given('a signed-in landlord posts a valid property payload with units and accounts', async function () {
  this.unitsAndAccountsPayload = this.probePayload({
    units: [
      {
        name: 'Unit 1',
        accounts: [
          {
            label: 'Water',
            provider: 'Maynilad',
            accountNumber: '68544368',
            meterNumber: 'AJP-15-24-580490',
          },
        ],
      },
    ],
    accounts: [
      {
        label: 'Electricity',
        provider: 'Meralco',
        accountNumber: '1234',
      },
    ],
  });
  await this.postProperty(this.unitsAndAccountsPayload);
});

Then('the system persists the property with those units and accounts', async function () {
  const createdId = this.lastResponse().body && this.lastResponse().body.data.id;
  assert.ok(createdId, 'the create response must carry the created property id');
  const row = await refreshProperty(this, createdId);
  assertCreatedDetails(row, initialPayloadOnWorld(this), 'persisted property');
});

Then('the response is HTTP 201 with success true and the created property carrying them in data', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 201, success: true });
  assertPropertyRow(body.data, { label: 'created property with units and accounts' });
  assertCreatedDetails(body.data, initialPayloadOnWorld(this), 'created property');
});

Then('the response is HTTP 201 with the property carrying both units and both accounts', async function () {
  const body = assertEnvelope(this.lastResponse(), { status: 201, success: true });
  const row = assertPropertyRow(body.data, { label: 'created property with initial records' });
  assertCreatedDetails(row, initialPayloadOnWorld(this), 'created property');
});

Given('a signed-in client posts a valid property payload whose units value is a negative number', async function () {
  await this.postProperty(this.probePayload({ units: -1 }));
});

Given('a signed-in client posts a valid property payload whose units value is a number', async function () {
  await this.postProperty(this.probePayload({ units: 2 }));
});

Given('a signed-in client posts a valid property payload with an account whose label is blank', async function () {
  await postRejectedInitialAccount(this);
});

Given('a signed-in landlord posts a new property carrying an account with a blank label', async function () {
  await postRejectedInitialAccount(this);
});

Then('no property, unit, or account is persisted', async function () {
  await assertNoRejectedRows(this);
});

// --- update property ---

When('the landlord updates its name, address, type, or active flag', async function () {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  this.propertyUpdatePayload = {
    name: `${this.ownedProperty.name} Updated`,
    address: 'Acceptance Probe Way Updated',
    type: 'commercial',
    isActive: false,
  };
  this.propertyUpdateResponse = await this.patchProperty(
    this.ownedProperty.id,
    this.propertyUpdatePayload
  );
});

Then('the response is HTTP 200 with success true and the updated property in data', async function () {
  const response = this.propertyUpdateResponse || this.lastResponse();
  const body = assertEnvelope(response, { status: 200, success: true });
  const row = assertPropertyRow(body.data, { label: 'updated property' });
  assert.strictEqual(row.name, this.propertyUpdatePayload.name, 'updated name must round-trip');
  assert.strictEqual(row.address, this.propertyUpdatePayload.address, 'updated address must round-trip');
  assert.strictEqual(row.type, this.propertyUpdatePayload.type, 'updated type must round-trip');
  assert.strictEqual(row.isActive, this.propertyUpdatePayload.isActive, 'updated active flag must round-trip');
  this.updatedPropertyRow = row;
});

Then('the property list shows the updated fields', async function () {
  const row = await refreshProperty(this, this.ownedProperty.id);
  assert.strictEqual(row.name, this.propertyUpdatePayload.name, 'listed name must be updated');
  assert.strictEqual(row.address, this.propertyUpdatePayload.address, 'listed address must be updated');
  assert.strictEqual(row.type, this.propertyUpdatePayload.type, 'listed type must be updated');
  assert.strictEqual(row.isActive, this.propertyUpdatePayload.isActive, 'listed active flag must be updated');
});

When('the landlord updates it with an invalid field value', async function () {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  this.propertyBeforeInvalidUpdate = await refreshProperty(this, this.ownedProperty.id);
  this.invalidPropertyUpdateResponse = await this.patchProperty(this.ownedProperty.id, {
    type: 'industrial',
  });
});

Then('the property is unchanged', async function () {
  const row = await refreshProperty(this, this.ownedProperty.id);
  const snapshot = this.propertyBeforeInvalidUpdate;
  assert.ok(snapshot, 'the arrangement must snapshot the property before the invalid update');
  assert.strictEqual(row.name, snapshot.name, 'name must be unchanged');
  assert.strictEqual(row.address, snapshot.address, 'address must be unchanged');
  assert.strictEqual(row.type, snapshot.type, 'type must be unchanged');
  assert.strictEqual(row.isActive, snapshot.isActive, 'isActive must be unchanged');
  assert.deepStrictEqual(
    row.units.map((unit) => unit.id),
    snapshot.units.map((unit) => unit.id),
    'units must be unchanged'
  );
  assert.deepStrictEqual(
    row.accounts.map((account) => account.id),
    snapshot.accounts.map((account) => account.id),
    'accounts must be unchanged'
  );
});

When('the signed-in landlord patches that property id', async function () {
  this.secondOwnerSubject = this.secondOwnerSubject || (await this.seededSubject('second'));
  const rows = listedProperties(
    await this.fetchPropertiesListAsQuiet(this.secondOwnerSubject),
    'the other landlord’s list'
  );
  this.secondOwnerPropertyBefore = rows.find((row) => row.id === this.subjectPropertyId);
  assert.ok(
    this.secondOwnerPropertyBefore,
    `the other owner’s property ${this.subjectPropertyId} must be listed before the patch`
  );
  this.foreignPatchResponse = await this.patchProperty(this.subjectPropertyId, {
    name: 'Acceptance Probe Hacked Property',
    address: 'Acceptance Probe Hacked Way',
  });
});

Then('the property remains unchanged', async function () {
  const rows = listedProperties(
    await this.fetchPropertiesListAsQuiet(this.secondOwnerSubject),
    'the other landlord’s list'
  );
  const row = rows.find((candidate) => candidate.id === this.subjectPropertyId);
  assert.ok(row, 'the other owner’s property must remain listed');
  const snapshot = this.secondOwnerPropertyBefore;
  assert.ok(snapshot, 'the arrangement must snapshot the other owner’s property');
  assert.strictEqual(row.name, snapshot.name, 'the foreign property name must be unchanged');
  assert.strictEqual(row.address, snapshot.address, 'the foreign property address must be unchanged');
  assert.strictEqual(row.type, snapshot.type, 'the foreign property type must be unchanged');
  assert.strictEqual(row.isActive, snapshot.isActive, 'the foreign active flag must be unchanged');
  assert.deepStrictEqual(row.units, snapshot.units, 'the foreign property units must be unchanged');
  assert.deepStrictEqual(row.accounts, snapshot.accounts, 'the foreign property accounts must be unchanged');
});

// --- property delete cascade ---

Given('a property has units and accounts', async function () {
  this.cascadeProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Cascade Units Accounts',
    units: [
      {
        name: 'Unit 1',
        accounts: [
          {
            label: 'Water',
            provider: 'Maynilad',
            accountNumber: '68544368',
            meterNumber: 'AJP-15-24-580490',
          },
        ],
      },
      {
        name: 'Unit 2',
        accounts: [
          {
            label: 'Electricity',
            provider: 'Meralco',
            accountNumber: '1234',
          },
        ],
      },
    ],
    accounts: [
      {
        label: 'Property Tax',
        provider: 'BIR',
        accountNumber: 'TDN-001',
        notes: 'Annual',
      },
    ],
  });
  this.cascadeOtherProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Cascade Units Other',
    units: [
      {
        name: 'Other Unit',
        accounts: [
          {
            label: 'Other Water',
            provider: 'Maynilad',
            accountNumber: 'OTHER-68544368',
          },
        ],
      },
    ],
    accounts: [{ label: 'Other Tax', accountNumber: 'OTHER-TDN-1' }],
  });
});

When('the landlord deletes the property', async function () {
  assert.ok(this.cascadeProperty && this.cascadeProperty.id, 'the Given must arrange a property');
  this.propertyDeleteResponse = await this.deletePropertyById(this.cascadeProperty.id);
});

When('the landlord asks to delete the property', async function () {
  assert.ok(this.cascadeProperty && this.cascadeProperty.id, 'the Given must arrange a property');
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.cascadeProperty.name);
  this.cascadeDeleteConfirm = await propertiesView.askDeleteProperty(
    page,
    this.cascadeProperty.name
  );
});

Then('the confirmation names the units and accounts that will be deleted', async function () {
  const page = requirePage(this);
  const property = this.cascadeProperty;
  assert.ok(property, 'the Given must arrange a property with units and accounts');
  const confirm =
    this.cascadeDeleteConfirm ||
    propertiesView.propertyDeleteConfirm(page, property.name);
  const unitCount = property.units.length;
  const accountCount = property.accounts.length;
  const unitsLabel = `${unitCount} ${unitCount === 1 ? 'unit' : 'units'}`;
  const accountsLabel = `${accountCount} ${accountCount === 1 ? 'account' : 'accounts'}`;
  const expected = `Its ${unitsLabel} and ${accountsLabel} will be deleted with it.`;

  await waitFor(
    async () => {
      const text = await confirm.innerText();
      return text.includes(expected);
    },
    {
      timeoutMs: WAIT_MS,
      intervalMs: 100,
      label: `the confirmation to name ${unitsLabel} and ${accountsLabel}`,
    }
  );
  const copy = await confirm.innerText();
  assert.ok(copy.includes(expected), `confirmation must say "${expected}", got: ${copy}`);
  await propertiesView.cancelPropertyDelete(page, property.name);
});

Then('its units are gone', async function () {
  const property = this.cascadeProperty;
  assert.ok(property && property.units.length > 0, 'the Given must arrange units');
  const rows = await fetchOwnedProperties(this);
  for (const unit of property.units) {
    for (const row of rows) {
      assert.ok(
        !row.units.some((candidate) => candidate.id === unit.id),
        `the deleted property's unit ${unit.id} must be gone from every property`
      );
    }
    const update = await api.patchPropertyUnit(unit.id, { name: 'Should not exist' });
    assertRefusedResponse(update, 404, 'the deleted unit update');
  }
});

Then('all of its accounts are gone', async function () {
  const property = this.cascadeProperty;
  assert.ok(property && property.accounts.length > 0, 'the Given must arrange accounts');
  const rows = await fetchOwnedProperties(this);
  for (const account of property.accounts) {
    for (const row of rows) {
      assert.ok(
        !row.accounts.some((candidate) => candidate.id === account.id),
        `the deleted property's account ${account.id} must be gone from every property`
      );
    }
    const update = await api.patchPropertyAccount(account.id, {
      label: 'Should not exist',
    });
    assertRefusedResponse(update, 404, 'the deleted account update');
  }
});

Then("another property's accounts remain", async function () {
  const other = this.cascadeOtherProperty;
  assert.ok(other && other.accounts.length > 0, 'the Given must arrange another property with accounts');
  const row = await refreshProperty(this, other.id);
  const accountIds = row.accounts.map((account) => account.id);
  for (const account of other.accounts) {
    assert.ok(accountIds.includes(account.id), `the other property's account ${account.id} must remain`);
    const survivor = row.accounts.find((candidate) => candidate.id === account.id);
    assertPropertyAccountRow(survivor, {
      propertyId: row.id,
      unitIds: unitIdsOf(row),
      label: 'surviving other property account',
    });
    assert.strictEqual(survivor.label, account.label, 'the surviving account label must match');
  }
  assert.ok(
    row.units.some((unit) => unit.id === other.units[0].id),
    'the other property’s units must remain too'
  );
});

// ---------------------------------------------------------------------------
// property-accounts: units
// ---------------------------------------------------------------------------

When('the landlord adds a unit named {string} to that property', async function (unitName) {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  this.addedUnitName = unitName;
  this.unitCreateResponse = await this.postPropertyUnit({
    propertyId: this.ownedProperty.id,
    name: unitName,
  });
});

Then('the unit is listed with that property', async function () {
  const body = assertEnvelope(this.unitCreateResponse || this.lastResponse(), {
    status: 201,
    success: true,
  });
  const created = assertPropertyUnitRow(body.data, {
    propertyId: this.ownedProperty.id,
    label: 'created unit',
  });
  this.createdUnit = created;

  const row = await refreshProperty(this, this.ownedProperty.id);
  const listed = row.units.find((unit) => unit.id === created.id);
  assert.ok(listed, `the created unit ${created.id} must be listed with its property`);
  assertPropertyUnitRow(listed, { propertyId: row.id, label: 'listed unit' });
  this.listedUnit = listed;
});

Then('the unit carries its id, property id, and name', async function () {
  const unit = this.listedUnit || this.createdUnit;
  assert.ok(unit, 'a created/listed unit must be available first');
  assert.ok(typeof unit.id === 'string' && unit.id.length > 0, 'the unit must carry its id');
  assert.strictEqual(unit.propertyId, this.ownedProperty.id, 'the unit must carry its property id');
  assert.strictEqual(unit.name, this.addedUnitName, 'the unit must carry its name');
  assert.ok(!Number.isNaN(Date.parse(unit.createdAt)), 'the unit createdAt must be a timestamp');
  assert.ok(!Number.isNaN(Date.parse(unit.updatedAt)), 'the unit updatedAt must be a timestamp');
});

Given('a property already has a unit named {string}', async function (unitName) {
  this.unitProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Unit Duplicate',
    units: [{ name: unitName }],
  });
  this.existingUnit = this.unitProperty.units.find((unit) => unit.name === unitName);
  assert.ok(this.existingUnit, `the arrangement must create the unit "${unitName}"`);
});

When('the landlord adds another unit named {string} to the same property', async function (unitName) {
  this.duplicateUnitResponse = await this.postPropertyUnit({
    propertyId: this.unitProperty.id,
    name: unitName,
  });
});

Then('the request is refused with HTTP 400 and success false', async function () {
  assertRefusedResponse(this.lastResponse(), 400, 'the duplicate unit refusal');
});

Then('the property still has one unit', async function () {
  const row = await refreshProperty(this, this.unitProperty.id);
  assert.strictEqual(row.units.length, 1, 'the property must still have exactly one unit');
  assert.strictEqual(row.units[0].name, this.existingUnit.name, 'the existing unit name must remain');
});

Given('a property has a unit named {string}', async function (unitName) {
  this.unitProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Unit Rename Delete',
    units: [{ name: unitName }],
  });
  this.existingUnit = this.unitProperty.units.find((unit) => unit.name === unitName);
  assert.ok(this.existingUnit, `the arrangement must create the unit "${unitName}"`);
  this.subjectUnitId = this.existingUnit.id;
});

When('the landlord renames it to {string}', async function (nextName) {
  assert.ok(this.existingUnit && this.existingUnit.id, 'the Given must arrange a unit');
  this.renamedUnitName = nextName;
  this.renameUnitResponse = await this.patchPropertyUnit(this.existingUnit.id, {
    name: nextName,
  });
});

Then('the property lists the unit as {string}', async function (name) {
  const response = this.renameUnitResponse || this.lastResponse();
  const body = assertEnvelope(response, { status: 200, success: true });
  const updated = assertPropertyUnitRow(body.data, {
    propertyId: this.unitProperty.id,
    label: 'updated unit',
  });
  assert.strictEqual(updated.name, name, 'the PATCH response must carry the new name');

  const row = await refreshProperty(this, this.unitProperty.id);
  const listed = row.units.find((unit) => unit.id === this.subjectUnitId);
  assert.ok(listed, `the renamed unit ${this.subjectUnitId} must be listed with its property`);
  assertPropertyUnitRow(listed, { propertyId: row.id, label: 'listed renamed unit' });
  assert.strictEqual(listed.name, name, 'the property must list the renamed unit');
});

When('the landlord deletes that unit', async function () {
  assert.ok(this.subjectUnitId, 'the Given must arrange a unit');
  this.deleteUnitResponse = await this.deletePropertyUnitById(this.subjectUnitId);
});

Then('the unit is gone from the property', async function () {
  const response = this.deleteUnitResponse || this.lastResponse();
  assertEnvelope(response, { status: 200, success: true });
  const row = await refreshProperty(this, this.unitProperty.id);
  assert.ok(
    !row.units.some((unit) => unit.id === this.subjectUnitId),
    `the deleted unit ${this.subjectUnitId} must be gone from the property`
  );
  const update = await api.patchPropertyUnit(this.subjectUnitId, { name: 'Should not exist' });
  assertRefusedResponse(update, 404, 'the deleted unit update');
});

Given('a property belongs to landlord A', async function () {
  this.landlordAProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Unit Owner A',
  });
  this.landlordASubject = await this.seededSubject('primary');
  this.landlordBSubject = await this.seededSubject('second');
});

When('landlord B adds a unit to that property', async function () {
  assert.ok(this.landlordAProperty && this.landlordAProperty.id, 'the Given must arrange landlord A’s property');
  this.landlordBUnitResponse = await this.postPropertyUnit(
    { propertyId: this.landlordAProperty.id, name: 'Unit 1' },
    this.landlordBSubject
  );
});

Then('the request answers 404 with success false', async function () {
  assertLastRefusal(this, 404);
});

Then('no unit is created', async function () {
  const row = await refreshProperty(this, this.landlordAProperty.id, this.landlordASubject);
  assert.deepStrictEqual(row.units, [], 'the foreign property must still have no units');
  for (const owned of await fetchOwnedProperties(this)) {
    assert.ok(
      !owned.units.some((unit) => unit.propertyId === this.landlordAProperty.id),
      'no unit may be created on landlord A’s property'
    );
  }
});

Given('a unit request with no access token', async function () {
  this.unitAuthProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Unit Unauthenticated',
  });
  this.unitAuthRequest = {
    propertyId: this.unitAuthProperty.id,
    name: 'Unit 1',
  };
});

// When('the API answers'), Then('it answers 401 with the standard envelope'),
// and Then('nothing is read or written') live in payment-reminders.js; those
// shared boundary steps branch on this.unitAuthRequest for the unit scenario.

// ---------------------------------------------------------------------------
// property-accounts: accounts
// ---------------------------------------------------------------------------

Given('a signed-in landlord owns a property with a unit named {string}', async function (unitName) {
  this.accountProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Account Details',
    units: [{ name: unitName }],
  });
  this.accountUnit = this.accountProperty.units.find((unit) => unit.name === unitName);
  assert.ok(this.accountUnit, `the arrangement must create the unit "${unitName}"`);
});

When(
  'the landlord adds an account labelled {string} with provider {string} and account number {string} to the property',
  async function (label, provider, accountNumber) {
    assert.ok(this.accountProperty && this.accountProperty.id, 'the Given must arrange a property');
    this.propertyAccountInput = { label, provider, accountNumber };
    this.propertyAccountResponse = await this.postPropertyAccount({
      propertyId: this.accountProperty.id,
      label,
      provider,
      accountNumber,
    });
  }
);

When(
  'adds an account labelled {string} with provider {string}, contract account {string}, and meter number {string} to {string}',
  async function (label, provider, accountNumber, meterNumber, unitName) {
    assert.ok(this.accountProperty && this.accountProperty.id, 'the property must be arranged first');
    let unit = (this.accountProperty.units || []).find((candidate) => candidate.name === unitName);
    if (!unit) {
      const row = await refreshProperty(this, this.accountProperty.id);
      unit = row.units.find((candidate) => candidate.name === unitName);
    }
    assert.ok(unit, `the property must carry the unit "${unitName}"`);
    this.unitAccountInput = { label, provider, accountNumber, meterNumber, unitId: unit.id };
    this.unitAccountResponse = await this.postPropertyAccount({
      propertyId: this.accountProperty.id,
      unitId: unit.id,
      label,
      provider,
      accountNumber,
      meterNumber,
    });
  }
);

Then('the property lists the Electricity account with no unit id', async function () {
  const createdBody = assertEnvelope(this.propertyAccountResponse, {
    status: 201,
    success: true,
  });
  const created = assertPropertyAccountRow(createdBody.data, {
    propertyId: this.accountProperty.id,
    label: 'created property-level account',
  });
  assert.strictEqual(created.unitId, null, 'a property-level account must carry no unit id');

  const row = await refreshProperty(this, this.accountProperty.id);
  const account = row.accounts.find((candidate) => candidate.id === created.id);
  assert.ok(account, 'the created property-level account must be listed');
  assertPropertyAccountRow(account, {
    propertyId: row.id,
    unitIds: unitIdsOf(row),
    label: 'listed property-level account',
  });
  assert.strictEqual(account.label, 'Electricity', 'the account label must round-trip');
  assert.strictEqual(account.provider, 'Meralco', 'the provider must round-trip');
  assert.strictEqual(account.accountNumber, '1234', 'the account number must round-trip');
  assert.strictEqual(account.meterNumber, null, 'an omitted meter number must be null');
  assert.strictEqual(account.notes, null, 'omitted notes must be null');
  assert.strictEqual(account.unitId, null, 'the Electricity account must have no unit id');
});

Then('the Water account is listed against {string}', async function (unitName) {
  const createdBody = assertEnvelope(this.unitAccountResponse, {
    status: 201,
    success: true,
  });
  const created = assertPropertyAccountRow(createdBody.data, {
    propertyId: this.accountProperty.id,
    unitIds: new Set([this.unitAccountInput.unitId]),
    label: 'created unit-level account',
  });

  const row = await refreshProperty(this, this.accountProperty.id);
  const unit = row.units.find((candidate) => candidate.name === unitName);
  assert.ok(unit, `the property must list the unit "${unitName}"`);
  const account = row.accounts.find((candidate) => candidate.id === created.id);
  assert.ok(account, 'the created Water account must be listed');
  assertPropertyAccountRow(account, {
    propertyId: row.id,
    unitIds: unitIdsOf(row),
    label: 'listed Water account',
  });
  assert.strictEqual(account.label, 'Water', 'the account label must round-trip');
  assert.strictEqual(account.provider, 'Maynilad', 'the provider must round-trip');
  assert.strictEqual(account.accountNumber, '68544368', 'the contract account must round-trip');
  assert.strictEqual(account.meterNumber, 'AJP-15-24-580490', 'the meter number must round-trip');
  assert.strictEqual(account.notes, null, 'omitted notes must be null');
  assert.strictEqual(account.unitId, unit.id, 'the Water account must be attached to the unit');
});

When('the landlord adds an account with a blank label', async function () {
  assert.ok(this.ownedProperty && this.ownedProperty.id, 'the Given must arrange an owned property');
  this.blankLabelMarker = `BLANK-${this.ownedProperty.name}`;
  this.blankLabelResponse = await this.postPropertyAccount({
    propertyId: this.ownedProperty.id,
    label: '   ',
    provider: 'Meralco',
    accountNumber: this.blankLabelMarker,
  });
});

Then('the request answers 400 with success false', async function () {
  assertLastRefusal(this, 400);
});

Then('no account is created', async function () {
  if (this.crossPropertyAccountResponse) {
    for (const property of [this.firstCrossProperty, this.secondCrossProperty]) {
      const row = await refreshProperty(this, property.id);
      assert.deepStrictEqual(
        row.accounts,
        [],
        `the cross-property refusal must not create an account on ${property.id}`
      );
    }
    const rows = await fetchOwnedProperties(this);
    for (const row of rows) {
      assert.ok(
        !row.accounts.some((account) => account.accountNumber === 'CROSS-PROPERTY-1'),
        'the cross-property refusal must not persist an account anywhere'
      );
    }
    return;
  }

  const row = await refreshProperty(this, this.ownedProperty.id);
  assert.deepStrictEqual(row.accounts, [], 'the property must still have no accounts');
  if (this.blankLabelMarker) {
    const rows = await fetchOwnedProperties(this);
    for (const candidate of rows) {
      assert.ok(
        !candidate.accounts.some(
          (account) => account.accountNumber === this.blankLabelMarker
        ),
        'the blank-label refusal must not persist an account anywhere'
      );
    }
  }
});

Given('a landlord owns two properties and a unit on the second property', async function () {
  this.firstCrossProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Cross Property First',
  });
  this.secondCrossProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Cross Property Second',
    units: [{ name: 'Unit 1' }],
  });
  this.secondCrossUnit = this.secondCrossProperty.units[0];
  assert.ok(this.secondCrossUnit, 'the second property must carry a unit');
});

When('the landlord adds an account to the first property naming that unit', async function () {
  this.crossPropertyAccountResponse = await this.postPropertyAccount({
    propertyId: this.firstCrossProperty.id,
    unitId: this.secondCrossUnit.id,
    label: 'Electricity',
    provider: 'Meralco',
    accountNumber: 'CROSS-PROPERTY-1',
  });
});

Then('the request is refused with HTTP 400 with success false', async function () {
  assertRefusedResponse(this.lastResponse(), 400, 'the cross-property unit refusal');
});

Given('landlord A owns an account', async function () {
  this.landlordAProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Account Owner A',
    units: [{ name: 'Unit 1' }],
    accounts: [
      {
        label: 'Electricity',
        provider: 'Meralco',
        accountNumber: '1234',
      },
    ],
  });
  this.landlordAAccount = this.landlordAProperty.accounts.find(
    (account) => account.label === 'Electricity'
  );
  assert.ok(this.landlordAAccount, 'the arrangement must create landlord A’s account');
  this.landlordASubject = await this.seededSubject('primary');
  this.landlordBSubject = await this.seededSubject('second');
});

When('landlord B lists properties', async function () {
  this.landlordBListResponse = await this.getPropertiesListAs(this.landlordBSubject);
});

Then("A's account is absent", async function () {
  const response = this.landlordBListResponse || this.lastResponse();
  const rows = listedProperties(response, 'landlord B’s property list');
  assert.ok(
    !rows.some((row) => row.id === this.landlordAProperty.id),
    'landlord A’s property must be absent from landlord B’s list'
  );
  for (const row of rows) {
    assert.ok(
      !row.accounts.some((account) => account.id === this.landlordAAccount.id),
      'landlord A’s account must be absent from landlord B’s list'
    );
  }
  assert.ok(
    !response.text.includes(this.landlordAProperty.id),
    'the raw response must not name landlord A’s property id'
  );
  assert.ok(
    !response.text.includes(this.landlordAAccount.id),
    'the raw response must not name landlord A’s account id'
  );
});

When('landlord B updates or deletes that account by id', async function () {
  const subject = this.landlordBSubject || (await this.seededSubject('second'));
  const update = await this.patchPropertyAccount(
    this.landlordAAccount.id,
    { label: 'Hacked' },
    subject
  );
  const removal = await this.deletePropertyAccountById(this.landlordAAccount.id, subject);
  this.refusalResponses = [update, removal];
});

Then("A's account is unchanged", async function () {
  const row = await refreshProperty(this, this.landlordAProperty.id, this.landlordASubject);
  const account = row.accounts.find((candidate) => candidate.id === this.landlordAAccount.id);
  assert.ok(account, 'landlord A’s account must remain');
  assertPropertyAccountRow(account, {
    propertyId: row.id,
    unitIds: unitIdsOf(row),
    label: 'landlord A surviving account',
  });
  assert.deepStrictEqual(
    account,
    this.landlordAAccount,
    'landlord A’s account must be unchanged after landlord B’s refused update and delete'
  );
});

Given('a property has an account labelled {string}', async function (label) {
  this.accountEditProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Account Update Delete',
    accounts: [
      {
        label,
        provider: 'Fiber',
        accountNumber: '111111',
      },
    ],
  });
  this.accountEditTarget = this.accountEditProperty.accounts.find(
    (account) => account.label === label
  );
  assert.ok(this.accountEditTarget, `the arrangement must create the account "${label}"`);
});

When('the landlord changes its label to {string} and its account number to {string}', async function (label, accountNumber) {
  assert.ok(this.accountEditTarget && this.accountEditTarget.id, 'the Given must arrange an account');
  this.accountEditExpected = { label, accountNumber };
  this.accountEditResponse = await this.patchPropertyAccount(this.accountEditTarget.id, {
    label,
    accountNumber,
  });
});

Then('the property lists the account with the new label and account number', async function () {
  const body = assertEnvelope(this.accountEditResponse || this.lastResponse(), {
    status: 200,
    success: true,
  });
  const updated = assertPropertyAccountRow(body.data, {
    propertyId: this.accountEditProperty.id,
    unitIds: unitIdsOf(this.accountEditProperty),
    label: 'updated account response',
  });
  assert.strictEqual(updated.label, this.accountEditExpected.label, 'updated label must round-trip');
  assert.strictEqual(
    updated.accountNumber,
    this.accountEditExpected.accountNumber,
    'updated account number must round-trip'
  );

  const row = await refreshProperty(this, this.accountEditProperty.id);
  const account = row.accounts.find((candidate) => candidate.id === this.accountEditTarget.id);
  assert.ok(account, 'the updated account must be listed');
  assertPropertyAccountRow(account, {
    propertyId: row.id,
    unitIds: unitIdsOf(row),
    label: 'listed updated account',
  });
  assert.strictEqual(account.label, this.accountEditExpected.label, 'listed label must be updated');
  assert.strictEqual(
    account.accountNumber,
    this.accountEditExpected.accountNumber,
    'listed account number must be updated'
  );
  assert.strictEqual(account.provider, 'Fiber', 'the provider must remain unchanged');
});

When('the landlord deletes the account', async function () {
  if (isUiAccountContext(this)) {
    const page = requirePage(this);
    await propertyDetails.deleteAccount(page, this.surfaceAccount.label);
    return;
  }
  assert.ok(this.accountEditTarget && this.accountEditTarget.id, 'the Given must arrange an account');
  this.accountDeleteResponse = await this.deletePropertyAccountById(this.accountEditTarget.id);
});

Then('the account is gone from the property', async function () {
  const response = this.accountDeleteResponse || this.lastResponse();
  assertEnvelope(response, { status: 200, success: true });
  const row = await refreshProperty(this, this.accountEditProperty.id);
  assert.ok(
    !row.accounts.some((account) => account.id === this.accountEditTarget.id),
    `the deleted account ${this.accountEditTarget.id} must be gone from the property`
  );
  const update = await api.patchPropertyAccount(this.accountEditTarget.id, {
    label: 'Should not exist',
  });
  assertRefusedResponse(update, 404, 'the deleted account update');
});

// ---------------------------------------------------------------------------
// property-accounts: creating/deleting cascades
// ---------------------------------------------------------------------------

Given(
  'a signed-in landlord posts a property with one unit named {string} holding a Water account and a property-level Electricity account',
  async function (unitName) {
    this.initialUnitsAccountsPayload = this.probePayload({
      units: [
        {
          name: unitName,
          accounts: [
            {
              label: 'Water',
              provider: 'Maynilad',
              accountNumber: '68544368',
              meterNumber: 'AJP-15-24-580490',
            },
          ],
        },
      ],
      accounts: [
        {
          label: 'Electricity',
          provider: 'Meralco',
          accountNumber: '1234',
        },
      ],
    });
    await this.postProperty(this.initialUnitsAccountsPayload);
  }
);

Given('a property has a property-level account and two units each with an account', async function () {
  this.unitCascadeProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Unit Cascade',
    units: [
      {
        name: 'Unit 1',
        accounts: [
          {
            label: 'Water',
            provider: 'Maynilad',
            accountNumber: '68544368',
          },
        ],
      },
      {
        name: 'Unit 2',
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
  assert.strictEqual(this.unitCascadeProperty.units.length, 2, 'two units must be arranged');
  this.unitToDelete = this.unitCascadeProperty.units[0];
  this.survivingUnit = this.unitCascadeProperty.units[1];
  this.deletedUnitAccount = this.unitCascadeProperty.accounts.find(
    (account) => account.unitId === this.unitToDelete.id
  );
  this.survivingUnitAccount = this.unitCascadeProperty.accounts.find(
    (account) => account.unitId === this.survivingUnit.id
  );
  this.propertyLevelAccount = this.unitCascadeProperty.accounts.find(
    (account) => account.unitId === null
  );
  assert.ok(this.deletedUnitAccount, 'the unit to delete must carry an account');
  assert.ok(this.survivingUnitAccount, 'the other unit must carry an account');
  assert.ok(this.propertyLevelAccount, 'the property must carry a property-level account');
});

When('the landlord deletes one unit', async function () {
  this.unitDeleteResponse = await this.deletePropertyUnitById(this.unitToDelete.id);
});

Then("that unit's account is gone", async function () {
  assertEnvelope(this.unitDeleteResponse || this.lastResponse(), { status: 200, success: true });
  const row = await refreshProperty(this, this.unitCascadeProperty.id);
  assert.ok(
    !row.units.some((unit) => unit.id === this.unitToDelete.id),
    'the deleted unit must be gone'
  );
  assert.ok(
    !row.accounts.some((account) => account.id === this.deletedUnitAccount.id),
    'the account attached to the deleted unit must be gone'
  );
  const update = await api.patchPropertyAccount(this.deletedUnitAccount.id, {
    label: 'Should not exist',
  });
  assertRefusedResponse(update, 404, 'the account of the deleted unit');
});

Then("the other unit's account and the property-level account remain", async function () {
  const row = await refreshProperty(this, this.unitCascadeProperty.id);
  const survivingUnit = row.units.find((unit) => unit.id === this.survivingUnit.id);
  assert.ok(survivingUnit, 'the other unit must remain');
  const otherAccount = row.accounts.find(
    (account) => account.id === this.survivingUnitAccount.id
  );
  assert.ok(otherAccount, 'the other unit’s account must remain');
  assertPropertyAccountRow(otherAccount, {
    propertyId: row.id,
    unitIds: unitIdsOf(row),
    label: 'surviving other unit account',
  });
  assert.strictEqual(
    otherAccount.unitId,
    this.survivingUnit.id,
    'the other unit’s account must still belong to it'
  );

  const propertyAccount = row.accounts.find(
    (account) => account.id === this.propertyLevelAccount.id
  );
  assert.ok(propertyAccount, 'the property-level account must remain');
  assertPropertyAccountRow(propertyAccount, {
    propertyId: row.id,
    unitIds: unitIdsOf(row),
    label: 'surviving property-level account',
  });
  assert.strictEqual(propertyAccount.unitId, null, 'the property-level account must stay property-level');
  assert.strictEqual(row.accounts.length, 2, 'only the deleted unit’s account may be removed');
});

// ---------------------------------------------------------------------------
// property-accounts: direct Data API refusal
// ---------------------------------------------------------------------------

Then('no rows are returned', async function () {
  const responses = this.directApiResponses;
  assert.ok(
    Array.isArray(responses) && responses.length === 2,
    'the scenario must have probed property_units and property_accounts'
  );
  const row = this.directApiRow;
  assert.ok(
    row && row.units.length > 0 && row.accounts.length > 0,
    'the arrangement must own units and accounts for the refusal to hide'
  );

  for (const { table, response } of responses) {
    assert.ok(!Array.isArray(response.body), `${table}: response must not be an array of rows`);
    assert.ok(
      !(response.body && Array.isArray(response.body.data)),
      `${table}: response must not carry a data row array`
    );
    assert.ok(!response.text.includes(row.id), `${table}: the refusal must not name the property id`);
    for (const unit of row.units) {
      assert.ok(!response.text.includes(unit.id), `${table}: the refusal must not name unit ${unit.id}`);
      assert.ok(!response.text.includes(unit.name), `${table}: the refusal must not name unit "${unit.name}"`);
    }
    for (const account of row.accounts) {
      assert.ok(
        !response.text.includes(account.id),
        `${table}: the refusal must not name account ${account.id}`
      );
      assert.ok(
        !response.text.includes(account.accountNumber),
        `${table}: the refusal must not name account number ${account.accountNumber}`
      );
    }
  }
});

// ---------------------------------------------------------------------------
// property surface: create, edit, delete
// ---------------------------------------------------------------------------

Given('a signed-in landlord opens the property create form', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await addPropertyModal.open(page);
});

When('the landlord fills the property, adds a unit, and enters a Water account with account number and meter number', async function () {
  const page = requirePage(this);
  const payload = this.probePayload({
    address: 'Acceptance Probe Way UI Surface Accounts',
  });
  payload.units = [
    {
      name: 'Unit 1',
      accounts: [
        {
          label: 'Water',
          provider: 'Maynilad',
          accountNumber: '68544368',
          meterNumber: 'AJP-15-24-580490',
        },
      ],
    },
  ];
  this.uiSurfacePayload = payload;
  await addPropertyModal.fill(page, payload);
  await addPropertyModal.submit(page);
  await addPropertyModal.waitForClose(page);
  this.uiSurfaceProperty = await registerUiCreatedProperty(this, payload.name);
});

Then('the property appears in the register', async function () {
  const page = requirePage(this);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.uiSurfaceProperty.name);
  const row = await refreshProperty(this, this.uiSurfaceProperty.id);
  assertCreatedDetails(row, this.uiSurfacePayload, 'UI-created property');
});

Then('opening its details shows the unit and the account details', async function () {
  const page = requirePage(this);
  const panel = await propertyDetails.open(page, this.uiSurfaceProperty.name);
  const unitInput = propertyDetails.unitNameInput(page, 'Unit 1');
  await unitInput.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.strictEqual(await unitInput.inputValue(), 'Unit 1', 'the unit row must show Unit 1');

  const unitGroup = propertyDetails.unitAccounts(page, 'Unit 1');
  await unitGroup.waitFor({ state: 'visible', timeout: WAIT_MS });
  const accountRow = propertyDetails.accountRow(page, unitGroup, 'Water');
  await accountRow.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await accountRow.innerText();
  assert.match(text, /Provider:\s*Maynilad/, 'the provider must show');
  assert.match(text, /Account number:\s*68544368/, 'the account number must show');
  assert.match(text, /Meter number:\s*AJP-15-24-580490/, 'the meter number must show');
  assert.ok(!/null/i.test(text), 'blank optional fields must not render as null text');
  assert.ok(!/Notes:/.test(text), 'omitted notes must not render a label');
  assert.ok(panel, 'the details dialog must remain open');
});

Given('a property has an Electricity account', async function () {
  this.surfaceProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Surface Account Edit',
    accounts: [
      {
        label: 'Electricity',
        provider: 'Meralco',
        accountNumber: '1234',
      },
    ],
  });
  this.surfaceAccount = this.surfaceProperty.accounts.find(
    (account) => account.label === 'Electricity'
  );
  assert.ok(this.surfaceAccount, 'the arrangement must create the Electricity account');
  this.uiAccountContext = true;

  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.surfaceProperty.name);
  await propertyDetails.open(page, this.surfaceProperty.name);
});

When('the landlord edits its provider and account number and saves', async function () {
  const page = requirePage(this);
  this.surfaceExpectedProvider = 'Meralco Commercial';
  this.surfaceExpectedAccountNumber = '5678';
  await propertyDetails.editAccount(page, this.surfaceAccount.label, {
    provider: this.surfaceExpectedProvider,
    accountNumber: this.surfaceExpectedAccountNumber,
  });
});

Then('the property surface shows the updated details', async function () {
  const page = requirePage(this);
  const group = propertyDetails.propertyLevelAccounts(page);
  const row = propertyDetails.accountRow(page, group, this.surfaceAccount.label);
  await waitFor(
    async () => {
      const text = await row.innerText();
      return (
        text.includes(this.surfaceExpectedProvider) &&
        text.includes(this.surfaceExpectedAccountNumber)
      );
    },
    {
      timeoutMs: WAIT_MS,
      intervalMs: 100,
      label: 'the updated account details on the property surface',
    }
  );
  const text = await row.innerText();
  assert.match(text, /Provider:\s*Meralco Commercial/, 'the updated provider must show');
  assert.match(text, /Account number:\s*5678/, 'the updated account number must show');

  const apiRow = await refreshProperty(this, this.surfaceProperty.id);
  const account = apiRow.accounts.find((candidate) => candidate.id === this.surfaceAccount.id);
  assert.ok(account, 'the updated account must remain in the API');
  assert.strictEqual(account.provider, this.surfaceExpectedProvider, 'the API provider must update');
  assert.strictEqual(
    account.accountNumber,
    this.surfaceExpectedAccountNumber,
    'the API account number must update'
  );
});

Then('the account no longer appears', async function () {
  const page = requirePage(this);
  const group = propertyDetails.propertyLevelAccounts(page);
  const row = propertyDetails.accountRow(page, group, this.surfaceAccount.label);
  await row.waitFor({ state: 'detached', timeout: WAIT_MS });
  const sectionText = await propertyDetails.accountsSection(page).innerText();
  assert.ok(
    !sectionText.includes(this.surfaceAccount.label),
    'the deleted account label must no longer appear on the surface'
  );

  const apiRow = await refreshProperty(this, this.surfaceProperty.id);
  assert.ok(
    !apiRow.accounts.some((account) => account.id === this.surfaceAccount.id),
    'the deleted account must be gone from the API property'
  );
});

// ---------------------------------------------------------------------------
// web-app delta: unit/account create, edit, details distinction
// ---------------------------------------------------------------------------

Then('a property with units and accounts shows them in its details', async function () {
  const page = requirePage(this);
  const property = this.arrangedPropertyWithDetails;
  assert.ok(
    property && property.units.length > 0 && property.accounts.length > 0,
    'the Given must arrange a property with units and accounts'
  );
  await propertiesView.open(page);
  await propertyDetails.open(page, property.name);

  const unitInput = propertyDetails.unitNameInput(page, 'Unit 1');
  await unitInput.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.strictEqual(await unitInput.inputValue(), 'Unit 1', 'the unit must show in the details');

  const unitGroup = propertyDetails.unitAccounts(page, 'Unit 1');
  const unitAccount = propertyDetails.accountRow(page, unitGroup, 'Electricity');
  await unitAccount.waitFor({ state: 'visible', timeout: WAIT_MS });
  const unitText = await unitAccount.innerText();
  assert.match(unitText, /Provider:\s*Meralco/, 'the unit account provider must show');
  assert.match(unitText, /Account number:\s*1234/, 'the unit account number must show');

  const propertyGroup = propertyDetails.propertyLevelAccounts(page);
  const propertyAccount = propertyDetails.accountRow(page, propertyGroup, 'Property Tax');
  await propertyAccount.waitFor({ state: 'visible', timeout: WAIT_MS });
  const propertyText = await propertyAccount.innerText();
  assert.match(propertyText, /Provider:\s*BIR/, 'the property-level provider must show');
  assert.match(propertyText, /Account number:\s*TDN-1/, 'the property-level account number must show');
});

Given('the user opens the property create form', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await addPropertyModal.open(page);
});

When('the user adds a unit and an account with a label and optional details and submits', async function () {
  const page = requirePage(this);
  const payload = this.probePayload({
    address: 'Acceptance Probe Way UI Unit Account',
  });
  payload.units = [{ name: 'Unit 1' }];
  payload.accounts = [
    {
      label: 'Electricity',
      provider: 'Meralco',
      accountNumber: '1234',
      notes: 'Main meter',
    },
  ];
  this.uiUnitAccountPayload = payload;
  await addPropertyModal.fill(page, payload);
  await addPropertyModal.submit(page);
  await addPropertyModal.waitForClose(page);
  this.uiUnitAccountProperty = await registerUiCreatedProperty(this, payload.name);
});

Then('the application creates the property with that unit and account through the API', async function () {
  const row = await refreshProperty(this, this.uiUnitAccountProperty.id);
  assertCreatedDetails(row, this.uiUnitAccountPayload, 'UI-created property with unit and account');
  const account = row.accounts.find((candidate) => candidate.label === 'Electricity');
  assert.ok(account, 'the UI-created Electricity account must exist through the API');
  assert.strictEqual(account.notes, 'Main meter', 'the optional notes must round-trip');
  assert.strictEqual(account.meterNumber, null, 'an omitted meter number must be null');
});

Then('the property details show the unit and account', async function () {
  const page = requirePage(this);
  await propertiesView.open(page);
  await propertyDetails.open(page, this.uiUnitAccountProperty.name);
  const unitInput = propertyDetails.unitNameInput(page, 'Unit 1');
  await unitInput.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.strictEqual(await unitInput.inputValue(), 'Unit 1', 'the unit must show in the details');

  const group = propertyDetails.propertyLevelAccounts(page);
  const row = propertyDetails.accountRow(page, group, 'Electricity');
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await row.innerText();
  assert.match(text, /Provider:\s*Meralco/, 'the provider must show');
  assert.match(text, /Account number:\s*1234/, 'the account number must show');
  assert.match(text, /Notes:\s*Main meter/, 'the notes must show');
  assert.ok(!/Meter number:/.test(text), 'blank optional fields must be omitted');
  assert.ok(!/null/i.test(text), 'blank optional fields must not render null text');
});

Given('an existing property has an account', async function () {
  this.editUiProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way UI Edit Property Account',
    units: [{ name: 'Unit 1' }],
    accounts: [
      {
        label: 'Electricity',
        provider: 'Meralco',
        accountNumber: '1234',
      },
    ],
  });
  this.editUiAccount = this.editUiProperty.accounts.find(
    (account) => account.label === 'Electricity'
  );
  assert.ok(this.editUiAccount, 'the arrangement must create the account');
});

When('the user edits the property details or the account and saves', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.editUiProperty.name);
  const panel = await propertyDetails.open(page, this.editUiProperty.name);

  this.editUiNewName = `${this.editUiProperty.name} Updated`;
  this.editUiNewProvider = 'Meralco Commercial';
  this.editUiNewAccountNumber = '998877';
  await propertyDetails.savePropertyDetails(page, { name: this.editUiNewName });
  await waitFor(
    async () => (await panel.innerText()).includes(this.editUiNewName),
    {
      timeoutMs: WAIT_MS,
      intervalMs: 100,
      label: 'the property details to show the updated name',
    }
  );
  await propertyDetails.editAccount(page, 'Electricity', {
    provider: this.editUiNewProvider,
    accountNumber: this.editUiNewAccountNumber,
  });
});

Then('the application updates the property and account through the API', async function () {
  const row = await refreshProperty(this, this.editUiProperty.id);
  assert.strictEqual(row.name, this.editUiNewName, 'the property name must update through the API');
  const account = row.accounts.find((candidate) => candidate.id === this.editUiAccount.id);
  assert.ok(account, 'the edited account must remain on the property');
  assert.strictEqual(account.provider, this.editUiNewProvider, 'the provider must update through the API');
  assert.strictEqual(
    account.accountNumber,
    this.editUiNewAccountNumber,
    'the account number must update through the API'
  );
});

Then('the updated details appear on the property surface', async function () {
  const page = requirePage(this);
  const panel = propertyDetails.dialog(page);
  assert.strictEqual(
    await panel.locator('#property-name').inputValue(),
    this.editUiNewName,
    'the property name field must show the updated name'
  );
  const group = propertyDetails.propertyLevelAccounts(page);
  const row = propertyDetails.accountRow(page, group, 'Electricity');
  await waitFor(
    async () => {
      const text = await row.innerText();
      return (
        text.includes(this.editUiNewProvider) &&
        text.includes(this.editUiNewAccountNumber)
      );
    },
    {
      timeoutMs: WAIT_MS,
      intervalMs: 100,
      label: 'the updated property and account details on the surface',
    }
  );
  const text = await row.innerText();
  assert.match(text, /Provider:\s*Meralco Commercial/, 'the updated provider must show');
  assert.match(text, /Account number:\s*998877/, 'the updated account number must show');
});

// --- a unit is added and removed from the property surface ---

Given('a property is open on the properties surface', async function () {
  this.surfaceUnitProperty = await arrangeProbeProperty(this, {
    address: 'Acceptance Probe Way Surface Unit Add',
  });
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, this.surfaceUnitProperty.name);
  await propertyDetails.open(page, this.surfaceUnitProperty.name);
});

When('the landlord adds a unit named {string}', async function (unitName) {
  const page = requirePage(this);
  this.surfaceAddedUnitName = unitName;
  this.surfaceAddUnitResponse = await propertyDetails.addUnit(page, unitName);
});

Then('the property shows {string}', async function (unitName) {
  const page = requirePage(this);
  if (this.surfaceAddUnitResponse) {
    assert.strictEqual(
      this.surfaceAddUnitResponse.status(),
      201,
      'the Add Unit control must POST a unit successfully'
    );
  }
  const input = propertyDetails.unitNameInput(page, unitName);
  await input.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.strictEqual(await input.inputValue(), unitName, `the details dialog must show "${unitName}"`);
  const row = await refreshProperty(this, this.surfaceUnitProperty.id);
  assert.ok(
    row.units.some((unit) => unit.name === unitName),
    `the API property must carry the added unit "${unitName}"`
  );
});

When('the landlord deletes {string}', async function (unitName) {
  const page = requirePage(this);
  this.surfaceDeletedUnitName = unitName;
  this.surfaceUnitConfirm = await propertyDetails.askDeleteUnit(page, unitName);
});

Then('the confirmation names any accounts attached to it', async function () {
  const confirm = this.surfaceUnitConfirm;
  assert.ok(confirm, 'the unit delete confirmation must be open');
  const text = await confirm.innerText();
  assert.ok(
    text.includes(`"${this.surfaceDeletedUnitName}"`),
    `the confirmation must name the unit being deleted, got: ${text}`
  );
  const row = await refreshProperty(this, this.surfaceUnitProperty.id);
  const unit = row.units.find((candidate) => candidate.name === this.surfaceDeletedUnitName);
  const attached = unit
    ? row.accounts.filter((account) => account.unitId === unit.id)
    : [];
  if (attached.length === 0) {
    assert.match(
      text,
      /has no accounts attached/i,
      `a unit with no accounts must say so, got: ${text}`
    );
  } else {
    for (const account of attached) {
      assert.ok(
        text.includes(account.label),
        `the confirmation must name the attached account "${account.label}", got: ${text}`
      );
    }
  }
});

Then('after confirming the unit no longer appears', async function () {
  const page = requirePage(this);
  const response = await propertyDetails.confirmDeleteUnit(
    page,
    this.surfaceDeletedUnitName
  );
  assert.strictEqual(response.status(), 200, 'confirming Delete must delete the unit');
  await propertyDetails
    .unitNameInput(page, this.surfaceDeletedUnitName)
    .waitFor({ state: 'detached', timeout: WAIT_MS });
  const sectionText = await propertyDetails
    .dialog(page)
    .locator('section[aria-label="Units"]')
    .innerText();
  assert.ok(
    !sectionText.includes(this.surfaceDeletedUnitName),
    'the deleted unit must no longer appear on the property surface'
  );
  const row = await refreshProperty(this, this.surfaceUnitProperty.id);
  assert.ok(
    !row.units.some((unit) => unit.name === this.surfaceDeletedUnitName),
    'the deleted unit must be gone from the API property'
  );
});

// --- property-level and unit-level accounts are distinguished ---

Given(
  'a property has one unit and two accounts, one property-level and one unit-level',
  async function () {
    this.distinguishProperty = await arrangeProbeProperty(this, {
      address: 'Acceptance Probe Way Distinguish Accounts',
      units: [
        {
          name: 'Unit 1',
          accounts: [
            {
              label: 'Water',
              provider: 'Maynilad',
              accountNumber: '68544368',
              meterNumber: 'AJP-15-24-580490',
            },
          ],
        },
      ],
      accounts: [
        {
          label: 'Electricity',
          provider: 'Meralco',
          accountNumber: '1234',
        },
      ],
    });
  }
);

When('the landlord opens the property details', async function () {
  const page = requirePage(this);
  const property = this.propertyDetailsSubject || this.distinguishProperty;
  assert.ok(property && property.name, 'the Given must arrange the property to open');
  await shell.open(page);
  await propertiesView.open(page);
  await propertiesView.expectProperty(page, property.name);
  await propertyDetails.open(page, property.name);
});

Then('the property-level account is shown for the property', async function () {
  const page = requirePage(this);
  const group = propertyDetails.propertyLevelAccounts(page);
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  const row = propertyDetails.accountRow(page, group, 'Electricity');
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await row.innerText();
  assert.match(text, /Electricity/, 'the property-level account label must show');
  assert.match(text, /Provider:\s*Meralco/, 'the property-level provider must show');
  assert.match(text, /Account number:\s*1234/, 'the property-level account number must show');
  const groupText = await group.innerText();
  assert.ok(!groupText.includes('Water'), 'the unit-level account must not appear at property level');
});

Then('the unit-level account is shown against that unit', async function () {
  const page = requirePage(this);
  const group = propertyDetails.unitAccounts(page, 'Unit 1');
  await group.waitFor({ state: 'visible', timeout: WAIT_MS });
  const row = propertyDetails.accountRow(page, group, 'Water');
  await row.waitFor({ state: 'visible', timeout: WAIT_MS });
  const text = await row.innerText();
  assert.match(text, /Water/, 'the unit-level account label must show');
  assert.match(text, /Provider:\s*Maynilad/, 'the unit-level provider must show');
  assert.match(text, /Account number:\s*68544368/, 'the unit-level account number must show');
  const groupText = await group.innerText();
  assert.ok(!groupText.includes('Electricity'), 'the property-level account must not appear under the unit');
});
