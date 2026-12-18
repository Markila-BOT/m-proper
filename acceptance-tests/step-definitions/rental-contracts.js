'use strict';

// Step definitions for the rental-contract-generation change: the Contracts
// surface and Rental contract form in the signed-in shell, the target and
// dynamic-field rules, template substitution checks, and the download /
// no-storage / no-network-privacy behavior.
//
// Every arrangement is a real API write on a run-stamped probe property and is
// removed by the After hook (property deletion cascades units away). The form
// lives entirely in component state; the downloaded PDF is captured through
// Playwright's download event and checked for its `.pdf` name and `%PDF-`
// header. Browser requests, console messages, dialogs, and downloads are
// watched so the privacy scenarios observe what really happened on the page.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const {
  assertEnvelope,
  assertPropertyRow,
  assertPropertyLesseeRow,
} = require('../support/api-shapes');
const { delay, state, waitFor } = require('../support/harness');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const contractsPage = require('../pages/contracts');
const signInPage = require('../pages/sign-in');
const authState = require('../support/auth-state');
const contractModel = require('../support/rental-contract-model');

const WAIT_MS = 20_000;

// Distinctive party details: safe to scan for in filenames, request URLs and
// bodies, console output, and browser storage without colliding with the
// run-stamped probe property name or the app's own strings.
const DEFAULT_LESSOR = {
  name: 'Zora Quillfeather',
  idType: 'Vellum Passport',
  idNumber: 'PZQ-8842001',
};
const DEFAULT_LESSEES = [
  {
    name: 'Tobias Vellichor',
    idType: 'PhilHealth Plus',
    idNumber: 'PH-TV-7741001',
  },
  {
    name: 'Linnea Marchetti',
    idType: 'Driver Permit',
    idNumber: 'DL-LM-7741002',
  },
];

function defaultDetails({ lessor = DEFAULT_LESSOR, lessees = [DEFAULT_LESSEES[0]] } = {}) {
  return {
    contractAddress: '',
    lessor: { ...lessor },
    lessees: lessees.map((lessee) => ({ ...lessee })),
    yearFrom: '2026',
    yearTo: '2027',
    startMonth: '6',
    endMonth: '12',
    monthlyRentalAmount: '15000',
    arrearsInterestPercent: '3',
    escalationPercent: '6',
    attorneyFeePercent: '25',
  };
}

function detailsFromForm(details, values) {
  return {
    ...details,
    contractAddress: values.contractAddress,
    yearFrom: values.yearFrom,
    yearTo: values.yearTo,
    startMonth: values.startMonth,
    endMonth: values.endMonth,
    monthlyRentalAmount: values.monthlyRentalAmount,
    arrearsInterestPercent: values.arrearsInterestPercent,
    escalationPercent: values.escalationPercent,
    attorneyFeePercent: values.attorneyFeePercent,
  };
}

function sensitiveValues(details) {
  const values = [];
  for (const party of [details.lessor, ...details.lessees]) {
    for (const value of [party.name, party.idType, party.idNumber]) {
      if (typeof value === 'string' && value.trim() !== '' && !values.includes(value)) {
        values.push(value);
      }
    }
  }
  return values;
}

function partyTokens(party) {
  return [party.name, party.idType, party.idNumber]
    .flatMap((value) => String(value).split(/[^A-Za-z0-9]+/))
    .map((token) => token.toLowerCase())
    .filter((token) => token.length >= 3);
}

function slug(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function expectedContractFilename(details, property, unit = null) {
  const propertySlug = slug(property.name) || 'property';
  const unitSlug = unit === null ? null : slug(unit.name) || 'unit';
  const parts = [
    'rental-contract',
    propertySlug,
    ...(unitSlug === null ? [] : [unitSlug]),
    String(details.yearFrom),
    String(details.yearTo),
  ];
  return `${parts.join('-')}.pdf`;
}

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

async function arrangeContractProperty(world, overrides = {}, identity = null) {
  const response = identity
    ? await world.postProbePropertyAs(identity, overrides)
    : await world.postProbeProperty(overrides);
  const body = assertEnvelope(response, { status: 201, success: true });
  return assertPropertyRow(body.data, { label: 'arranged contract property' });
}

async function arrangeContractLessee(world, payload) {
  const response = await world.postProbePropertyLessee(payload);
  const body = assertEnvelope(response, { status: 201, success: true });
  return assertPropertyLesseeRow(body.data, {
    label: 'arranged contract lessee',
    propertyId: payload.propertyId,
  });
}

function contractLesseeRow({ fullName, idType, idNumber }) {
  return { name: fullName, idType, idNumber };
}

function savedLesseeDetails(lessee) {
  return [
    lessee.fullName,
    lessee.idType,
    lessee.idNumber,
    lessee.contactNumber,
    lessee.previousAddress,
  ].filter((value) => typeof value === 'string' && value.trim() !== '');
}

async function waitForLesseeRows(page, expectedRows) {
  await waitFor(
    async () => {
      const values = await contractsPage.formValues(page);
      return JSON.stringify(values.lessees) === JSON.stringify(expectedRows);
    },
    {
      timeoutMs: WAIT_MS,
      intervalMs: 50,
      label: `the contract Lessee rows to read ${JSON.stringify(expectedRows)}`,
    }
  );
  const values = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    values.lessees,
    expectedRows,
    'the contract form Lessee rows must match the selected target’s current lessees'
  );
  return values;
}

function privateLesseeDetails(lessees) {
  return lessees
    .flatMap((lessee) => [lessee.contactNumber, lessee.previousAddress])
    .filter((value) => typeof value === 'string' && value.trim() !== '');
}

function assertValuesAbsentFromForm(inputValues, details, label) {
  const serialized = JSON.stringify(inputValues);
  for (const detail of details) {
    assert.ok(
      !serialized.includes(detail),
      `${label}: lessee detail "${detail}" must not be prefilled or rendered in the contract form`
    );
  }
}

async function assertLesseeRowHasIdentityFieldsOnly(page, index) {
  // Each lessee row holds identity fields only: full name, ID type, ID number.
  const expectedIds = [
    `contract-lessee-${index}-name`,
    `contract-lessee-${index}-id-type`,
    `contract-lessee-${index}-id-number`,
  ];
  const ids = await contractsPage.lesseeFieldIds(page, index);
  assert.deepStrictEqual(
    ids,
    expectedIds,
    `Lessee ${index + 1} must carry only full name, ID type, and ID number fields (saw ${JSON.stringify(ids)})`
  );
}

async function assertLesseesSectionHasNoExtraFields(page, lesseeCount) {
  for (let index = 0; index < lesseeCount; index += 1) {
    await assertLesseeRowHasIdentityFieldsOnly(page, index);
  }
  const text = await contractsPage.lesseesSection(page).innerText();
  assert.ok(
    !/contact number/i.test(text),
    `the contract Lessees section must not render a contact number field (saw "${text.trim()}")`
  );
  assert.ok(
    !/previous address/i.test(text),
    `the contract Lessees section must not render a previous address field (saw "${text.trim()}")`
  );
  assert.ok(
    !/lease (start|end|period)/i.test(text),
    `the contract Lessees section must not render lease-period fields (saw "${text.trim()}")`
  );
}

function assertPrefillRequestsClean(world, forbiddenDetails = []) {
  const activity = world.contractActivity;
  assert.ok(activity, 'the scenario must have watched the Contracts page');
  let sawLesseesGet = false;
  for (const request of activity.requests) {
    let pathname = '';
    try {
      pathname = new URL(request.url).pathname;
    } catch {
      pathname = request.url;
    }
    for (const detail of forbiddenDetails) {
      assert.ok(
        !request.url.includes(detail),
        `no request URL may carry lessee detail "${detail}" (${request.method} ${request.url})`
      );
      assert.ok(
        !(request.postData || '').includes(detail),
        `no request body may carry lessee detail "${detail}" (${request.method} ${request.url})`
      );
    }
    if (pathname.startsWith('/api/')) {
      assert.strictEqual(
        request.method,
        'GET',
        `contract prefill and generation must not write to the API, saw ${request.method} ${pathname}`
      );
      assert.ok(
        !/contract/i.test(pathname),
        `no contract API route may be called, saw ${pathname}`
      );
      if (pathname === '/api/property-lessees') {
        sawLesseesGet = true;
        assert.strictEqual(
          request.postData || '',
          '',
          'the saved-lessees read must be a normal authenticated GET with no body'
        );
      }
    }
  }
  assert.ok(
    sawLesseesGet,
    'the form must read the saved lessees through the authenticated property-lessees GET'
  );
}

function assertNoContractPersistenceInBrowser(storage, forbiddenDetails) {
  for (const scope of ['local', 'session']) {
    for (const entry of storage[scope]) {
      assert.ok(
        !/contract|rental|lessor|lessee/i.test(entry.key),
        `no ${scope} storage key may hold a contract record (found "${entry.key}")`
      );
      for (const detail of forbiddenDetails) {
        assert.ok(
          !entry.value.includes(detail),
          `no ${scope} storage value may carry contract detail "${detail}" (key "${entry.key}")`
        );
      }
    }
  }
}

function assertNoConsoleLesseeDetails(world, forbiddenDetails) {
  const activity = world.contractActivity;
  assert.ok(activity, 'the scenario must have watched the Contracts page');
  for (const message of activity.consoleMessages) {
    for (const detail of forbiddenDetails) {
      assert.ok(
        !message.text.includes(detail),
        `console.${message.type} must not contain lessee detail "${detail}" (saw "${message.text}")`
      );
    }
  }
  for (const error of activity.pageErrors) {
    for (const detail of forbiddenDetails) {
      assert.ok(
        !error.includes(detail),
        `a page error must not contain lessee detail "${detail}" (saw "${error}")`
      );
    }
  }
}

function watchActivity(world, page) {
  if (!world.contractActivity) {
    world.contractActivity = contractsPage.watchActivity(page);
  }
  return world.contractActivity;
}

async function openContractForm(world) {
  const page = requirePage(world);
  watchActivity(world, page);
  await contractsPage.open(page);
  await contractsPage.expectFormVisible(page);
  return page;
}

