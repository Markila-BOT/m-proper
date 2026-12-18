'use strict';

// Page object for the Add Property modal flow: open it from the sidebar,
// fill the form, pick the type through the Radix select (a combobox trigger
// plus a portal listbox — never raw <select> semantics), and submit.
//
// The create form supports repeatable unit rows (each with optional nested
// account rows) and repeatable property-level account rows. This file knows
// their ids and labels; steps pass intent-level payloads.
//
// The steps are separate because one scenario (the revoked-session sign-out)
// submits a form that is expected to fail: it must not wait for the success
// path's dialog close. `submitProperty` is the full successful flow the other
// scenarios use.

const WAIT_MS = 20_000;

// The option labels the Radix select renders (web/src/lib/domain.ts).
const TYPE_LABELS = {
  residential: 'Residential',
  commercial: 'Commercial',
  lot: 'Lot',
};

async function open(page) {
  // The sidebar's "Add Property" button opens the modal (a Radix dialog).
  await page.getByRole('button', { name: 'Add Property' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 10_000 });
  return dialog;
}

function fillAccountFields(dialog, idPrefix, account) {
  // Every account field is a controlled input; fill only the keys supplied so
  // a scenario can exercise omitted optional fields as absent.
  const fields = [
    ['label', 'label'],
    ['provider', 'provider'],
    ['accountNumber', 'account-number'],
    ['meterNumber', 'meter-number'],
    ['notes', 'notes'],
  ];
  return (async () => {
    for (const [key, suffix] of fields) {
      if (account[key] === undefined || account[key] === null) continue;
      await dialog.locator(`#${idPrefix}-${suffix}`).fill(String(account[key]));
    }
  })();
}

async function fill(page, { name, address, type, units, accounts }) {
  const dialog = page.getByRole('dialog');
  await dialog.locator('#name').fill(name);
  await dialog.locator('#address').fill(address);

  if (Array.isArray(units)) {
    for (let unitIndex = 0; unitIndex < units.length; unitIndex += 1) {
      const unit = units[unitIndex];
      await dialog.getByRole('button', { name: 'Add Unit', exact: true }).click();
      await dialog.locator(`#create-unit-${unitIndex}-name`).fill(unit.name);

      const unitAccounts = Array.isArray(unit.accounts) ? unit.accounts : [];
      for (let accountIndex = 0; accountIndex < unitAccounts.length; accountIndex += 1) {
        await dialog
          .getByRole('button', {
            name: `Add account to unit ${unitIndex + 1}`,
            exact: true,
          })
          .click();
        await fillAccountFields(
          dialog,
          `create-unit-${unitIndex}-account-${accountIndex}`,
          unitAccounts[accountIndex]
        );
      }
    }
  } else if (typeof units === 'number' && Number.isInteger(units) && units > 0) {
    // Historic payloads carried a numeric count; the UI now has explicit rows.
    // Translate a count into rows so old fixtures stay meaningful.
    for (let unitIndex = 0; unitIndex < units; unitIndex += 1) {
      await dialog.getByRole('button', { name: 'Add Unit', exact: true }).click();
      await dialog.locator(`#create-unit-${unitIndex}-name`).fill(`Unit ${unitIndex + 1}`);
    }
  }

  if (Array.isArray(accounts)) {
    for (let accountIndex = 0; accountIndex < accounts.length; accountIndex += 1) {
      await dialog
        .getByRole('button', { name: 'Add property account', exact: true })
        .click();
      await fillAccountFields(
        dialog,
        `create-property-account-${accountIndex}`,
        accounts[accountIndex]
      );
    }
  }

  // Radix select: click the combobox trigger, then the option in the
  // portal-rendered listbox.
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: TYPE_LABELS[type] }).click();
}

// Click the submit control and return without judging the outcome.
async function submit(page) {
  await page.getByRole('dialog').getByRole('button', { name: 'Create Property' }).click();
}

async function waitForClose(page) {
  await page.getByRole('dialog').waitFor({ state: 'detached', timeout: WAIT_MS });
}

// The full successful flow: on success the modal closes and the property list
// refetches.
async function submitProperty(page, payload) {
  await open(page);
  await fill(page, payload);
  await submit(page);
  await waitForClose(page);
}

module.exports = {
  WAIT_MS,
  TYPE_LABELS,
  open,
  fill,
  submit,
  waitForClose,
  submitProperty,
};
