'use strict';

// Step definitions for pointer-affordances (tasks 3.1–3.2). Five scenarios
// fence the app-wide pointer contract: one representative enabled control
// per surface computes the pointer, a disabled control does not and does not
// activate, the ledger's reading cell and action cell stay on their own
// sides of the boundary, a tap on a coarse pointer leaves no latched hover,
// and keyboard focus keeps its ring.
//
// The assertions are intentionally not softened: the enabled-control and
// boundary scenarios fail while the shared pointer rule is absent, and the
// coarse-pointer scenario fails while the global link hover is ungated.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const { state, delay } = require('../support/harness');
const authState = require('../support/auth-state');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const ledgerView = require('../pages/ledger-view');
const pointer = require('../pages/pointer-affordances');

const WAIT_MS = 20_000;

// The row this scenario owns, created through the owner-scoped API. The
// register's trailing delete and the ledger's description cell exist only
// when a row does; the After hook deletes both by id.
async function seedPointerSurfaceRows(world, address) {
  const property = await world.postProbeProperty({ address });
  assert.ok(
    property.status === 201 && property.body && property.body.data && property.body.data.id,
    `arrangement failed: the probe property was not created (${property.status})`
  );

  const description = `Pointer contract entry ${Date.now()}`;
  const entry = await world.postProbeTransaction({
    propertyId: property.body.data.id,
    category: 'Rent',
    type: 'income',
    date: '2026-05-01',
    description,
    amount: 1000.5,
  });
  assert.ok(
    entry.status === 201 && entry.body && entry.body.data && entry.body.data.id,
    `arrangement failed: the probe ledger entry was not created (${entry.status})`
  );

  return { propertyName: property.body.data.name, description };
}

// --- A representative control on every surface shows the pointer ---

Given(
  'the app is open on Overview, Transactions, Properties, and the transaction form',
  async function () {
    const page = requirePage(this);
    this.pointerSurfaces = await seedPointerSurfaceRows(
      this,
      'Acceptance Probe Way Pointer Surfaces'
    );
    await shell.open(page);
  }
);

When('the enabled controls are inspected', async function () {
  const page = requirePage(this);
  this.pointerReadings = await pointer.inspectEnabledControls(page, {
    propertyName: this.pointerSurfaces.propertyName,
  });
});

Then(
  'the header actions, the filter reset, the register delete, the ledger sort header, the form radio label, the modal submit, the calendar day, the select option, the checkbox label, and the date-picker triggers all compute the pointer cursor',
  function () {
    const readings = this.pointerReadings || [];
    const byId = new Map(readings.map((reading) => [reading.id, reading]));

    const missing = pointer.REQUIRED_CONTROLS.filter((id) => !byId.has(id));
    assert.deepStrictEqual(
      missing,
      [],
      `the inspection must read every control the requirement names; it did not read: ${
        missing.join(', ') || '(none)'
      } (read: ${readings.map((reading) => reading.id).join(', ') || 'nothing'})`
    );

    const wrong = readings.filter((reading) => reading.cursor !== 'pointer');
    assert.deepStrictEqual(
      wrong.map(
        (reading) =>
          `${reading.surface} / ${reading.control} computed "${reading.cursor}"`
      ),
      [],
      'every enabled control must compute the pointer cursor; these did not:\n' +
        wrong
          .map(
            (reading) =>
              `  - ${reading.surface} / ${reading.control} computed "${reading.cursor}"`
          )
          .join('\n')
    );
  }
);

// --- A disabled control keeps the non-pointer cursor ---

Given('an enabled control is visible', async function () {
  const page = requirePage(this);
  await shell.open(page);
  // The header's primary control, whose action is visible: clicking it
  // opens the add-transaction sheet.
  this.pointerProbeControl = pointer.headerAddTransaction(page);
  await this.pointerProbeControl.waitFor({ state: 'visible', timeout: WAIT_MS });
  assert.ok(
    await this.pointerProbeControl.isEnabled(),
    'the arrangement needs an enabled control to disable'
  );
  this.pointerProbeActions = await pointer.addTransactionActions(page);
});

When('it is disabled and inspected', async function () {
  this.pointerDisabledProbe = await pointer.disableInDom(this.pointerProbeControl);
});

Then('it does not compute the pointer cursor', function () {
  assert.ok(
    this.pointerDisabledProbe && this.pointerDisabledProbe.disabled,
    'the inspection must have disabled the control it read'
  );
  assert.notStrictEqual(
    this.pointerDisabledProbe.cursor,
    'pointer',
    `a disabled control must not promise an action: it computed "${this.pointerDisabledProbe.cursor}"`
  );
});