async function fillContractForm(page, { property, unit = null, details }) {
  const targetLabel = contractsPage.targetOptionLabel(property.name, unit ? unit.name : null);
  await contractsPage.selectTarget(page, targetLabel);
  const prefilled = await contractsPage.formValues(page);
  assert.strictEqual(
    prefilled.contractAddress,
    property.address.trim(),
    'selecting a target must prefill the contract address from the property address'
  );
  details.contractAddress = prefilled.contractAddress;
  await contractsPage.fillLessor(page, details.lessor);
  await contractsPage.fillLessee(page, 0, details.lessees[0]);
  for (let index = 1; index < details.lessees.length; index += 1) {
    await contractsPage.addLessee(page);
    await contractsPage.fillLessee(page, index, details.lessees[index]);
  }
  await contractsPage.fillTerm(page, {
    yearFrom: details.yearFrom,
    yearTo: details.yearTo,
    startMonth: details.startMonth,
    endMonth: details.endMonth,
    monthlyRentalAmount: details.monthlyRentalAmount,
  });
  await contractsPage.fillPercentages(page, {
    arrearsInterestPercent: details.arrearsInterestPercent,
    escalationPercent: details.escalationPercent,
    attorneyFeePercent: details.attorneyFeePercent,
  });
  return targetLabel;
}

function modelInputFor(property, unit, details) {
  return {
    propertyId: property.id,
    unitId: unit ? unit.id : null,
    contractAddress: details.contractAddress,
    lessor: { ...details.lessor },
    lessees: details.lessees.map((lessee) => ({ ...lessee })),
    yearFrom: Number(details.yearFrom),
    yearTo: Number(details.yearTo),
    startMonth: Number(details.startMonth),
    endMonth: Number(details.endMonth),
    monthlyRentalAmount: Number(details.monthlyRentalAmount),
    arrearsInterestPercent: Number(details.arrearsInterestPercent),
    escalationPercent: Number(details.escalationPercent),
    attorneyFeePercent: Number(details.attorneyFeePercent),
  };
}

async function resolvedSourceFor(property, unit, details) {
  const result = await contractModel.resolveTemplateForTarget({
    property,
    unitId: unit ? unit.id : null,
    input: modelInputFor(property, unit, details),
  });
  return result;
}

async function ensureContractAcceptedDownload(world) {
  if (!world.contractDownload) {
    const page = requirePage(world);
    await contractsPage.waitForNoFieldErrors(page);
    world.contractDownload = await contractsPage.clickDownloadAndCapture(page);
    assertPdfDownload(world.contractDownload, {
      expectedFilename: expectedContractFilename(
        world.contractDetails,
        world.contractProperty,
        world.contractUnit || null
      ),
    });
  }
  return world.contractDownload;
}

function assertPdfDownload(download, { expectedFilename = null } = {}) {
  assert.ok(download, 'a PDF download must have been captured');
  assert.ok(
    typeof download.filename === 'string' && download.filename.endsWith('.pdf'),
    `the downloaded file must be a .pdf, got "${download.filename}"`
  );
  if (expectedFilename !== null) {
    assert.strictEqual(
      download.filename,
      expectedFilename,
      `the contract filename must be descriptive of the property/unit and years`
    );
  }
  assert.match(
    download.filename,
    /^rental-contract-[a-z0-9-]+-\d{4}-\d{4}\.pdf$/,
    `the filename must follow the descriptive rental-contract pattern, got "${download.filename}"`
  );
  assert.ok(
    download.bytes && download.bytes.length > 0,
    'the downloaded PDF must be non-empty'
  );
  assert.strictEqual(
    download.bytes.subarray(0, 5).toString('latin1'),
    '%PDF-',
    'the downloaded file must start with the PDF magic header'
  );
  for (const party of [DEFAULT_LESSOR, ...DEFAULT_LESSEES]) {
    for (const token of partyTokens(party)) {
      assert.ok(
        !download.filename.toLowerCase().includes(token),
        `party detail "${token}" must not appear in the filename "${download.filename}"`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Rule: A rental contract targets exactly one owned property or unit
// ---------------------------------------------------------------------------

Given('a signed-in landlord owns a property with no units', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract No Units',
  });
  assert.deepStrictEqual(
    this.contractProperty.units,
    [],
    'the arranged property must have no units'
  );
  // A second owned property with a different address, so the scenario can
  // observe the contract address following a target switch.
  this.secondContractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Second Address',
  });
  assert.deepStrictEqual(
    this.secondContractProperty.units,
    [],
    'the second arranged property must have no units'
  );
  // A real other owner's property, so the form's option list has a foreign row
  // it must not offer.
  this.foreignContractProperty = await arrangeContractProperty(
    this,
    {
      address: 'Acceptance Probe Way Contract Foreign Owner',
      units: [{ name: 'Foreign Unit' }],
    },
    'second'
  );
});

When('the landlord selects that property in the rental contract form', async function () {
  assert.ok(
    this.contractProperty && this.contractProperty.id,
    'the Given must arrange an owned property'
  );
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    null
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
  const values = await contractsPage.formValues(page);
  this.contractDetails.contractAddress = values.contractAddress;
});

Then("the form uses that property's name and address for the contract", async function () {
  const page = requirePage(this);
  assert.strictEqual(
    (await contractsPage.selectedTargetText(page)).trim(),
    this.selectedContractTargetLabel,
    'the selected target must name the property as the whole-property target'
  );
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    source.includes(this.contractProperty.name.trim()),
    'the contract must use the selected property name'
  );
  assert.ok(
    source.includes(this.contractProperty.address.trim()),
    'the contract must use the selected property address'
  );
  assert.ok(
    !source.includes('{{'),
    'the resolved contract must carry no unresolved placeholder'
  );
});

Then('the contract address field is prefilled from the property address', async function () {
  const page = requirePage(this);
  const propertyAddress = this.contractProperty.address.trim();
  let values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.contractAddress,
    propertyAddress,
    `the contract address must be prefilled from the selected property address (saw "${values.contractAddress}")`
  );

  // A manual edit does not survive a target switch: the new target's property
  // address replaces it, and switching back prefills the original address.
  await contractsPage.fillContractAddress(page, 'Temporary Override Address 9');
  values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.contractAddress,
    'Temporary Override Address 9',
    'the contract address field must be editable'
  );
  const secondLabel = contractsPage.targetOptionLabel(
    this.secondContractProperty.name,
    null
  );
  await contractsPage.selectTarget(page, secondLabel);
  const secondAddress = this.secondContractProperty.address.trim();
  await waitFor(
    async () =>
      (await contractsPage.formValues(page)).contractAddress === secondAddress,
    {
      timeoutMs: WAIT_MS,
      intervalMs: 50,
      label: `the contract address to follow the second property address "${secondAddress}"`,
    }
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
  await waitFor(
    async () =>
      (await contractsPage.formValues(page)).contractAddress === propertyAddress,
    {
      timeoutMs: WAIT_MS,
      intervalMs: 50,
      label: `the contract address to return to the original property address "${propertyAddress}"`,
    }
  );
});

Then("no other landlord's property is offered", async function () {
  const page = requirePage(this);
  const foreign = this.foreignContractProperty;
  assert.ok(foreign && foreign.id, 'the Given must arrange a second owner’s property');
  const options = await contractsPage.targetOptions(page);
  assert.ok(
    options.includes(this.selectedContractTargetLabel),
    `the landlord's own property must be offered; saw: ${options.join(' | ')}`
  );
  for (const option of options) {
    assert.ok(
      !option.includes(foreign.name),
      `another owner's property "${foreign.name}" must not be offered (saw "${option}")`
    );
    assert.ok(
      !option.includes(foreign.id),
      'another owner’s property id must not be offered'
    );
    for (const unit of foreign.units) {
      assert.ok(
        !option.includes(unit.name),
        `another owner's unit "${unit.name}" must not be offered (saw "${option}")`
      );
    }
  }
});

Given('a signed-in landlord owns a property with units', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Units',
    units: [{ name: 'Unit A' }, { name: 'Unit B' }],
  });
  assert.strictEqual(
    this.contractProperty.units.length,
    2,
    'the arrangement must create two units'
  );
  this.contractUnit = this.contractProperty.units[0];
});

When('the landlord selects one unit as the contract target', async function () {
  assert.ok(
    this.contractProperty && this.contractUnit,
    'the Given must arrange a property with units'
  );
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    this.contractUnit.name
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
  const values = await contractsPage.formValues(page);
  this.contractDetails.contractAddress = values.contractAddress;
});

Given('a signed-in landlord selected a contract target', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Override',
    units: [{ name: 'Unit Override' }],
  });
  this.contractUnit = this.contractProperty.units[0];
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = await fillContractForm(page, {
    property: this.contractProperty,
    unit: this.contractUnit,
    details: this.contractDetails,
  });
  await contractsPage.waitForNoFieldErrors(page);
});

When('the landlord edits the contract address field', async function () {
  const page = requirePage(this);
  this.editedContractAddress = 'Edited Contract Address 88, Quezon City';
  await contractsPage.fillContractAddress(page, this.editedContractAddress);
  this.contractDetails.contractAddress = this.editedContractAddress;
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.contractAddress,
    this.editedContractAddress,
    'the contract address field must accept a manual override'
  );
});

Then('the generated contract uses the edited address', async function () {
  const page = requirePage(this);
  assert.ok(
    this.editedContractAddress &&
      this.editedContractAddress !== this.contractProperty.address.trim(),
    'the edited address must differ from the arranged property address'
  );
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
  assertPdfDownload(this.contractDownload, {
    expectedFilename: expectedContractFilename(
      this.contractDetails,
      this.contractProperty,
      this.contractUnit
    ),
  });
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  assert.ok(
    source.includes(this.editedContractAddress),
    'the generated contract must use the edited contract address'
  );
  assert.ok(
    !source.includes(this.contractProperty.address.trim()),
    'the original property address must not appear in place of the edited contract address'
  );
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.contractAddress,
    this.editedContractAddress,
    'the form must keep the edited address used for the contract'
  );
});

Then('the selected property and unit remain the target', async function () {
  const page = requirePage(this);
  assert.strictEqual(
    (await contractsPage.selectedTargetText(page)).trim(),
    this.selectedContractTargetLabel,
    'editing the contract address must not change the selected target'
  );
  const { target, source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  assert.strictEqual(
    target.property.id,
    this.contractProperty.id,
    'the original property must remain the target'
  );
  assert.ok(
    target.unit && target.unit.id === this.contractUnit.id,
    'the original unit must remain the target'
  );
  assert.ok(source.includes(this.contractProperty.name.trim()), 'the property name remains in the contract');
  assert.ok(source.includes(this.contractUnit.name.trim()), 'the unit name remains in the contract');
});

Then(
  "the form uses that property's name and address plus that unit's name for the contract",
  async function () {
    const page = requirePage(this);
    assert.strictEqual(
      (await contractsPage.selectedTargetText(page)).trim(),
      this.selectedContractTargetLabel,
      'the selected target must name the property and the chosen unit'
    );
    const { source } = await resolvedSourceFor(
      this.contractProperty,
      this.contractUnit,
      this.contractDetails
    );
    assert.ok(
      source.includes(this.contractProperty.name.trim()),
      'the contract must use the selected property name'
    );
    assert.ok(
      source.includes(this.contractProperty.address.trim()),
      'the contract must use the selected property address'
    );
    assert.ok(
      source.includes(this.contractUnit.name.trim()),
      'the contract must use the selected unit name'
    );
  }
);

Then('only one property or unit is targeted', async function () {
  const page = requirePage(this);
  const options = await contractsPage.targetOptions(page);
  const matching = options.filter(
    (option) => option === this.selectedContractTargetLabel
  );
  assert.strictEqual(
    matching.length,
    1,
    `the selected target must be exactly one option (saw ${matching.length} matching "${this.selectedContractTargetLabel}")`
  );
  assert.strictEqual(
    (await contractsPage.selectedTargetText(page)).trim(),
    this.selectedContractTargetLabel,
    'the selector must hold exactly the one chosen unit target'
  );
  const { target } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  assert.strictEqual(target.property.id, this.contractProperty.id, 'one property is targeted');
  assert.ok(target.unit && target.unit.id === this.contractUnit.id, 'one unit is targeted');
});

Given('the rental contract form has no target selected', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract No Target',
  });
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.contractDetails.contractAddress = this.contractProperty.address.trim();
  await contractsPage.fillContractAddress(page, this.contractDetails.contractAddress);
  await contractsPage.fillLessor(page, this.contractDetails.lessor);
  await contractsPage.fillLessee(page, 0, this.contractDetails.lessees[0]);
  await contractsPage.fillTerm(page, {
    yearFrom: this.contractDetails.yearFrom,
    yearTo: this.contractDetails.yearTo,
    startMonth: this.contractDetails.startMonth,
    endMonth: this.contractDetails.endMonth,
    monthlyRentalAmount: this.contractDetails.monthlyRentalAmount,
  });
  await contractsPage.fillPercentages(page, {
    arrearsInterestPercent: this.contractDetails.arrearsInterestPercent,
    escalationPercent: this.contractDetails.escalationPercent,
    attorneyFeePercent: this.contractDetails.attorneyFeePercent,
  });
  assert.strictEqual(
    await contractsPage.selectedTargetText(page),
    contractsPage.TARGET_PLACEHOLDER,
    'the target selector must start with no target selected'
  );
});

When('the landlord attempts to download the contract', async function () {
  const page = requirePage(this);
  await contractsPage.clickDownload(page);
});

Then('the form names the missing target', async function () {
  const page = requirePage(this);
  const error = await contractsPage.waitForFieldError(
    page,
    'target',
    /select a property or unit/i
  );
  assert.match(
    error,
    /select a property or unit/i,
    `the form must name the missing target, got "${error}"`
  );
  assert.strictEqual(
    await contractsPage.fieldInvalid(page, 'target'),
    'true',
    'the target selector must be marked invalid'
  );
  const errors = await contractsPage.fieldErrors(page);
  assert.strictEqual(
    errors.length,
    1,
    `the valid fields must not add errors; saw ${JSON.stringify(errors)}`
  );
});

Then('no PDF is downloaded', async function () {
  await delay(300);
  assert.ok(
    this.contractActivity,
    'the scenario must have watched the Contracts page for downloads'
  );
  assert.strictEqual(
    this.contractActivity.downloads.length,
    0,
    `no PDF may be downloaded for a rejected form, saw: ${this.contractActivity.downloads
      .map((download) => download.suggestedFilename())
      .join(', ')}`
  );
});

// ---------------------------------------------------------------------------
// Rule: The form captures the dynamic contract fields
// ---------------------------------------------------------------------------

// "Given a signed-in landlord owns a property" lives in transactions.js and
// sets this.ownedProperty.

When('the landlord fills the Lessor name and ID details', async function () {
  assert.ok(
    this.ownedProperty && this.ownedProperty.id,
    'the Given must arrange an owned property'
  );
  this.contractProperty = this.ownedProperty;
  this.contractUnit = null;
  this.contractDetails = defaultDetails({ lessees: DEFAULT_LESSEES });
  const page = await openContractForm(this);
  const defaultsBeforeTarget = await contractsPage.formValues(page);
  assert.strictEqual(
    defaultsBeforeTarget.arrearsInterestPercent,
    '3',
    'arrears interest must default to 3%'
  );
  assert.strictEqual(
    defaultsBeforeTarget.escalationPercent,
    '6',
    'escalation must default to 6%'
  );
  assert.strictEqual(
    defaultsBeforeTarget.attorneyFeePercent,
    '25',
    'attorney fee must default to 25%'
  );
  this.selectedContractTargetLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    null
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
  const afterTarget = await contractsPage.formValues(page);
  this.contractDetails.contractAddress = afterTarget.contractAddress;
  await contractsPage.fillLessor(page, this.contractDetails.lessor);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(values.lessor.name, this.contractDetails.lessor.name, 'Lessor name filled');
  assert.strictEqual(values.lessor.idType, this.contractDetails.lessor.idType, 'Lessor ID type filled');
  assert.strictEqual(
    values.lessor.idNumber,
    this.contractDetails.lessor.idNumber,
    'Lessor ID number filled'
  );
});

When('adds two Lessees with their names and ID details', async function () {
  assert.ok(this.contractDetails, 'the Previous When must set the contract details');
  const page = requirePage(this);
  const [first, second] = this.contractDetails.lessees;
  await contractsPage.fillLessee(page, 0, first);
  await contractsPage.addLessee(page);
  await contractsPage.fillLessee(page, 1, second);
  assert.strictEqual(
    await contractsPage.lesseeRowCount(page),
    2,
    'two Lessee rows must be present'
  );
});

When(
  'sets the contract years from 2026 to 2027, the start month to June, the end month to December, the monthly rental amount to 15000, and valid percentages',
  async function () {
    const page = requirePage(this);
    this.contractDetails.yearFrom = '2026';
    this.contractDetails.yearTo = '2027';
    this.contractDetails.startMonth = '6';
    this.contractDetails.endMonth = '12';
    this.contractDetails.monthlyRentalAmount = '15000';
    this.contractDetails.arrearsInterestPercent = '3';
    this.contractDetails.escalationPercent = '6';
    this.contractDetails.attorneyFeePercent = '25';
    await contractsPage.fillTerm(page, {
      yearFrom: this.contractDetails.yearFrom,
      yearTo: this.contractDetails.yearTo,
      startMonth: this.contractDetails.startMonth,
      endMonth: this.contractDetails.endMonth,
      monthlyRentalAmount: this.contractDetails.monthlyRentalAmount,
    });
    await contractsPage.fillPercentages(page, {
      arrearsInterestPercent: this.contractDetails.arrearsInterestPercent,
      escalationPercent: this.contractDetails.escalationPercent,
      attorneyFeePercent: this.contractDetails.attorneyFeePercent,
    });
    const values = await contractsPage.formValues(page);
    assert.strictEqual(values.yearFrom, '2026', 'year from must be 2026');
    assert.strictEqual(values.yearTo, '2027', 'year to must be 2027');
    assert.strictEqual(values.startMonth, '6', 'start month must be 6 (June)');
    assert.strictEqual(values.endMonth, '12', 'end month must be 12 (December)');
    assert.strictEqual(values.monthlyRentalAmount, '15000', 'monthly amount must be 15000');
    assert.strictEqual(values.arrearsInterestPercent, '3', 'arrears interest must be 3%');
    assert.strictEqual(values.escalationPercent, '6', 'escalation must be 6%');
    assert.strictEqual(values.attorneyFeePercent, '25', 'attorney fee must be 25%');
  }
);

Then('the form accepts the fields as valid', async function () {
  const page = requirePage(this);
  await contractsPage.waitForNoFieldErrors(page);
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
  assertPdfDownload(this.contractDownload, {
    expectedFilename: expectedContractFilename(
      this.contractDetails,
      this.contractProperty,
      null
    ),
  });
  assert.strictEqual(
    (await contractsPage.fieldErrors(page)).length,
    0,
    'a valid form must show no field validation errors'
  );
});

Then('the two Lessees are kept separately in the contract data', async function () {
  const page = requirePage(this);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(values.lessees.length, 2, 'the form must keep two separate Lessee rows');
  assert.deepStrictEqual(
    values.lessees[0],
    this.contractDetails.lessees[0],
    'the first Lessee row must keep its own details'
  );
  assert.deepStrictEqual(
    values.lessees[1],
    this.contractDetails.lessees[1],
    'the second Lessee row must keep its own details'
  );
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  for (const lessee of this.contractDetails.lessees) {
    assert.ok(source.includes(lessee.name), `contract data must keep "${lessee.name}"`);
    assert.ok(source.includes(lessee.idType), `contract data must keep "${lessee.idType}"`);
    assert.ok(source.includes(lessee.idNumber), `contract data must keep "${lessee.idNumber}"`);
  }
});

Given(
  "the landlord sets the monthly rental amount to 15000, arrears interest to 4%, escalation to 5%, and attorney's fee to 20%",
  async function () {
    this.contractProperty = await arrangeContractProperty(this, {
      address: 'Acceptance Probe Way Contract Computed',
    });
    this.contractDetails = defaultDetails();
    const page = await openContractForm(this);
    this.selectedContractTargetLabel = await fillContractForm(page, {
      property: this.contractProperty,
      details: this.contractDetails,
    });
    this.contractDetails.monthlyRentalAmount = '15000';
    this.contractDetails.arrearsInterestPercent = '4';
    this.contractDetails.escalationPercent = '5';
    this.contractDetails.attorneyFeePercent = '20';
    await contractsPage.fillTerm(page, { monthlyRentalAmount: '15000' });
    await contractsPage.fillPercentages(page, {
      arrearsInterestPercent: '4',
      escalationPercent: '5',
      attorneyFeePercent: '20',
    });
    const values = await contractsPage.formValues(page);
    this.contractDetails = detailsFromForm(this.contractDetails, values);
    assert.strictEqual(values.monthlyRentalAmount, '15000', 'monthly rent must be 15000');
    assert.strictEqual(values.arrearsInterestPercent, '4', 'arrears interest must be 4');
    assert.strictEqual(values.escalationPercent, '5', 'escalation must be 5');
    assert.strictEqual(values.attorneyFeePercent, '20', 'attorney fee must be 20');
  }
);

Given('sets the contract start to January 2026', async function () {
  const page = requirePage(this);
  assert.ok(this.contractProperty, 'the previous Given must arrange the contract form');
  await contractsPage.fillTerm(page, { yearFrom: '2026', startMonth: '1' });
  this.contractDetails.yearFrom = '2026';
  this.contractDetails.startMonth = '1';
  const values = await contractsPage.formValues(page);
  this.contractDetails = detailsFromForm(this.contractDetails, values);
  assert.strictEqual(values.yearFrom, '2026', 'year from must be 2026');
  assert.strictEqual(values.startMonth, '1', 'start month must be 1 (January)');
});