Then('clicking it performs no action', async function () {
  const page = requirePage(this);
  let actionsAfterClick;
  try {
    await pointer.clickInDom(this.pointerProbeControl);
    await delay(500);
    actionsAfterClick = await pointer.addTransactionActions(page);
  } finally {
    // The probe restores the control it mutated, whatever the assertion says.
    const stillDisabled = await pointer.restoreInDom(this.pointerProbeControl);
    assert.strictEqual(
      stillDisabled,
      false,
      'the probe must restore the control it disabled'
    );
  }
  assert.strictEqual(
    actionsAfterClick,
    this.pointerProbeActions,
    'a disabled control must not activate: clicking it opened the add-transaction sheet'
  );
});

// --- A tap on a coarse pointer leaves no stuck hover ---

Given(
  'the app runs on a context whose primary pointer cannot hover',
  async function () {
    requirePage(this); // the named cause when the browser binary is missing
    // The per-scenario context cannot change its pointer capability, so
    // this scenario gets one of its own — the suite's extraContext pattern
    // (the After hook closes whatever is stashed there). It is signed in
    // from the run's cached storage state, with the ledger keys stripped
    // exactly as the per-scenario Before sweep does.
    const cached = authState.getStorageState({
      origin: state.webBaseUrl,
      identity: 'primary',
    });
    const storageState = cached
      ? ledgerView.clearLedgerStateFromStorageState(cached)
      : null;

    const context = await state.browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      ...(storageState ? { storageState } : {}),
    });
    const touchPage = await context.newPage();
    const previous = this.page;
    this.page = touchPage;
    this.extraContext = context;
    if (previous) await previous.close().catch(() => {});

    await shell.open(touchPage);
    assert.strictEqual(
      await pointer.primaryPointerCanHover(touchPage),
      false,
      'the touch context must not claim a hover-capable primary pointer: ' +
        'window.matchMedia("(hover: hover)").matches was true'
    );
  }
);

When('the operator taps a navigation link and returns', async function () {
  const page = requirePage(this);
  this.pointerTap = await pointer.tapNavigationLinkAndReturn(page, 'Transactions');
});

Then("the link's colour is its resting colour, not its hover colour", function () {
  assert.ok(this.pointerTap, 'the tap must have produced a reading');
  const { resting, hover, afterTap, afterReturn } = this.pointerTap;

  // The comparison is only meaningful if the two colours differ: resting
  // is --color-ink-soft, hover is --color-print (styles.css).
  assert.notStrictEqual(
    hover,
    resting,
    `the probe cannot tell resting from hover: both read "${resting}"`
  );
  assert.strictEqual(
    afterReturn,
    resting,
    'a tap on a coarse pointer must leave the link at its resting colour ' +
      `"${resting}"; it read "${afterReturn}" (hover colour "${hover}", ` +
      `immediately after the tap "${afterTap}")`
  );
});

// --- The description cell reads, the action cell acts ---

Given('the Transactions ledger is open', async function () {
  const page = requirePage(this);
  this.pointerRow = await seedPointerSurfaceRows(
    this,
    'Acceptance Probe Way Pointer Boundary'
  );
  await shell.open(page);
  await ledgerView.open(page);
  await ledgerView.expectTransactionVisible(page, this.pointerRow);
});

When(
  "the description cell and the row's trailing actions cell are inspected",
  async function () {
    const page = requirePage(this);
    this.pointerDescriptionCursor = await pointer.descriptionCellCursor(
      page,
      this.pointerRow.description
    );
    this.pointerActionCursor = await pointer.trailingDeleteCursor(
      page,
      this.pointerRow.description
    );
  }
);

Then('the description cell computes the default cursor', function () {
  assert.ok(
    ['default', 'auto'].includes(this.pointerDescriptionCursor),
    'the description cell is content, not a control: it must keep the ' +
      `reading cursor, but computed "${this.pointerDescriptionCursor}"`
  );
});

Then('the trailing delete control computes the pointer cursor', function () {
  assert.strictEqual(
    this.pointerActionCursor,
    'pointer',
    'the trailing cell of a ledger row is a control: its delete must ' +
      `compute the pointer cursor, but computed "${this.pointerActionCursor}"`
  );
});

// --- A keyboard-focused control keeps its focus ring ---

Given('the app is open', async function () {
  const page = requirePage(this);
  await shell.open(page);
});

When('the operator reaches a control by keyboard', async function () {
  const page = requirePage(this);
  this.pointerFocused = await pointer.focusControlByKeyboard(page);
});

Then('the control shows its focus-visible ring', function () {
  assert.ok(this.pointerFocused, 'the operator must have reached a control');
  assert.strictEqual(
    this.pointerFocused.focusVisible,
    true,
    `the keyboard-reached ${this.pointerFocused.tag} "${this.pointerFocused.name}" ` +
      'must match :focus-visible'
  );
  assert.ok(
    pointer.hasVisibleFocusRing(this.pointerFocused),
    `the keyboard-reached ${this.pointerFocused.tag} "${this.pointerFocused.name}" ` +
      'must paint a focus ring; ' +
      `outline ${this.pointerFocused.outlineStyle} ${this.pointerFocused.outlineWidth} ` +
      `${this.pointerFocused.outlineColor}, box-shadow ${this.pointerFocused.boxShadow}`
  );
});