Then('the derived deposit and advance is 30000', async function () {
  const page = requirePage(this);
  await ensureContractAcceptedDownload(this);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(values.endMonth, '12', 'the arranged end month must be December');
  this.contractDetails = detailsFromForm(this.contractDetails, values);
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    source.includes('shall deposit the sum of PHP 30,000.00 for the equivalent'),
    'the deposit and advance must be computed as 2 x 15000 = PHP 30,000.00'
  );
  assert.ok(
    source.includes('equivalent to 4% of the rent in arrears'),
    'the document must show the 4% arrears interest percentage'
  );
});

Then('the escalation amount is 750', async function () {
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    source.includes('pay an increase of PHP 750.00 or 5% of the agreed rent cost'),
    'the escalation amount must be computed as 15000 x 5% = PHP 750.00 with 5% shown'
  );
});

Then('the escalation start is February 2026', async function () {
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    source.includes('starting February 2026 for maintenance'),
    'the escalation must start the month after January 2026 (February 2026)'
  );
});

Then('the attorney-fee minimum is 15000', async function () {
  const page = requirePage(this);
  const initial = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    initial.source.includes(
      'amount equivalent to 20% of the amount claimed in the complaint as Attorney’s fee with a minimum of PHP 15,000.00 aside'
    ),
    'the attorney-fee minimum must equal one month rent (PHP 15,000.00) with 20% shown'
  );

  // Changing a percentage changes the derived escalation amount while the
  // rent-derived deposit and attorney-fee minimum stay put.
  await contractsPage.fillPercentages(page, { escalationPercent: '10' });
  let values = await contractsPage.formValues(page);
  this.contractDetails = detailsFromForm(this.contractDetails, values);
  let updated = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    updated.source.includes('pay an increase of PHP 1,500.00 or 10% of the agreed rent cost'),
    'raising escalation to 10% must change the escalation amount to PHP 1,500.00'
  );
  assert.ok(
    updated.source.includes('shall deposit the sum of PHP 30,000.00 for the equivalent'),
    'changing escalation must not change the rent-derived deposit'
  );

  // Changing the rent changes every rent-derived amount.
  await contractsPage.fillTerm(page, { monthlyRentalAmount: '20000' });
  values = await contractsPage.formValues(page);
  this.contractDetails = detailsFromForm(this.contractDetails, values);
  updated = await resolvedSourceFor(
    this.contractProperty,
    null,
    this.contractDetails
  );
  assert.ok(
    updated.source.includes('shall deposit the sum of PHP 40,000.00 for the equivalent'),
    'raising rent to 20000 must change the deposit to PHP 40,000.00'
  );
  assert.ok(
    updated.source.includes('pay an increase of PHP 2,000.00 or 10% of the agreed rent cost'),
    'raising rent to 20000 at 10% escalation must give PHP 2,000.00'
  );
  assert.ok(
    updated.source.includes('minimum of PHP 20,000.00 aside'),
    'raising rent to 20000 must change the attorney-fee minimum to PHP 20,000.00'
  );
  assert.strictEqual(
    (await contractsPage.fieldErrors(page)).length,
    0,
    'the modified values must remain valid form values'
  );
});

Given('the rental contract form has one Lessee row', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Lessee Rows',
  });
  await openContractForm(this);
  const page = requirePage(this);
  assert.strictEqual(
    await contractsPage.lesseeRowCount(page),
    1,
    'the form must start with one Lessee row'
  );
});

When('the landlord adds another Lessee row', async function () {
  const page = requirePage(this);
  await contractsPage.addLessee(page);
});

Then('the form shows two Lessee rows', async function () {
  const page = requirePage(this);
  assert.strictEqual(
    await contractsPage.lesseeRowCount(page),
    2,
    'the form must show two Lessee rows after adding one'
  );
  await contractsPage
    .lesseeRow(page, 0)
    .waitFor({ state: 'visible', timeout: WAIT_MS });
  await contractsPage
    .lesseeRow(page, 1)
    .waitFor({ state: 'visible', timeout: WAIT_MS });
});

When('the landlord removes the second Lessee row', async function () {
  const page = requirePage(this);
  await contractsPage.removeLessee(page, 1);
});

Then('the form shows one Lessee row', async function () {
  const page = requirePage(this);
  assert.strictEqual(
    await contractsPage.lesseeRowCount(page),
    1,
    'the form must show one Lessee row after removing the second'
  );
  assert.ok(
    await contractsPage.removeLesseeButton(page, 0).isDisabled(),
    'the last remaining Lessee row must not be removable'
  );
});

Given('the rental contract form has a valid target and term', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Missing Party',
  });
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = await fillContractForm(page, {
    property: this.contractProperty,
    details: this.contractDetails,
  });
  await contractsPage.waitForNoFieldErrors(page);
  assert.strictEqual(
    (await contractsPage.selectedTargetText(page)).trim(),
    this.selectedContractTargetLabel,
    'the form must hold the valid target'
  );
  assert.strictEqual(
    (await contractsPage.formValues(page)).monthlyRentalAmount,
    this.contractDetails.monthlyRentalAmount,
    'the form must hold the valid term and rent'
  );
});

When('the landlord leaves the Lessor name blank or removes all Lessees', async function () {
  const page = requirePage(this);
  this.missingPartyChecks = [];

  // Lessor name blank (the Lessee remains complete): only the Lessor is missing.
  await contractsPage.fillLessor(page, { name: '' });
  await contractsPage.clickDownload(page);
  const lessorError = await contractsPage.waitForFieldError(
    page,
    'lessor.name',
    /lessor full name.*required/i
  );
  this.missingPartyChecks.push({
    field: 'lessor.name',
    error: lessorError,
    pattern: /lessor full name.*required/i,
    invalid: await contractsPage.fieldInvalid(page, 'lessor.name'),
  });

  // Lessee party fields blank, Lessor complete; the single remaining row may
  // not be removed, so clearing its party details exercises the missing-party
  // branch while asserting the UI never lets the last row disappear.
  await contractsPage.fillLessor(page, this.contractDetails.lessor);
  await contractsPage.fillLessee(page, 0, { name: '', idType: '', idNumber: '' });
  await contractsPage.waitForNoFieldErrors(page);
  assert.ok(
    await contractsPage.removeLesseeButton(page, 0).isDisabled(),
    'the only Lessee row must not be removable, so the form keeps at least one Lessee'
  );
  await contractsPage.clickDownload(page);
  const lesseeError = await contractsPage.waitForFieldError(
    page,
    'lessees.0.name',
    /lessee 1 full name.*required/i
  );
  this.missingPartyChecks.push({
    field: 'lessees.0.name',
    error: lesseeError,
    pattern: /lessee 1 full name.*required/i,
    invalid: await contractsPage.fieldInvalid(page, 'lessees.0.name'),
  });
});

Then('the form names the missing party field', async function () {
  assert.ok(
    Array.isArray(this.missingPartyChecks) && this.missingPartyChecks.length === 2,
    'the When must have exercised the missing Lessor and missing Lessee cases'
  );
  for (const check of this.missingPartyChecks) {
    assert.match(
      check.error,
      check.pattern,
      `the form must name the missing party field (${check.field}), got "${check.error}"`
    );
    assert.strictEqual(
      check.invalid,
      'true',
      `${check.field} must be marked invalid when its error is shown`
    );
  }
});

Given('the rental contract form has valid party details', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Invalid Term',
  });
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  await contractsPage.selectTarget(
    page,
    contractsPage.targetOptionLabel(this.contractProperty.name, null)
  );
  this.validContractAddress = this.contractProperty.address.trim();
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.contractAddress,
    this.validContractAddress,
    'selecting the target must prefill the valid contract address'
  );
  await contractsPage.fillLessor(page, this.contractDetails.lessor);
  await contractsPage.fillLessee(page, 0, this.contractDetails.lessees[0]);
  await contractsPage.fillTerm(page, {
    yearFrom: '2026',
    yearTo: '2027',
    startMonth: '6',
    endMonth: '12',
    monthlyRentalAmount: '15000',
  });
  await contractsPage.fillPercentages(page, {
    arrearsInterestPercent: '3',
    escalationPercent: '6',
    attorneyFeePercent: '25',
  });
  await contractsPage.waitForNoFieldErrors(page);
});

When(
  'the landlord sets the end year before the start year, uses month 13, enters a zero, negative, or three-decimal rental amount, or enters a percentage outside 0 to 100',
  async function () {
    const page = requirePage(this);
    const validTerm = {
      yearFrom: '2026',
      yearTo: '2027',
      startMonth: '6',
      endMonth: '12',
      monthlyRentalAmount: '15000',
    };
    const validPercentages = {
      arrearsInterestPercent: '3',
      escalationPercent: '6',
      attorneyFeePercent: '25',
    };
    const cases = [
      {
        label: 'end year before start year',
        field: 'yearTo',
        term: { ...validTerm, yearFrom: '2027', yearTo: '2026' },
        percentages: validPercentages,
        contractAddress: this.validContractAddress,
        pattern: /year to must be on or after year from/i,
      },
      {
        label: 'start month 13',
        field: 'startMonth',
        term: { ...validTerm, startMonth: '13' },
        percentages: validPercentages,
        contractAddress: this.validContractAddress,
        pattern: /start month must be a whole number from 1 to 12/i,
      },
      {
        label: 'end month 13',
        field: 'endMonth',
        term: { ...validTerm, endMonth: '13' },
        percentages: validPercentages,
        contractAddress: this.validContractAddress,
        pattern: /end month must be a whole number from 1 to 12/i,
      },
      {
        label: 'zero rental amount',
        field: 'monthlyRentalAmount',
        term: { ...validTerm, monthlyRentalAmount: '0' },
        percentages: validPercentages,
        contractAddress: this.validContractAddress,
        pattern: /monthly rental amount must be greater than zero/i,
      },
      {
        label: 'negative rental amount',
        field: 'monthlyRentalAmount',
        term: { ...validTerm, monthlyRentalAmount: '-500' },
        percentages: validPercentages,
        contractAddress: this.validContractAddress,
        pattern: /monthly rental amount must be greater than zero/i,
      },
      {
        label: 'three-decimal rental amount',
        field: 'monthlyRentalAmount',
        term: { ...validTerm, monthlyRentalAmount: '15000.123' },
        percentages: validPercentages,
        contractAddress: this.validContractAddress,
        pattern: /monthly rental amount must have at most two decimal places/i,
      },
      {
        label: 'arrears interest below 0',
        field: 'arrearsInterestPercent',
        term: validTerm,
        percentages: { ...validPercentages, arrearsInterestPercent: '-1' },
        contractAddress: this.validContractAddress,
        pattern: /arrears interest percent must be a percentage from 0 to 100/i,
      },
      {
        label: 'escalation above 100',
        field: 'escalationPercent',
        term: validTerm,
        percentages: { ...validPercentages, escalationPercent: '100.01' },
        contractAddress: this.validContractAddress,
        pattern: /escalation percent must be a percentage from 0 to 100/i,
      },
      {
        label: 'attorney fee above 100',
        field: 'attorneyFeePercent',
        term: validTerm,
        percentages: { ...validPercentages, attorneyFeePercent: '101' },
        contractAddress: this.validContractAddress,
        pattern: /attorney fee percent must be a percentage from 0 to 100/i,
      },
      {
        label: 'percentage with three decimals',
        field: 'escalationPercent',
        term: validTerm,
        percentages: { ...validPercentages, escalationPercent: '3.333' },
        contractAddress: this.validContractAddress,
        pattern: /escalation percent must have at most two decimal places/i,
      },
      {
        label: 'blank contract address',
        field: 'contractAddress',
        term: validTerm,
        percentages: validPercentages,
        contractAddress: '   ',
        pattern: /contract address is required/i,
      },
    ];

    this.invalidTermCases = cases;
    this.invalidTermChecks = [];
    for (const testCase of cases) {
      await contractsPage.fillContractAddress(page, testCase.contractAddress);
      await contractsPage.fillTerm(page, testCase.term);
      await contractsPage.fillPercentages(page, testCase.percentages);
      await contractsPage.waitForNoFieldErrors(page);
      await contractsPage.clickDownload(page);
      const error = await contractsPage.waitForFieldError(
        page,
        testCase.field,
        testCase.pattern
      );
      const invalid = await contractsPage.fieldInvalid(page, testCase.field);
      assert.strictEqual(
        invalid,
        'true',
        `${testCase.label}: the invalid field must be marked invalid`
      );
      this.invalidTermChecks.push({
        label: testCase.label,
        field: testCase.field,
        error,
        pattern: testCase.pattern,
      });
    }
  }
);

Then('the form names the invalid field and the fix', async function () {
  assert.ok(
    Array.isArray(this.invalidTermChecks) &&
      this.invalidTermChecks.length === this.invalidTermCases.length,
    'the When must have exercised every invalid term, amount, percentage, month, and address case'
  );
  for (const check of this.invalidTermChecks) {
    assert.ok(
      check.error && check.error.trim().length > 0,
      `${check.label}: the form must print an error message`
    );
    assert.match(
      check.error,
      check.pattern,
      `${check.label}: the error must name the field and the fix, got "${check.error}"`
    );
  }
});

// ---------------------------------------------------------------------------
// Rule: Dynamic fields are substituted into the Contract template safely
// ---------------------------------------------------------------------------

Given('a valid rental contract form for a unit', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Unit PDF',
    units: [{ name: 'Unit One' }],
  });
  this.contractUnit = this.contractProperty.units[0];
  this.contractDetails = defaultDetails({ lessees: DEFAULT_LESSEES });
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = await fillContractForm(page, {
    property: this.contractProperty,
    unit: this.contractUnit,
    details: this.contractDetails,
  });
  await contractsPage.waitForNoFieldErrors(page);
});

When('the contract is rendered', async function () {
  const page = requirePage(this);
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
  assertPdfDownload(this.contractDownload);
});

Then('the document shows the Lessor name and ID details', async function () {
  const page = requirePage(this);
  const lessor = this.contractDetails.lessor;
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  for (const value of [lessor.name, lessor.idType, lessor.idNumber]) {
    assert.ok(
      source.includes(value),
      `the rendered contract must show the Lessor detail "${value}"`
    );
  }
  const values = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    values.lessor,
    lessor,
    'the form must keep the Lessor details used for the rendered contract'
  );
});

Then('shows every Lessee name and ID details', async function () {
  const page = requirePage(this);
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  for (const lessee of this.contractDetails.lessees) {
    for (const value of [lessee.name, lessee.idType, lessee.idNumber]) {
      assert.ok(
        source.includes(value),
        `the rendered contract must show every Lessee detail "${value}"`
      );
    }
  }
  const values = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    values.lessees,
    this.contractDetails.lessees,
    'the form must keep every Lessee separately'
  );
});

Then(
  'shows the selected property and unit, contract address, the year from and to, the start and end months, and the formatted monthly rental amount',
  async function () {
    const { source } = await resolvedSourceFor(
      this.contractProperty,
      this.contractUnit,
      this.contractDetails
    );
    const expected = [
      this.contractProperty.name,
      this.contractDetails.contractAddress,
      this.contractUnit.name,
      this.contractDetails.yearFrom,
      this.contractDetails.yearTo,
      'June',
      'December',
      'PHP 15,000.00',
    ];
    for (const value of expected) {
      assert.ok(
        source.includes(value),
        `the rendered contract must show "${value}"`
      );
    }
    assert.ok(
      !source.includes('{{'),
      'the rendered contract must leave no placeholder unresolved'
    );
  }
);

Then('shows the percentages and derived amounts and escalation start', async function () {
  const page = requirePage(this);
  const values = await contractsPage.formValues(page);
  this.contractDetails = detailsFromForm(this.contractDetails, values);
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  const expected = [
    'equivalent to 3% of the rent in arrears',
    'shall deposit the sum of PHP 30,000.00 for the equivalent',
    'pay an increase of PHP 900.00 or 6% of the agreed rent cost for every two (2) years starting July 2026 for maintenance',
    'amount equivalent to 25% of the amount claimed in the complaint as Attorney’s fee with a minimum of PHP 15,000.00 aside',
  ];
  for (const phrase of expected) {
    assert.ok(
      source.includes(phrase),
      `the rendered contract must show the percentages and derived amounts: missing "${phrase}"`
    );
  }
});

Given('a Lessee name containing script-like markup', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Markup',
    units: [{ name: 'Unit Markup' }],
  });
  this.contractUnit = this.contractProperty.units[0];
  const scriptName = '<script>alert("contract-xss")</script> {{property.name}}';
  this.contractDetails = defaultDetails({
    lessees: [
      {
        name: scriptName,
        idType: '<b>ID</b>',
        idNumber: '{{yearFrom}}',
      },
    ],
  });
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = await fillContractForm(page, {
    property: this.contractProperty,
    unit: this.contractUnit,
    details: this.contractDetails,
  });
  await contractsPage.waitForNoFieldErrors(page);
});

Then('the markup appears as literal text in the document', async function () {
  const lessee = this.contractDetails.lessees[0];
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  assert.ok(
    source.includes(
      `${lessee.name} to be hereinafter known as the LESSEE.`
    ),
    `the script-like Lessee name must appear as literal text, got no exact party line`
  );
  assert.ok(
    source.includes(lessee.idType),
    `the markup-like ID type "${lessee.idType}" must appear as literal text`
  );
  assert.ok(
    source.includes('{{yearFrom}}'),
    'a placeholder-like ID number must stay literal instead of being substituted'
  );
});

Then('no executable content or extra placeholder substitution is produced', async function () {
  const page = requirePage(this);
  await delay(200);
  assert.ok(
    this.contractActivity,
    'the scenario must have watched the Contracts page'
  );
  assert.strictEqual(
    this.contractActivity.dialogs.length,
    0,
    `script-like markup must not execute a browser dialog (saw ${JSON.stringify(
      this.contractActivity.dialogs
    )})`
  );
  assert.strictEqual(
    await page.locator('main script').count(),
    0,
    'script-like markup must not inject a script element into the surface'
  );
  const lessee = this.contractDetails.lessees[0];
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.lessees[0].name,
    lessee.name,
    'the form must keep the markup-like name as plain input text'
  );
  const { source } = await resolvedSourceFor(
    this.contractProperty,
    this.contractUnit,
    this.contractDetails
  );
  assert.ok(
    source.includes('{{property.name}} to be hereinafter known as the LESSEE.'),
    'a placeholder-like value must not trigger extra substitution'
  );
  assert.ok(
    !source.includes(`${this.contractProperty.name} to be hereinafter known as the LESSEE.`),
    'the embedded placeholder must not be replaced by the property name'
  );
});

Given('the Contract template lacks a placeholder for the monthly rental amount', async function () {
  const original = await contractModel.templateSourceOfDefault();
  assert.ok(
    original.includes('{{monthlyRentalAmount}}'),
    'the bundled template must contain {{monthlyRentalAmount}} before the scenario strips it'
  );
  this.templateWithoutMonthlyAmount = original.replace('{{monthlyRentalAmount}}', '');
  assert.ok(
    !this.templateWithoutMonthlyAmount.includes('{{monthlyRentalAmount}}'),
    'the scenario template must lack the monthly rental amount placeholder'
  );
});

When('the generation check runs', async function () {
  this.templateValidation = await contractModel.validateTemplatePlaceholders(
    this.templateWithoutMonthlyAmount
  );
});

Then('the check fails naming the missing placeholder', async function () {
  const result = this.templateValidation;
  assert.ok(result, 'the generation check must have run');
  assert.strictEqual(
    result.ok,
    false,
    'a template missing a required placeholder must fail the generation check'
  );
  assert.deepStrictEqual(
    result.missing,
    ['{{monthlyRentalAmount}}'],
    'the check must name exactly the missing placeholder'
  );
  assert.match(
    result.message,
    /\{\{monthlyRentalAmount\}\}/,
    'the failure message must name the missing placeholder'
  );
  assert.match(
    result.message,
    /missing required placeholder/i,
    'the failure message must say the required placeholder is missing'
  );
});

Then('no silent omission is accepted', async function () {
  const result = this.templateValidation;
  assert.strictEqual(
    result.ok,
    false,
    'omitting a required placeholder must never silently pass generation'
  );
  assert.ok(
    Array.isArray(result.missing) && result.missing.length > 0,
    'the failure must report the missing placeholder rather than silently omitting it'
  );
  const control = await contractModel.validateTemplatePlaceholders(
    await contractModel.templateSourceOfDefault()
  );
  assert.deepStrictEqual(
    control,
    { ok: true },
    'the complete bundled template must pass the same check'
  );
});

// ---------------------------------------------------------------------------
// Rule: Download is an on-demand printable PDF with no stored record
// ---------------------------------------------------------------------------

Given('a signed-in landlord filled a valid rental contract form', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Download',
  });
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = await fillContractForm(page, {
    property: this.contractProperty,
    details: this.contractDetails,
  });
});

When('the landlord clicks download', async function () {
  const page = requirePage(this);
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
});

Then('a valid PDF file is downloaded with a descriptive filename', async function () {
  assertPdfDownload(this.contractDownload, {
    expectedFilename: expectedContractFilename(
      this.contractDetails,
      this.contractProperty,
      null
    ),
  });
  assert.ok(
    this.contractDownload.filename.includes(
      `-${this.contractDetails.yearFrom}-${this.contractDetails.yearTo}.pdf`
    ),
    'the filename must carry the contract years'
  );
  assert.ok(
    this.contractDownload.filename.includes(slug(this.contractProperty.name)),
    'the filename must carry the property slug'
  );
});

Then('the form remains available for another download', async function () {
  const page = requirePage(this);
  await contractsPage.expectFormVisible(page);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.target,
    this.selectedContractTargetLabel,
    'the target must remain selected after download'
  );
  assert.deepStrictEqual(
    values.lessor,
    this.contractDetails.lessor,
    'the Lessor details must remain after download'
  );
  assert.deepStrictEqual(
    values.lessees,
    this.contractDetails.lessees,
    'the Lessee details must remain after download'
  );
  assert.strictEqual(
    values.contractAddress,
    this.contractDetails.contractAddress,
    'the contract address must remain after download'
  );
  assert.strictEqual(values.yearFrom, this.contractDetails.yearFrom);
  assert.strictEqual(values.yearTo, this.contractDetails.yearTo);
  assert.strictEqual(values.startMonth, this.contractDetails.startMonth);
  assert.strictEqual(values.endMonth, this.contractDetails.endMonth);
  assert.strictEqual(
    values.monthlyRentalAmount,
    this.contractDetails.monthlyRentalAmount
  );
  assert.strictEqual(
    values.arrearsInterestPercent,
    this.contractDetails.arrearsInterestPercent
  );
  assert.strictEqual(
    values.escalationPercent,
    this.contractDetails.escalationPercent
  );
  assert.strictEqual(
    values.attorneyFeePercent,
    this.contractDetails.attorneyFeePercent
  );
  await contractsPage.waitForNoFieldErrors(page);
  const second = await contractsPage.clickDownloadAndCapture(page);
  assertPdfDownload(second, { expectedFilename: this.contractDownload.filename });
  this.contractSecondDownload = second;
});

Given('a signed-in landlord filled Lessor and Lessee ID details', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract No Storage',
  });
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = await fillContractForm(page, {
    property: this.contractProperty,
    details: this.contractDetails,
  });
  const values = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    values.lessor,
    this.contractDetails.lessor,
    'the Given must fill the Lessor ID details'
  );
  assert.deepStrictEqual(
    values.lessees,
    this.contractDetails.lessees,
    'the Given must fill the Lessee ID details'
  );
});

When(
  'the landlord reloads the page or leaves the Contracts route',
  async function () {
    const page = requirePage(this);
    await page.reload({ waitUntil: 'networkidle' });
    await shell.waitForShell(page);
    await contractsPage.expectSurface(page);
    await contractsPage.expectFormVisible(page);
    // Leave the route too: the state must not survive either a reload or a
    // client-side route change.
    await shell.followTab(page, 'overview');
    await page.waitForURL((url) => url.pathname === '/overview', {
      timeout: WAIT_MS,
    });
  }
);

When('returns to the form', async function () {
  const page = requirePage(this);
  await shell.followTab(page, 'contracts');
  await page.waitForURL((url) => url.pathname === contractsPage.PATH, {
    timeout: WAIT_MS,
  });
  await contractsPage.expectSurface(page);
  await contractsPage.expectFormVisible(page);
});

Then('the form fields are empty', async function () {
  const page = requirePage(this);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.target,
    contractsPage.TARGET_PLACEHOLDER,
    `the target must reset to the placeholder, got "${values.target}"`
  );
  assert.deepStrictEqual(
    values.lessor,
    { name: '', idType: '', idNumber: '' },
    'the Lessor fields must be empty after returning to the form'
  );
  assert.strictEqual(
    values.lessees.length,
    1,
    'the form must return to its one fresh blank Lessee row'
  );
  assert.deepStrictEqual(
    values.lessees[0],
    { name: '', idType: '', idNumber: '' },
    'the Lessee fields must be empty after returning to the form'
  );
  assert.strictEqual(
    values.contractAddress,
    '',
    'the contract address must be empty after returning to the form'
  );
  assert.strictEqual(values.yearFrom, '', 'year from must be empty');
  assert.strictEqual(values.yearTo, '', 'year to must be empty');
  assert.strictEqual(values.startMonth, '', 'start month must be empty');
  assert.strictEqual(values.endMonth, '', 'end month must be empty');
  assert.strictEqual(
    values.monthlyRentalAmount,
    '',
    'monthly rental amount must be empty'
  );
  assert.strictEqual(
    values.arrearsInterestPercent,
    '3',
    'arrears interest must reset to the default 3%'
  );
  assert.strictEqual(
    values.escalationPercent,
    '6',
    'escalation must reset to the default 6%'
  );
  assert.strictEqual(
    values.attorneyFeePercent,
    '25',
    'attorney fee must reset to the default 25%'
  );
  assert.strictEqual(
    (await contractsPage.fieldErrors(page)).length,
    0,
    'the reset form must show no validation errors'
  );
});

Then(
  'local storage, session storage, and the database hold no contract record',
  async function () {
    const page = requirePage(this);
    const storage = await contractsPage.storageSnapshot(page);
    const sensitive = sensitiveValues(this.contractDetails);

    for (const scope of ['local', 'session']) {
      for (const entry of storage[scope]) {
        assert.ok(
          !/contract|rental|lessor|lessee/i.test(entry.key),
          `no ${scope} storage key may hold a contract record (found "${entry.key}")`
        );
        for (const value of sensitive) {
          assert.ok(
            !entry.value.includes(value),
            `no ${scope} storage value may carry contract detail "${value}" (key "${entry.key}")`
          );
        }
      }
    }

    const activity = this.contractActivity;
    assert.ok(activity, 'the scenario must have watched the Contracts page');
    const apiRequests = activity.requests.filter((request) => {
      try {
        return new URL(request.url).pathname.startsWith('/api/');
      } catch {
        return false;
      }
    });
    assert.ok(apiRequests.length > 0, 'the page must have read the properties API');
    for (const request of activity.requests) {
      for (const value of sensitive) {
        assert.ok(
          !request.url.includes(value),
          `no request URL may carry contract detail "${value}" (${request.method} ${request.url})`
        );
        assert.ok(
          !(request.postData || '').includes(value),
          `no request body may carry contract detail "${value}" (${request.method} ${request.url})`
        );
      }
    }
    for (const request of apiRequests) {
      const pathname = new URL(request.url).pathname;
      assert.strictEqual(
        request.method,
        'GET',
        `the contract form must never write to the API, saw ${request.method} ${pathname}`
      );
      assert.ok(
        !/contract/i.test(pathname),
        `no contract API route may be called, saw ${pathname}`
      );
    }
  }
);

When('the landlord triggers the download', async function () {
  const page = requirePage(this);
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
});

Then(
  'no request carrying the Lessor or Lessee details is sent to the API',
  async function () {
    const activity = this.contractActivity;
    assert.ok(activity, 'the scenario must have watched the Contracts page');
    const sensitive = sensitiveValues(this.contractDetails);
    assert.ok(sensitive.length > 0, 'the scenario must have party details to scan for');
    assert.ok(
      this.contractDownload && this.contractDownload.size > 0,
      'the download must have run before checking the network'
    );

    for (const request of activity.requests) {
      let pathname = '';
      try {
        pathname = new URL(request.url).pathname;
      } catch {
        pathname = request.url;
      }
      for (const value of sensitive) {
        assert.ok(
          !request.url.includes(value),
          `no request URL may carry "${value}" (${request.method} ${request.url})`
        );
        assert.ok(
          !(request.postData || '').includes(value),
          `no request body may carry "${value}" (${request.method} ${request.url})`
        );
      }
      if (pathname.startsWith('/api/')) {
        assert.strictEqual(
          request.method,
          'GET',
          `generation must not POST/write to the API, saw ${request.method} ${pathname}`
        );
        assert.ok(
          !/contract/i.test(pathname),
          `generation must not call a contract API route, saw ${pathname}`
        );
      }
    }
  }
);

Then('no console log contains those ID details', async function () {
  const activity = this.contractActivity;
  assert.ok(activity, 'the scenario must have watched the Contracts page');
  await delay(200);
  const sensitive = sensitiveValues(this.contractDetails);
  for (const message of activity.consoleMessages) {
    for (const value of sensitive) {
      assert.ok(
        !message.text.includes(value),
        `console.${message.type} must not contain "${value}" (saw "${message.text}")`
      );
    }
  }
  for (const error of activity.pageErrors) {
    for (const value of sensitive) {
      assert.ok(
        !error.includes(value),
        `a page error must not contain "${value}" (saw "${error}")`
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Rule: Contracts lives inside the signed-in shell / signed-out guard
// ---------------------------------------------------------------------------

// Given 'a visitor with no session' lives in payment-reminders-web.js.

When(/^the visitor opens \/contracts$/, async function () {
  assert.ok(
    this.visitorPage,
    'the Given must have created the signed-out visitor’s page'
  );
  this.intendedScreen = contractsPage.PATH;
  await shell.openProtectedPageExpectingSignIn(
    this.visitorPage,
    this.intendedScreen
  );
});

Then(
  /^the app sends them to sign-in with \/contracts as the return target$/,
  async function () {
    assert.ok(
      signInPage.isSignInUrl(this.visitorPage),
      'the guard must land the visitor on sign-in'
    );
    assert.strictEqual(
      new URL(this.visitorPage.url()).searchParams.get('redirect'),
      contractsPage.PATH,
      'the sign-in page must carry /contracts as the return target'
    );
    assert.strictEqual(
      authState.hasSessionCookie(await this.extraContext.storageState()),
      false,
      'the guard must not sign the visitor in'
    );
  }
);

Then('the contract form does not render', async function () {
  const page = this.visitorPage || requirePage(this);
  const presence = await contractsPage.formPresence(page);
  assert.deepStrictEqual(
    presence,
    { forms: 0, target: 0, lessorName: 0, headings: 0 },
    'the Contracts surface and rental contract form must not render for a visitor without a session'
  );
});

// ---------------------------------------------------------------------------
// Rule: The Contracts surface lives in the signed-in shell (web-app delta)
// ---------------------------------------------------------------------------

Given('a signed-in landlord opens the application', async function () {
  const created = await this.postProbeProperty({
    address: 'Acceptance Probe Way Contracts Surface',
  });
  const body = assertEnvelope(created, { status: 201, success: true });
  this.contractsSurfaceProperty = assertPropertyRow(body.data, {
    label: 'arranged Contracts surface property',
  });
  const page = requirePage(this);
  await shell.open(page);
});

When('the landlord follows the Contracts tab', async function () {
  const page = requirePage(this);
  const tab = shell.sectionTabLink(page, 'contracts');
  await tab.waitFor({ state: 'visible', timeout: WAIT_MS });
  const href = await tab.getAttribute('href');
  assert.strictEqual(
    new URL(href || '', state.webBaseUrl).pathname,
    contractsPage.PATH,
    `the Contracts tab must link to ${contractsPage.PATH} (saw ${href})`
  );
  await tab.click();
});

Then(/^the Contracts surface is shown at \/contracts$/, async function () {
  const page = requirePage(this);
  await page.waitForURL((url) => url.pathname === contractsPage.PATH, {
    timeout: WAIT_MS,
  });
  await contractsPage.expectSurface(page);
  console.log('[rental-contracts] the Contracts tab reached the Contracts surface at /contracts');
});

Then('the rental contract form is visible', async function () {
  const page = requirePage(this);
  await contractsPage.expectFormVisible(page);
  await contractsPage
    .formValues(page)
    .then((values) => {
      assert.strictEqual(
        values.target,
        contractsPage.TARGET_PLACEHOLDER,
        'the rental contract form must start with an unselected target'
      );
    });
});

Given('the properties API is unreachable', async function () {
  const page = requirePage(this);
  this.contractsUnreachable = true;
  this.propertyAborts = [];
  page.on('requestfailed', (request) => {
    try {
      if (new URL(request.url()).pathname.startsWith('/api/properties')) {
        this.propertyAborts.push(request.url());
      }
    } catch {
      /* not a URL we care about */
    }
  });
  await shell.breakPropertiesReachability(page, (url) => {
    this.propertyAborts.push(url);
  });
});

When('the signed-in landlord opens the Contracts tab', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await shell.followTab(page, 'contracts');
  await page.waitForURL((url) => url.pathname === contractsPage.PATH, {
    timeout: WAIT_MS,
  });
  await contractsPage.expectSurface(page);
});

// Then 'the surface names the failed connection and the recovery' lives in
// payment-reminders-web.js and branches on this.contractsUnreachable.

Then(
  'it does not show an empty target list as though the landlord owned no properties',
  async function () {
    const page = requirePage(this);
    const marker = await contractsPage.expectUnreachableState(page);
    assert.strictEqual(
      await marker.getAttribute('role'),
      'status',
      'the shared unreachable state must announce itself as a status'
    );
    const presence = await contractsPage.formPresence(page);
    assert.strictEqual(
      presence.forms,
      0,
      'the contract form must not render while the properties fetch is unreachable'
    );
    assert.strictEqual(
      presence.target,
      0,
      'no target selector may render as an empty list while the properties fetch failed'
    );
    const text = await contractsPage.mainText(page);
    assert.ok(
      !/No properties yet/i.test(text),
      `the surface must not print the empty-properties copy while the fetch failed (saw "${text}")`
    );
  }
);

// ---------------------------------------------------------------------------
// Rule: The contract form preloads the target's current lessees
// ---------------------------------------------------------------------------
//
// Property-lessees delta scenarios. Each Given arranges saved lessee rows on
// a run-stamped probe property through the owner-scoped API (the After hook
// property delete cascades them away). The form prefill maps only the
// target's current lessees to the three identity fields; contact number and
// previous address never enter the contract form or any API request, and
// generation still persists no contract record.

Given('a property has two current lessees with names and ID details', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Prefill Property',
  });
  const today = localToday();
  this.contractSavedLessees = [
    {
      fullName: 'Elena Prefill Cruz',
      idType: 'Passport',
      idNumber: 'P-PREFILL-0001',
      contactNumber: '+63 917 700 0001',
      previousAddress: '11 Prefill Mabini Street',
      leaseStart: addCalendarDays(today, -30),
    },
    {
      fullName: 'Marco Prefill Santos',
      idType: 'Driver License',
      idNumber: 'DL-PREFILL-0002',
      contactNumber: '+63 917 700 0002',
      previousAddress: '22 Prefill Narra Lane',
      leaseStart: addCalendarDays(today, -20),
    },
  ];
  this.contractPastLessee = {
    fullName: 'Past History Tenant',
    idType: 'Voter ID',
    idNumber: 'PAST-HISTORY-0003',
    contactNumber: '+63 917 700 0003',
    previousAddress: '33 Past History Road',
    leaseStart: addCalendarDays(today, -90),
    leaseEnd: addCalendarDays(today, -5),
  };
  for (const lessee of [...this.contractSavedLessees, this.contractPastLessee]) {
    await arrangeContractLessee(this, {
      propertyId: this.contractProperty.id,
      ...lessee,
    });
  }
});

When('the landlord selects that property on the rental contract form', async function () {
  assert.ok(
    this.contractProperty && this.contractProperty.id,
    'the Given must arrange a property with two current lessees'
  );
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    null
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
  this.prefillExpectedRows = this.contractSavedLessees.map(contractLesseeRow);
  const values = await waitForLesseeRows(page, this.prefillExpectedRows);
  this.contractDetails.contractAddress = values.contractAddress;
});

Then('the form shows those two Lessee rows with their names and ID details', async function () {
  const page = requirePage(this);
  const values = await waitForLesseeRows(page, this.prefillExpectedRows);
  assert.strictEqual(
    values.target,
    this.selectedContractTargetLabel,
    'the selected property target must remain on the form'
  );
  assert.strictEqual(values.lessees.length, 2, 'exactly two current lessee rows must be prefilled');
  assert.deepStrictEqual(
    values.lessees,
    this.prefillExpectedRows,
    'the prefilled rows must carry both current lessees’ names, ID types, and ID numbers'
  );
  assert.ok(
    !values.lessees.some((row) => row.name === this.contractPastLessee.fullName),
    'a past lease in history must not be prefilled as a current lessee'
  );

  await assertLesseesSectionHasNoExtraFields(page, 2);
  const inputValues = await contractsPage.formInputValues(page);
  const sectionText = [await contractsPage.lesseesSection(page).innerText()];
  const privateDetails = privateLesseeDetails([
    ...this.contractSavedLessees,
    this.contractPastLessee,
  ]);
  assertValuesAbsentFromForm(
    [...inputValues, ...sectionText],
    [...privateDetails, ...savedLesseeDetails(this.contractPastLessee)],
    'current lessees prefill'
  );
  assert.strictEqual(
    await contractsPage.savedLesseesNotice(page).count(),
    0,
    'a successful saved-lessees fetch must not show the failure notice'
  );
  this.contractPrefillForbiddenDetails = [
    ...this.contractSavedLessees.flatMap(savedLesseeDetails),
    ...savedLesseeDetails(this.contractPastLessee),
  ];
  assertPrefillRequestsClean(this, this.contractPrefillForbiddenDetails);
});

Then('the landlord can edit or remove either row before downloading', async function () {
  const page = requirePage(this);
  const edited = {
    name: 'Elena Prefill Edited',
    idType: 'National ID',
    idNumber: 'N-PREFILL-EDIT',
  };

  await contractsPage.fillLessee(page, 0, edited);
  let values = await contractsPage.formValues(page);
  assert.strictEqual(values.lessees.length, 2, 'editing must keep both prefilled rows');
  assert.deepStrictEqual(
    values.lessees[0],
    edited,
    'the prefilled first Lessee row must be editable for this contract'
  );
  assert.deepStrictEqual(
    values.lessees[1],
    this.prefillExpectedRows[1],
    'editing the first row must not alter the second prefilled row'
  );

  await contractsPage.removeLessee(page, 1);
  values = await contractsPage.formValues(page);
  assert.strictEqual(values.lessees.length, 1, 'a prefilled Lessee row must be removable');
  assert.deepStrictEqual(
    values.lessees[0],
    edited,
    'the edited Lessee row must remain after removing the other row'
  );
  assert.ok(
    !JSON.stringify(values.lessees).includes(this.prefillExpectedRows[1].name),
    'the removed prefilled Lessee must not remain in the form'
  );

  this.contractDetails = defaultDetails({
    lessees: [{ name: edited.name, idType: edited.idType, idNumber: edited.idNumber }],
  });
  this.contractDetails.contractAddress = values.contractAddress;
  await contractsPage.fillLessor(page, this.contractDetails.lessor);
  await contractsPage.fillTerm(page, {
    yearFrom: this.contractDetails.yearFrom,
    yearTo: this.contractDetails.yearTo,
    startMonth: this.contractDetails.startMonth,
    endMonth: this.contractDetails.endMonth,
    monthlyRentalAmount: this.contractDetails.monthlyRentalAmount,
  });
  await contractsPage.fillPercentages(page, {
    arrearsInterestPercent: this.contractDetails.arrearsInterestPercent,
    escalationPercent: this.contractDetails.escalationPercent,
    attorneyFeePercent: this.contractDetails.attorneyFeePercent,
  });
  await contractsPage.waitForNoFieldErrors(page);
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
  assertPdfDownload(this.contractDownload, {
    expectedFilename: expectedContractFilename(
      this.contractDetails,
      this.contractProperty,
      null
    ),
  });
  assert.ok(
    !this.contractDownload.filename.includes(edited.idNumber),
    'the edited Lessee ID number must not appear in the contract filename'
  );

  const after = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    after.lessees,
    this.contractDetails.lessees,
    'the edited and removed Lessee rows must remain for the downloaded contract'
  );

  const forbidden = [
    ...this.contractPrefillForbiddenDetails,
    edited.name,
    edited.idType,
    edited.idNumber,
  ];
  assertPrefillRequestsClean(this, forbidden);
  assertNoConsoleLesseeDetails(this, forbidden);
  const storage = await contractsPage.storageSnapshot(page);
  assertNoContractPersistenceInBrowser(storage, [
    ...forbidden,
    ...privateLesseeDetails(this.contractSavedLessees),
  ]);
});

Given('a unit has no current lessee', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Unit No Current',
    units: [{ name: 'Unit Empty' }],
  });
  this.contractUnit = this.contractProperty.units[0];
  assert.ok(this.contractUnit, 'the arrangement must create the unit');
  const today = localToday();
  this.contractHistoryLessees = [
    {
      fullName: 'Past Unit Tenant',
      idType: 'Passport',
      idNumber: 'PAST-UNIT-0001',
      contactNumber: '+63 917 710 0001',
      previousAddress: 'Past Unit Previous Address',
      leaseStart: addCalendarDays(today, -60),
      leaseEnd: addCalendarDays(today, -2),
    },
    {
      fullName: 'Future Unit Tenant',
      idType: 'Passport',
      idNumber: 'FUTURE-UNIT-0002',
      contactNumber: '+63 917 710 0002',
      previousAddress: 'Future Unit Previous Address',
      leaseStart: addCalendarDays(today, 1),
      leaseEnd: addCalendarDays(today, 30),
    },
  ];
  for (const lessee of this.contractHistoryLessees) {
    await arrangeContractLessee(this, {
      propertyId: this.contractProperty.id,
      unitId: this.contractUnit.id,
      ...lessee,
    });
  }
});

When('the landlord selects that unit on the rental contract form', async function () {
  assert.ok(
    this.contractProperty && this.contractUnit,
    'the Given must arrange a property with a unit'
  );
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    this.contractUnit.name
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
});

Then('the form shows one blank Lessee row', async function () {
  const page = requirePage(this);
  const expectedRows = [{ name: '', idType: '', idNumber: '' }];
  const values = await waitForLesseeRows(page, expectedRows);
  assert.strictEqual(
    values.target,
    this.selectedContractTargetLabel,
    'the selected unit target must remain on the form'
  );
  assert.strictEqual(values.lessees.length, 1, 'a target with no current lessee must show one Lessee row');
  assert.deepStrictEqual(
    values.lessees[0],
    expectedRows[0],
    'the single Lessee row must start blank'
  );
  await assertLesseesSectionHasNoExtraFields(page, 1);
});

Then('no lessee details are invented from the lease history', async function () {
  const page = requirePage(this);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(values.lessees.length, 1, 'no history row may be added to the form');
  assert.deepStrictEqual(
    values.lessees[0],
    { name: '', idType: '', idNumber: '' },
    'neither a past nor a future lessee may be invented as a contract Lessee'
  );

  const inputValues = await contractsPage.formInputValues(page);
  const sectionText = await contractsPage.lesseesSection(page).innerText();
  assertValuesAbsentFromForm(
    [...inputValues, sectionText],
    this.contractHistoryLessees.flatMap(savedLesseeDetails),
    'unit history prefill'
  );
  assertPrefillRequestsClean(
    this,
    this.contractHistoryLessees.flatMap(savedLesseeDetails)
  );
});

Given('a property and one of its units have different current lessees', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Target Switch',
    units: [{ name: 'Unit Let' }],
  });
  this.contractUnit = this.contractProperty.units[0];
  assert.ok(this.contractUnit, 'the arrangement must create the unit');
  const today = localToday();
  this.contractPropertyLessees = [
    {
      fullName: 'Property Current Tenant',
      idType: 'Passport',
      idNumber: 'PROP-CURRENT-0001',
      contactNumber: '+63 917 720 0001',
      previousAddress: 'Property Tenant Previous Address',
      leaseStart: addCalendarDays(today, -20),
    },
  ];
  this.contractUnitLessees = [
    {
      fullName: 'Unit Current Tenant',
      idType: 'Driver License',
      idNumber: 'UNIT-CURRENT-0002',
      contactNumber: '+63 917 720 0002',
      previousAddress: 'Unit Tenant Previous Address',
      leaseStart: addCalendarDays(today, -10),
    },
  ];
  for (const lessee of this.contractPropertyLessees) {
    await arrangeContractLessee(this, {
      propertyId: this.contractProperty.id,
      ...lessee,
    });
  }
  for (const lessee of this.contractUnitLessees) {
    await arrangeContractLessee(this, {
      propertyId: this.contractProperty.id,
      unitId: this.contractUnit.id,
      ...lessee,
    });
  }
});

When('the landlord switches the contract target between them', async function () {
  assert.ok(
    this.contractProperty && this.contractUnit,
    'the Given must arrange a property and a unit with different current lessees'
  );
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  const propertyLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    null
  );
  const unitLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    this.contractUnit.name
  );

  await contractsPage.selectTarget(page, propertyLabel);
  const expectedPropertyRows = this.contractPropertyLessees.map(contractLesseeRow);
  this.prefillBeforeSwitch = (await waitForLesseeRows(page, expectedPropertyRows))
    .lessees;

  await contractsPage.selectTarget(page, unitLabel);
  this.contractDetails.contractAddress = (await contractsPage.formValues(page))
    .contractAddress;
});

Then(
  "the Lessee rows show only the newly selected target's current lessees",
  async function () {
    const page = requirePage(this);
    const expectedUnitRows = this.contractUnitLessees.map(contractLesseeRow);
    const expectedPropertyRows = this.contractPropertyLessees.map(contractLesseeRow);
    const unitLabel = contractsPage.targetOptionLabel(
      this.contractProperty.name,
      this.contractUnit.name
    );

    const values = await waitForLesseeRows(page, expectedUnitRows);
    assert.strictEqual(
      values.target,
      unitLabel,
      'the newly selected target must be the unit'
    );
    assert.deepStrictEqual(
      values.lessees,
      expectedUnitRows,
      'the Lessee rows must show only the newly selected unit’s current lessees'
    );
    assert.deepStrictEqual(
      this.prefillBeforeSwitch,
      expectedPropertyRows,
      'the property target must have prefilled its own current lessees before the switch'
    );
    assert.ok(
      !values.lessees.some((row) =>
        expectedPropertyRows.some(
          (propertyRow) =>
            propertyRow.name === row.name ||
            propertyRow.idNumber === row.idNumber
        )
      ),
      'the previous property target’s lessees must not remain after switching to the unit'
    );

    const inputValues = await contractsPage.formInputValues(page);
    const sectionText = await contractsPage.lesseesSection(page).innerText();
    assertValuesAbsentFromForm(
      [...inputValues, sectionText],
      [
        ...this.contractPropertyLessees.flatMap(savedLesseeDetails),
        ...privateLesseeDetails(this.contractUnitLessees),
      ],
      'switched contract target prefill'
    );
    assertPrefillRequestsClean(
      this,
      [...this.contractPropertyLessees, ...this.contractUnitLessees].flatMap(
        savedLesseeDetails
      )
    );
  }
);

Given('the saved lessees cannot be loaded', async function () {
  this.contractProperty = await arrangeContractProperty(this, {
    address: 'Acceptance Probe Way Contract Lessees Unreachable',
  });
  const today = localToday();
  this.savedLesseeForFailure = {
    fullName: 'Unreachable Saved Tenant',
    idType: 'Passport',
    idNumber: 'UNREACHABLE-0001',
    contactNumber: '+63 917 730 0001',
    previousAddress: 'Unreachable Saved Previous Address',
    leaseStart: addCalendarDays(today, -5),
  };
  await arrangeContractLessee(this, {
    propertyId: this.contractProperty.id,
    ...this.savedLesseeForFailure,
  });

  this.lesseeAborts = [];
  const page = requirePage(this);
  await contractsPage.breakLesseesReachability(page, (url) => {
    this.lesseeAborts.push(url);
  });
});

When('the landlord selects a contract target', async function () {
  assert.ok(
    this.contractProperty && this.contractProperty.id,
    'the Given must arrange a property to select as a contract target'
  );
  this.contractDetails = defaultDetails();
  const page = await openContractForm(this);
  this.selectedContractTargetLabel = contractsPage.targetOptionLabel(
    this.contractProperty.name,
    null
  );
  await contractsPage.selectTarget(page, this.selectedContractTargetLabel);
});

Then('the form names that saved lessees could not be loaded', async function () {
  const page = requirePage(this);
  const notice = await contractsPage.waitForSavedLesseesNotice(page);
  assert.match(
    notice,
    /saved lessees could not be loaded/i,
    `the form must name that saved lessees could not be loaded, got "${notice}"`
  );
  assert.match(
    notice,
    /manually/i,
    `the notice must name the manual-entry recovery, got "${notice}"`
  );

  await waitFor(() => this.lesseeAborts.length > 0, {
    timeoutMs: 30_000,
    intervalMs: 250,
    label: 'the Contracts surface’s saved-lessees request to reach the aborted route',
  });
  assert.ok(
    this.lesseeAborts.every(
      (url) => new URL(url).pathname.startsWith('/api/property-lessees')
    ),
    `the aborted requests must be the property-lessees route, saw: ${this.lesseeAborts.join(', ')}`
  );

  await contractsPage.expectFormVisible(page);
  const values = await contractsPage.formValues(page);
  assert.strictEqual(
    values.target,
    this.selectedContractTargetLabel,
    'the form must still hold the selected target after the lessees fetch failed'
  );
  assert.strictEqual(values.lessees.length, 1, 'the failed fetch must leave one blank Lessee row');
  assert.deepStrictEqual(
    values.lessees[0],
    { name: '', idType: '', idNumber: '' },
    'the failed fetch must not prefill any saved lessee'
  );
  const inputValues = await contractsPage.formInputValues(page);
  assertValuesAbsentFromForm(
    inputValues,
    savedLesseeDetails(this.savedLesseeForFailure),
    'unreachable saved-lessees prefill'
  );
  await contractsPage.restoreLesseesReachability(page);
});

Then('the landlord can still enter Lessee details manually', async function () {
  const page = requirePage(this);
  const manual = {
    name: 'Manual Contract Tenant',
    idType: 'National ID',
    idNumber: 'MANUAL-CONTRACT-0001',
  };
  this.contractDetails = defaultDetails({ lessees: [manual] });
  const initial = await contractsPage.formValues(page);
  this.contractDetails.contractAddress = initial.contractAddress;

  await contractsPage.fillLessor(page, this.contractDetails.lessor);
  await contractsPage.fillLessee(page, 0, manual);
  await contractsPage.fillTerm(page, {
    yearFrom: this.contractDetails.yearFrom,
    yearTo: this.contractDetails.yearTo,
    startMonth: this.contractDetails.startMonth,
    endMonth: this.contractDetails.endMonth,
    monthlyRentalAmount: this.contractDetails.monthlyRentalAmount,
  });
  await contractsPage.fillPercentages(page, {
    arrearsInterestPercent: this.contractDetails.arrearsInterestPercent,
    escalationPercent: this.contractDetails.escalationPercent,
    attorneyFeePercent: this.contractDetails.attorneyFeePercent,
  });

  const filled = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    filled.lessees,
    [manual],
    'manual Lessee entry must remain possible while the saved lessees notice shows'
  );
  await contractsPage.waitForNoFieldErrors(page);
  this.contractDownload = await contractsPage.clickDownloadAndCapture(page);
  assertPdfDownload(this.contractDownload, {
    expectedFilename: expectedContractFilename(
      this.contractDetails,
      this.contractProperty,
      null
    ),
  });
  const after = await contractsPage.formValues(page);
  assert.deepStrictEqual(
    after.lessees,
    [manual],
    'manual Lessee details must remain in the form after download'
  );

  const forbidden = [
    ...savedLesseeDetails(this.savedLesseeForFailure),
    manual.name,
    manual.idType,
    manual.idNumber,
  ];
  assertPrefillRequestsClean(this, forbidden);
  assertNoConsoleLesseeDetails(this, forbidden);
  assertNoContractPersistenceInBrowser(
    await contractsPage.storageSnapshot(page),
    forbidden
  );
  await contractsPage.restoreLesseesReachability(page);
});
