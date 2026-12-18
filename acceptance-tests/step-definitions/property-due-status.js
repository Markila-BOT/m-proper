'use strict';

// Step definitions for the property-due-status change: the Properties
// register's Due column, derived from the signed-in owner's payment reminders
// and the browser's local calendar day.
//
// Every arrangement writes real rows as the landlord who holds them — owned
// probe properties, owned labels, and generating reminders through the
// authenticated API — and records them on the World so the After hook deletes
// reminders and labels first and the property cascade takes the occurrences.
// Relative dates are computed from the browser's local today, never a fixed
// REMINDER_TODAY, so the scenarios keep their meaning as the calendar moves.
//
// The shared "Given landlord A owns a reminder for their property" lives in
// payment-reminders.js and is reused, not redefined. The owner-isolation
// scenario arranges B's own property/reminder in its When step and opens B's
// register in B's own browser context.

const assert = require('node:assert/strict');
const { Given, When, Then } = require('@cucumber/cucumber');

const { state, waitFor, delay } = require('../support/harness');
const { requirePage } = require('../pages/browser');
const shell = require('../pages/app-shell');
const propertiesView = require('../pages/properties-view');
const remindersPage = require('../pages/reminders');
const authState = require('../support/auth-state');
const {
  assertEnvelope,
  assertPaymentLabelRow,
  assertPaymentReminderRow,
} = require('../support/api-shapes');
const {
  listedReminders,
  reminderDetail,
  updateOccurrence,
  arrangeOwnedProperty,
  arrangePaymentLabel,
  arrangeReminder,
  shiftMonths,
} = require('../support/payment-fixtures');

const WAIT_MS = 20_000;

// ---------------------------------------------------------------------------
// Local-calendar helpers (the browser's own day, never a UTC instant)
// ---------------------------------------------------------------------------

function pad(value) {
  return String(value).padStart(2, '0');
}

async function browserToday(world) {
  return remindersPage.localToday(requirePage(world));
}

function addCalendarDays(dateString, delta) {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// The first occurrence of `dayOfMonth` on or after `today` (today itself when
// the day matches), clamped to a real calendar day.
function upcomingDateForDay(today, dayOfMonth) {
  const [year, month, day] = today.split('-').map(Number);
  if (day <= dayOfMonth) {
    return `${year}-${pad(month)}-${pad(Math.min(dayOfMonth, daysInMonth(year, month)))}`;
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${pad(nextMonth)}-${pad(Math.min(dayOfMonth, daysInMonth(nextYear, nextMonth)))}`;
}

function ordinalDay(day) {
  const mod100 = day % 100;
  const suffix =
    mod100 >= 11 && mod100 <= 13
      ? 'th'
      : day % 10 === 1
        ? 'st'
        : day % 10 === 2
          ? 'nd'
          : day % 10 === 3
            ? 'rd'
            : 'th';
  return `${day}${suffix}`;
}

// ---------------------------------------------------------------------------
// Readers and assertions
// ---------------------------------------------------------------------------

async function waitForDueReading(page, name, predicate, label, timeoutMs = WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      const reading = await propertiesView.dueReading(page, name, { timeout: 1000 });
      last = reading;
      if (predicate(reading)) return reading;
    } catch (error) {
      last = { error: error.message };
    }
    await delay(150);
  }
  throw new Error(
    `${label} was not shown within ${Math.round(timeoutMs / 1000)}s; ` +
      `saw ${JSON.stringify(last)}`
  );
}

async function waitForReadings(page, predicate, label, timeoutMs = WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  let last = [];
  while (Date.now() < deadline) {
    try {
      const readings = await propertiesView.dueReadings(page);
      last = readings;
      if (await predicate(readings)) return readings;
    } catch (error) {
      last = [{ error: error.message }];
    }
    await delay(150);
  }
  throw new Error(
    `${label} was not shown within ${Math.round(timeoutMs / 1000)}s; ` +
      `saw ${JSON.stringify(last)}`
  );
}

function assertShowsDay(reading, day, label) {
  const ordinal = ordinalDay(day);
  const pattern = new RegExp(`\\b${ordinal}\\b`, 'i');
  assert.match(
    reading.text,
    pattern,
    `${label}: the visible due reading must show ${ordinal} (saw "${reading.text}")`
  );
  assert.match(
    reading.accessibleLabel,
    pattern,
    `${label}: the due reading's accessible name must show ${ordinal} (saw "${reading.accessibleLabel}")`
  );
}

function assertNamesReminder(reading, name, label) {
  assert.ok(
    reading.text.includes(name),
    `${label}: the visible due reading must name "${name}" (saw "${reading.text}")`
  );
  assert.ok(
    reading.accessibleLabel.includes(name),
    `${label}: the due reading's accessible name must name "${name}" (saw "${reading.accessibleLabel}")`
  );
}

function assertNotDelayed(reading, label) {
  assert.doesNotMatch(
    reading.text,
    /\bDelayed\b/i,
    `${label}: the visible due reading must not say Delayed (saw "${reading.text}")`
  );
  assert.doesNotMatch(
    reading.accessibleLabel,
    /\bDelayed\b/i,
    `${label}: the accessible name must not say Delayed (saw "${reading.accessibleLabel}")`
  );
  assert.strictEqual(
    reading.iconCount,
    0,
    `${label}: a non-delayed due reading must not carry an alert icon (saw ${reading.iconCount})`
  );
}

function assertPastDueCount(reading, count, label) {
  const singular = count === 1 ? 'reminder' : 'reminders';
  assert.match(
    reading.accessibleLabel,
    new RegExp(`\\b${count}\\s+(?:payment\\s+)?${singular}\\s+past due\\b`, 'i'),
    `${label}: the accessible name must announce ${count} ${singular} past due ` +
      `(saw "${reading.accessibleLabel}")`
  );
  assert.match(
    reading.text,
    new RegExp(`\\b${count}\\s+missed\\b`, 'i'),
    `${label}: the visible line must show ${count} missed (saw "${reading.text}")`
  );
}

function assertNotUnavailableOrLoading(reading, label) {
  assert.doesNotMatch(
    reading.accessibleLabel,
    /due dates unavailable/i,
    `${label}: the due reading must not claim unavailable (saw "${reading.accessibleLabel}")`
  );
  assert.doesNotMatch(
    reading.accessibleLabel,
    /loading due dates/i,
    `${label}: the due reading must not still be loading (saw "${reading.accessibleLabel}")`
  );
}

function assertNoEmptyMark(reading, label) {
  assert.doesNotMatch(
    reading.text,
    /^[—–-]$/u,
    `${label}: the due reading must not show the empty mark (saw "${reading.text}")`
  );
  assert.doesNotMatch(
    reading.accessibleLabel,
    /\bNo\s+(?:payment\s+)?reminders?\b/i,
    `${label}: the due reading must not be named as having no reminders ` +
      `(saw "${reading.accessibleLabel}")`
  );
  assert.doesNotMatch(
    reading.accessibleLabel,
    /\bNo\s+pending\s+payment\s+due\b/i,
    `${label}: the due reading must not be named as having nothing pending ` +
      `(saw "${reading.accessibleLabel}")`
  );
}

async function arrangeOwnerBReminder(world, today) {
  const subject = await world.seededSubject('second');
  const property = await arrangeOwnedProperty(world, {
    identity: 'second',
    address: 'Acceptance Probe Way Due Owner B',
  });
  const labelResponse = await world.postProbePaymentLabel(
    { category: 'Property Taxes' },
    subject
  );
  const labelBody = assertEnvelope(labelResponse, { status: 201, success: true });
  const label = assertPaymentLabelRow(labelBody.data, {
    label: 'owner B arranged payment label',
  });

  const startDate = upcomingDateForDay(today, 22);
  const reminderResponse = await world.postProbePaymentReminder(
    {
      propertyId: property.id,
      labelId: label.id,
      frequency: 'monthly',
      startDate,
      dueDay: 22,
      defaultAmount: 4500,
      today,
    },
    subject
  );
  const reminderBody = assertEnvelope(reminderResponse, { status: 201, success: true });
  const reminder = assertPaymentReminderRow(reminderBody.data, {
    label: 'owner B arranged reminder',
  });
  assert.strictEqual(
    reminder.nextDueDate,
    startDate,
    `owner B's reminder must hang its next due date at ${startDate} (got ${reminder.nextDueDate})`
  );
  return { property, label, reminder, startDate };
}

// ---------------------------------------------------------------------------
// Rule: The register shows each property's nearest due day
// ---------------------------------------------------------------------------

Given(
  'a signed-in landlord owns a property with a monthly payment reminder labelled "Rent" due on the 15th',
  async function () {
    const today = await browserToday(this);
    const startDate = upcomingDateForDay(today, 15);
    const property = await arrangeOwnedProperty(this, {
      address: 'Acceptance Probe Way Due Upcoming',
    });
    const label = await arrangePaymentLabel(this, {
      name: 'Rent',
      category: 'Rental Income',
    });
    const reminder = await arrangeReminder(this, {
      property,
      label,
      frequency: 'monthly',
      startDate,
      dueDay: 15,
      today,
    });
    assert.strictEqual(
      reminder.nextDueDate,
      startDate,
      `the arranged reminder's next pending date must be ${startDate} (got ${reminder.nextDueDate})`
    );
    this.dueProperty = property;
    this.dueLabel = label;
    this.dueReminder = reminder;
    this.dueToday = today;
    this.dueExpectedDay = 15;
  }
);

Given('a signed-in landlord owns a property with no payment reminders', async function () {
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due No Reminders',
  });
  // Arrangement proof: the new property really holds no reminder.
  const rows = listedReminders(
    await this.fetchPaymentRemindersListQuiet(),
    'the reminder list'
  );
  assert.ok(
    !rows.some((row) => row.propertyId === property.id),
    `the arranged property ${property.id} must have no payment reminders`
  );
  this.dueProperty = property;
});

When('the landlord opens the Properties register', async function () {
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
});

Then("that property's line shows the 15th as its due day", async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  assert.strictEqual(
    this.dueExpectedDay,
    15,
    `the scenario arranges a reminder due on the 15th (saw ${this.dueExpectedDay})`
  );
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /\b15th\b/i.test(candidate.accessibleLabel) &&
      /\b15th\b/i.test(candidate.text) &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the property’s 15th due reading'
  );
  assertShowsDay(reading, 15, 'the property with the Rent reminder');
});

Then('the line names "Rent" as the reminder', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      candidate.accessibleLabel.includes('Rent') &&
      candidate.text.includes('Rent') &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the property’s due reading to name Rent'
  );
  assertNamesReminder(reading, 'Rent', 'the property with the Rent reminder');
});

Then("that property's line shows an empty due mark", async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /^[—–-]$/u.test(candidate.text) &&
      /no\s+(?:payment\s+)?reminders?/i.test(candidate.accessibleLabel),
    'the property’s empty due mark'
  );
  assert.match(
    reading.text,
    /^[—–-]$/u,
    `a property with no reminders must show the empty mark (saw "${reading.text}")`
  );
  assert.match(
    reading.accessibleLabel,
    /no\s+(?:payment\s+)?reminders?/i,
    `the empty mark must be named as no payment reminders (saw "${reading.accessibleLabel}")`
  );
});

Then('no due day is invented', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /^[—–-]$/u.test(candidate.text) &&
      /no\s+(?:payment\s+)?reminders?/i.test(candidate.accessibleLabel),
    'the property’s empty due mark'
  );
  for (const [where, value] of [
    ['visible due reading', reading.text],
    ['due reading accessible name', reading.accessibleLabel],
  ]) {
    assert.doesNotMatch(
      value,
      /\b\d{1,2}(?:st|nd|rd|th)\b/i,
      `${where} must not invent a day of the month (saw "${value}")`
    );
    assert.doesNotMatch(
      value,
      /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/i,
      `${where} must not invent a calendar date (saw "${value}")`
    );
    assert.doesNotMatch(
      value,
      /\b\d{4}-\d{2}-\d{2}\b/,
      `${where} must not invent a calendar date (saw "${value}")`
    );
  }
});

// --- Another owner's reminder never appears ---

When('landlord B opens the Properties register', async function () {
  assert.ok(
    this.reminderOfA && this.reminderProperty && this.reminderLabel,
    'the shared Given must have arranged landlord A’s reminder and property'
  );
  const today = await browserToday(this);
  const arranged = await arrangeOwnerBReminder(this, today);
  this.ownerBProperty = arranged.property;
  this.ownerBLabel = arranged.label;
  this.ownerBReminder = arranged.reminder;
  this.ownerBToday = today;

  const context = await authState.newContextForIdentity(state.browser, {
    origin: state.webBaseUrl,
    identity: 'second',
  });
  this.extraContext = context;
  const page = await context.newPage();
  this.ownerBPage = page;
  await shell.open(page);
  await propertiesView.open(page);
});

Then("B's property lines show only B's reminders", async function () {
  assert.ok(this.ownerBPage, 'the When must have opened landlord B’s register');
  assert.ok(this.ownerBProperty && this.ownerBLabel, 'the When must have arranged B’s reminder');
  const page = this.ownerBPage;

  const reading = await waitForDueReading(
    page,
    this.ownerBProperty.name,
    (candidate) =>
      candidate.accessibleLabel.includes(this.ownerBLabel.name) &&
      /\b22nd\b/i.test(candidate.accessibleLabel) &&
      /\b22nd\b/i.test(candidate.text) &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'landlord B’s own due reading'
  );
  assertShowsDay(reading, 22, "landlord B's property");
  assertNamesReminder(reading, this.ownerBLabel.name, "landlord B's property");

  // A's property is not on B's register at all, and no line on B's register
  // names A's reminder label.
  await propertiesView.expectPropertyAbsent(page, this.reminderProperty.name);
  const names = await propertiesView.propertyNames(page);
  assert.ok(
    !names.includes(this.reminderProperty.name),
    `landlord B’s register must not list landlord A’s property "${this.reminderProperty.name}"`
  );
  const readings = await propertiesView.dueReadings(page);
  for (const candidate of readings) {
    assert.ok(
      !candidate.accessibleLabel.includes(this.reminderLabel.name),
      `landlord B’s due reading for "${candidate.propertyName}" must not name A’s reminder ` +
        `"${this.reminderLabel.name}" (saw "${candidate.accessibleLabel}")`
    );
    assert.ok(
      !candidate.text.includes(this.reminderLabel.name),
      `landlord B’s visible due reading for "${candidate.propertyName}" must not name A’s ` +
        `reminder "${this.reminderLabel.name}" (saw "${candidate.text}")`
    );
  }

  // And B's own API list holds B's reminder without A's.
  const subjectB = await this.seededSubject('second');
  const bReminders = listedReminders(
    await this.fetchPaymentRemindersListQuiet(subjectB),
    'landlord B’s payment reminders'
  );
  assert.ok(
    !bReminders.some((row) => row.id === this.reminderOfA.id),
    `landlord B’s reminder list must not contain A’s reminder ${this.reminderOfA.id}`
  );
  assert.ok(
    bReminders.some((row) => row.id === this.ownerBReminder.id),
    `landlord B’s reminder list must contain B’s reminder ${this.ownerBReminder.id}`
  );
});

Then("A's reminder day is absent", async function () {
  assert.ok(this.ownerBPage, 'the When must have opened landlord B’s register');
  assert.ok(this.reminderOfA, 'the shared Given must have arranged landlord A’s reminder');
  const page = this.ownerBPage;
  const aDueDay = Number(String(this.reminderOfA.nextDueDate).split('-')[2]);
  assert.ok(
    Number.isInteger(aDueDay) && aDueDay >= 1 && aDueDay <= 31,
    `A’s arranged reminder must carry a next due date (got ${this.reminderOfA.nextDueDate})`
  );
  const aOrdinal = ordinalDay(aDueDay);

  const reading = await waitForDueReading(
    page,
    this.ownerBProperty.name,
    (candidate) =>
      /\b22nd\b/i.test(candidate.accessibleLabel) &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'landlord B’s due reading'
  );
  assert.doesNotMatch(
    reading.text,
    new RegExp(`\\b${aOrdinal}\\b`, 'i'),
    `B’s own property line must not show A’s reminder day ${aOrdinal} (saw "${reading.text}")`
  );
  assert.doesNotMatch(
    reading.accessibleLabel,
    new RegExp(`\\b${aOrdinal}\\b`, 'i'),
    `B’s own property line’s accessible name must not show A’s reminder day ${aOrdinal} ` +
      `(saw "${reading.accessibleLabel}")`
  );

  const readings = await propertiesView.dueReadings(page);
  for (const candidate of readings) {
    assert.ok(
      !candidate.accessibleLabel.includes(this.reminderLabel.name),
      `no due reading on B’s register may name A’s reminder ` +
        `(saw "${candidate.accessibleLabel}")`
    );
    assert.ok(
      !candidate.text.includes(this.reminderLabel.name),
      `no visible due reading on B’s register may name A’s reminder (saw "${candidate.text}")`
    );
  }
  const names = await propertiesView.propertyNames(page);
  assert.ok(
    !names.includes(this.reminderProperty.name),
    `A’s property line must be absent from B’s register (saw ${names.join(', ')})`
  );
});

// ---------------------------------------------------------------------------
// Rule: A missed payment marks the property Delayed
// ---------------------------------------------------------------------------

Given('a property has a pending reminder that was due before today', async function () {
  const today = await browserToday(this);
  const yesterday = addCalendarDays(today, -1);
  const dueDay = Number(yesterday.slice(8, 10));
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Past',
  });
  const label = await arrangePaymentLabel(this);
  const reminder = await arrangeReminder(this, {
    property,
    label,
    frequency: 'one_off',
    startDate: yesterday,
    dueDay,
    today,
  });
  assert.strictEqual(
    reminder.nextDueDate,
    yesterday,
    `the arranged reminder must be pending for ${yesterday} (got ${reminder.nextDueDate})`
  );
  this.dueProperty = property;
  this.dueLabel = label;
  this.dueReminder = reminder;
  this.dueToday = today;
  this.duePastDate = yesterday;
  this.dueExpectedDay = dueDay;
  this.dueOverdueCount = 1;
});

Then('that property\'s line shows the alert icon and "Delayed"', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /\bDelayed\b/i.test(candidate.accessibleLabel) &&
      candidate.iconCount > 0 &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the past-due property’s Delayed reading'
  );
  assert.match(
    reading.text,
    /\bDelayed\b/i,
    `the visible line must say Delayed (saw "${reading.text}")`
  );
  assert.match(
    reading.accessibleLabel,
    /\bDelayed\b/i,
    `the accessible name must say Delayed (saw "${reading.accessibleLabel}")`
  );
  assert.ok(
    reading.iconCount > 0,
    'the Delayed line must show the alert icon (saw no icon)'
  );
});

Then('the line shows how many of its reminders are past due', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const count = this.dueOverdueCount || 1;
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) => /past due/i.test(candidate.accessibleLabel),
    'the past-due count on the property’s line'
  );
  assertPastDueCount(reading, count, 'the property with a past-due reminder');
});

Given('a property has a pending reminder due today', async function () {
  const today = await browserToday(this);
  const dueDay = Number(today.slice(8, 10));
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Today',
  });
  const label = await arrangePaymentLabel(this);
  const reminder = await arrangeReminder(this, {
    property,
    label,
    frequency: 'one_off',
    startDate: today,
    dueDay,
    today,
  });
  assert.strictEqual(
    reminder.nextDueDate,
    today,
    `the arranged reminder must be pending for today ${today} (got ${reminder.nextDueDate})`
  );
  this.dueProperty = property;
  this.dueLabel = label;
  this.dueReminder = reminder;
  this.dueToday = today;
  this.dueExpectedDay = dueDay;
});

Then("that property's line shows today's day of the month", async function () {
  assert.ok(this.dueProperty && this.dueToday, 'the Given must have arranged the reminder due today');
  const day = Number(this.dueToday.slice(8, 10));
  const ordinal = ordinalDay(day);
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      new RegExp(`\\b${ordinal}\\b`, 'i').test(candidate.accessibleLabel) &&
      new RegExp(`\\b${ordinal}\\b`, 'i').test(candidate.text) &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    `the property’s due reading for today’s ${ordinal}`
  );
  assertShowsDay(reading, day, 'the property with a reminder due today');
});

Then('it does not show the delayed mark', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) => !/loading due dates/i.test(candidate.accessibleLabel),
    'the due-today property’s reading'
  );
  assertNotUnavailableOrLoading(reading, 'the property with a reminder due today');
  assertNotDelayed(reading, 'the property with a reminder due today');
});

Given("a property's reminder occurrence is paid", async function () {
  const today = await browserToday(this);
  const upcoming = upcomingDateForDay(today, 15);
  const pastDue = shiftMonths(upcoming, -1);
  assert.ok(
    pastDue < today,
    `the arrangement needs a past due date before ${today} (got ${pastDue})`
  );

  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Paid Occurrence',
  });
  const label = await arrangePaymentLabel(this);
  const reminder = await arrangeReminder(this, {
    property,
    label,
    frequency: 'monthly',
    startDate: pastDue,
    dueDay: 15,
    today,
  });

  const detail = reminderDetail(
    await this.fetchPaymentReminderQuiet(reminder.id, {}, { today }),
    'the arranged reminder'
  );
  const pastOccurrence = detail.occurrences.find(
    (occurrence) => occurrence.dueDate === pastDue && occurrence.status === 'pending'
  );
  assert.ok(
    pastOccurrence,
    `the arrangement must materialize the pending ${pastDue} occurrence ` +
      `(got ${detail.occurrences.map((row) => `${row.dueDate}:${row.status}`).slice(0, 6).join(', ')}…)`
  );
  const paid = await updateOccurrence(
    this,
    pastOccurrence.id,
    {
      status: 'paid',
      paidAmount: pastOccurrence.expectedAmount,
      paidDate: pastOccurrence.dueDate,
    },
    `marking the ${pastOccurrence.dueDate} occurrence paid`
  );
  assert.strictEqual(
    paid.body.data.status,
    'paid',
    'the arrangement must leave the past occurrence paid'
  );

  const after = reminderDetail(
    await this.fetchPaymentReminderQuiet(reminder.id, {}, { today }),
    'the reminder after the payment'
  );
  assert.strictEqual(
    after.nextDueDate,
    upcoming,
    `after paying ${pastDue}, the next pending due must be ${upcoming} (got ${after.nextDueDate})`
  );
  this.dueProperty = property;
  this.dueLabel = label;
  this.dueReminder = reminder;
  this.dueToday = today;
  this.duePaidOccurrence = pastOccurrence;
  this.dueUpcomingDate = upcoming;
  this.dueExpectedDay = Number(upcoming.slice(8, 10));
});

Then('that property\'s line does not mark the reminder delayed', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      !/loading due dates/i.test(candidate.accessibleLabel) &&
      !/due dates unavailable/i.test(candidate.accessibleLabel),
    'the property’s due reading after its past occurrence was paid'
  );
  assertNotUnavailableOrLoading(reading, 'the property with a paid occurrence');
  assertNotDelayed(reading, 'the property with a paid occurrence');
  // The remaining pending occurrence is still shown honestly.
  assertShowsDay(
    reading,
    this.dueExpectedDay,
    'the property with a paid occurrence'
  );
  assertNamesReminder(reading, this.dueLabel.name, 'the property with a paid occurrence');
});

// ---------------------------------------------------------------------------
// Rule: Multiple reminders summarize to the nearest due and the delay count
// ---------------------------------------------------------------------------

Given(
  'a property has a "Rent" reminder due on the 5th and a "Realty Tax" reminder due on the 20th',
  async function () {
    const today = await browserToday(this);
    const fifth = upcomingDateForDay(today, 5);
    const twentieth = `${fifth.slice(0, 7)}-20`;
    assert.ok(
      fifth >= today && twentieth > fifth,
      `the arrangement must place the 5th at ${fifth} and the 20th later at ${twentieth} ` +
        `relative to today ${today}`
    );

    const property = await arrangeOwnedProperty(this, {
      address: 'Acceptance Probe Way Due Multiple',
    });
    const rentLabel = await arrangePaymentLabel(this, {
      name: 'Rent',
      category: 'Rental Income',
    });
    const taxLabel = await arrangePaymentLabel(this, {
      name: 'Realty Tax',
      category: 'Property Taxes',
    });
    const rentReminder = await arrangeReminder(this, {
      property,
      label: rentLabel,
      frequency: 'monthly',
      startDate: fifth,
      dueDay: 5,
      today,
    });
    const taxReminder = await arrangeReminder(this, {
      property,
      label: taxLabel,
      frequency: 'monthly',
      startDate: twentieth,
      dueDay: 20,
      today,
    });
    assert.strictEqual(
      rentReminder.nextDueDate,
      fifth,
      `the Rent reminder must be pending for the 5th (${fifth}), got ${rentReminder.nextDueDate}`
    );
    assert.strictEqual(
      taxReminder.nextDueDate,
      twentieth,
      `the Realty Tax reminder must be pending for the 20th (${twentieth}), ` +
        `got ${taxReminder.nextDueDate}`
    );
    this.dueProperty = property;
    this.dueRentLabel = rentLabel;
    this.dueTaxLabel = taxLabel;
    this.dueReminders = [rentReminder, taxReminder];
    this.dueToday = today;
    this.dueExpectedDay = 5;
  }
);

Then('the property line shows the 5th as its nearest due day', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /\b5th\b/i.test(candidate.accessibleLabel) &&
      /\b5th\b/i.test(candidate.text) &&
      candidate.accessibleLabel.includes('Rent') &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the property’s nearest due reading (the 5th)'
  );
  assertShowsDay(reading, 5, 'the property with two reminders');
  assertNamesReminder(reading, 'Rent', 'the property with two reminders');
});

Then('the line does not list both due days', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /\b5th\b/i.test(candidate.accessibleLabel) &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the property’s nearest due reading'
  );
  for (const [where, value] of [
    ['visible due reading', reading.text],
    ['due reading accessible name', reading.accessibleLabel],
  ]) {
    assert.doesNotMatch(
      value,
      /\b20th\b/i,
      `${where} must not list the other reminder’s 20th (saw "${value}")`
    );
    assert.ok(
      !value.includes('Realty Tax'),
      `${where} must not list the other reminder "Realty Tax" (saw "${value}")`
    );
  }
});

Given('a property has two reminders whose pending due dates are before today', async function () {
  const today = await browserToday(this);
  const earlier = addCalendarDays(today, -2);
  const later = addCalendarDays(today, -1);
  assert.ok(
    earlier < today && later < today,
    `both reminders must be pending before today ${today} (got ${earlier}, ${later})`
  );

  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Two Missed',
  });
  const firstLabel = await arrangePaymentLabel(this);
  const secondLabel = await arrangePaymentLabel(this);
  const firstReminder = await arrangeReminder(this, {
    property,
    label: firstLabel,
    frequency: 'one_off',
    startDate: earlier,
    dueDay: Number(earlier.slice(8, 10)),
    today,
  });
  const secondReminder = await arrangeReminder(this, {
    property,
    label: secondLabel,
    frequency: 'one_off',
    startDate: later,
    dueDay: Number(later.slice(8, 10)),
    today,
  });
  assert.strictEqual(firstReminder.nextDueDate, earlier, 'the first reminder must be pending');
  assert.strictEqual(secondReminder.nextDueDate, later, 'the second reminder must be pending');
  this.dueProperty = property;
  this.dueLabels = [firstLabel, secondLabel];
  this.dueReminders = [firstReminder, secondReminder];
  this.dueToday = today;
  this.dueExpectedDay = Number(earlier.slice(8, 10));
  this.dueOverdueCount = 2;
});

Then('the property line is marked Delayed', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) =>
      /\bDelayed\b/i.test(candidate.accessibleLabel) &&
      candidate.iconCount > 0 &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the two-missed property’s Delayed reading'
  );
  assert.match(
    reading.text,
    /\bDelayed\b/i,
    `the visible line must say Delayed (saw "${reading.text}")`
  );
  assert.match(
    reading.accessibleLabel,
    /\bDelayed\b/i,
    `the accessible name must say Delayed (saw "${reading.accessibleLabel}")`
  );
  assert.ok(reading.iconCount > 0, 'the Delayed line must carry the alert icon');
});

Then('the line says two reminders are past due', async function () {
  assert.ok(this.dueProperty, 'the Given must have arranged the property');
  const page = requirePage(this);
  const reading = await waitForDueReading(
    page,
    this.dueProperty.name,
    (candidate) => /past due/i.test(candidate.accessibleLabel),
    'the two-reminders-past-due count on the property’s line'
  );
  assertPastDueCount(reading, 2, 'the property with two past-due reminders');
});

// ---------------------------------------------------------------------------
// Rule: The due reading is honest while loading or unavailable
// ---------------------------------------------------------------------------

Given('the payment reminders API is unreachable', async function () {
  const page = requirePage(this);
  const today = await remindersPage.localToday(page);
  const yesterday = addCalendarDays(today, -1);
  const withReminder = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Unreachable Reminder',
  });
  const label = await arrangePaymentLabel(this);
  await arrangeReminder(this, {
    property: withReminder,
    label,
    frequency: 'one_off',
    startDate: yesterday,
    dueDay: Number(yesterday.slice(8, 10)),
    today,
  });
  const noReminder = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Unreachable Empty',
  });
  this.dueProperties = [withReminder, noReminder];
  this.dueToday = today;
  this.reminderAborts = [];
  await remindersPage.breakRemindersReachability(page, (url) => this.reminderAborts.push(url));
});

Then("each property's due reading says due dates are unavailable", async function () {
  const page = requirePage(this);
  assert.ok(this.dueProperties && this.dueProperties.length > 0, 'the Given must arrange properties');
  await waitFor(() => this.reminderAborts.length > 0, {
    timeoutMs: 30_000,
    intervalMs: 200,
    label: 'the Properties register’s reminders request to reach the aborted route',
  });
  const readings = await waitForReadings(
    page,
    (rows) => {
      if (rows.length < this.dueProperties.length) return false;
      return this.dueProperties.every((property) => {
        const reading = rows.find((row) => row.propertyName === property.name);
        return (
          reading &&
          /due dates unavailable/i.test(reading.accessibleLabel) &&
          /due dates unavailable/i.test(reading.text)
        );
      });
    },
    'every property’s due reading to say due dates are unavailable'
  );

  for (const property of this.dueProperties) {
    assert.ok(
      readings.some((reading) => reading.propertyName === property.name),
      `the register must show the arranged property "${property.name}"`
    );
  }
  for (const reading of readings) {
    assert.match(
      reading.accessibleLabel,
      /due dates unavailable/i,
      `the accessible due reading for "${reading.propertyName}" must say due dates are unavailable ` +
        `(saw "${reading.accessibleLabel}")`
    );
    assert.match(
      reading.text,
      /due dates unavailable/i,
      `the visible due reading for "${reading.propertyName}" must say due dates are unavailable ` +
        `(saw "${reading.text}")`
    );
  }
  for (const url of this.reminderAborts) {
    assert.ok(
      new URL(url).pathname.startsWith('/api/payment-reminders'),
      `only the payment reminders route may be aborted (saw ${url})`
    );
  }
});

Then('no property is marked Delayed from an unknown schedule', async function () {
  const page = requirePage(this);
  const readings = await waitForReadings(
    page,
    (rows) =>
      rows.length >= (this.dueProperties || []).length &&
      (this.dueProperties || []).every((property) => {
        const reading = rows.find((row) => row.propertyName === property.name);
        return reading && /due dates unavailable/i.test(reading.accessibleLabel);
      }),
    'every property’s unavailable due reading'
  );
  for (const reading of readings) {
    assert.doesNotMatch(
      reading.text,
      /\bDelayed\b/i,
      `the visible due reading for "${reading.propertyName}" must not claim Delayed ` +
        `from an unknown schedule (saw "${reading.text}")`
    );
    assert.doesNotMatch(
      reading.accessibleLabel,
      /\bDelayed\b/i,
      `the accessible due reading for "${reading.propertyName}" must not claim Delayed ` +
        `from an unknown schedule (saw "${reading.accessibleLabel}")`
    );
    assert.strictEqual(
      reading.iconCount,
      0,
      `the unavailable due reading for "${reading.propertyName}" must not carry the alert icon`
    );
  }
});

Then('no property is shown as having no reminders', async function () {
  const page = requirePage(this);
  try {
    const readings = await waitForReadings(
      page,
      (rows) =>
        rows.length >= (this.dueProperties || []).length &&
        (this.dueProperties || []).every((property) => {
          const reading = rows.find((row) => row.propertyName === property.name);
          return reading && /due dates unavailable/i.test(reading.accessibleLabel);
        }),
      'every property’s unavailable due reading'
    );
    for (const reading of readings) {
      assertNoEmptyMark(reading, `the unavailable due reading for "${reading.propertyName}"`);
      assert.doesNotMatch(
        reading.text,
        /\bno\s+(?:payment\s+)?reminders?\b/i,
        `the visible due reading for "${reading.propertyName}" must not claim no reminders ` +
          `(saw "${reading.text}")`
      );
      assert.doesNotMatch(
        reading.accessibleLabel,
        /\bno\s+pending\s+payment\s+due\b/i,
        `the accessible due reading for "${reading.propertyName}" must not claim nothing pending ` +
          `(saw "${reading.accessibleLabel}")`
      );
    }
  } finally {
    await remindersPage.restoreRemindersReachability(page).catch(() => {});
  }
});

Given('the payment reminders are still loading', async function () {
  const page = requirePage(this);
  const today = await remindersPage.localToday(page);
  const yesterday = addCalendarDays(today, -1);
  const emptyProperty = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Loading Empty',
  });
  const delayedProperty = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Loading Past',
  });
  const label = await arrangePaymentLabel(this);
  await arrangeReminder(this, {
    property: delayedProperty,
    label,
    frequency: 'one_off',
    startDate: yesterday,
    dueDay: Number(yesterday.slice(8, 10)),
    today,
  });
  this.loadingProperties = [emptyProperty, delayedProperty];
  this.loadingEmptyProperty = emptyProperty;
  this.loadingDelayedProperty = delayedProperty;
  this.dueToday = today;
  this.reminderHeldUrls = [];
  this.releaseReminderLoading = await propertiesView.holdRemindersReachability(page, (url) =>
    this.reminderHeldUrls.push(url)
  );
});

Then('the due reading shows its loading state', async function () {
  assert.ok(
    this.loadingProperties && this.loadingProperties.length > 0,
    'the Given must have arranged the properties whose due reading is loading'
  );
  const page = requirePage(this);
  const readings = await waitForReadings(
    page,
    (rows) => {
      if (rows.length < this.loadingProperties.length) return false;
      return this.loadingProperties.every((property) => {
        const reading = rows.find((row) => row.propertyName === property.name);
        return (
          reading &&
          /loading due dates/i.test(reading.accessibleLabel) &&
          /loading due dates/i.test(reading.text)
        );
      });
    },
    'every arranged property’s due reading to show loading due dates'
  );
  await waitFor(() => this.reminderHeldUrls.length > 0, {
    timeoutMs: 20_000,
    intervalMs: 100,
    label: 'the Properties register’s reminders request to reach the held route',
  });
  for (const property of this.loadingProperties) {
    const reading = readings.find((row) => row.propertyName === property.name);
    assert.ok(reading, `the register must show the arranged property "${property.name}"`);
    assert.match(
      reading.accessibleLabel,
      /loading due dates/i,
      `the accessible due reading for "${property.name}" must show its loading state ` +
        `(saw "${reading.accessibleLabel}")`
    );
    assert.match(
      reading.text,
      /loading due dates/i,
      `the visible due reading for "${property.name}" must show its loading state ` +
        `(saw "${reading.text}")`
    );
  }
});

Then('it does not show the empty due mark', async function () {
  assert.ok(
    this.loadingProperties && this.loadingProperties.length > 0,
    'the Given must have arranged the properties whose due reading is loading'
  );
  const page = requirePage(this);
  try {
    const readings = await waitForReadings(
      page,
      (rows) => {
        if (rows.length < this.loadingProperties.length) return false;
        return this.loadingProperties.every((property) => {
          const reading = rows.find((row) => row.propertyName === property.name);
          return reading && /loading due dates/i.test(reading.accessibleLabel);
        });
      },
      'every arranged property’s loading due reading'
    );
    for (const reading of readings) {
      assertNoEmptyMark(reading, `the loading due reading for "${reading.propertyName}"`);
      assert.match(
        reading.text,
        /loading due dates/i,
        `the loading due reading for "${reading.propertyName}" must not be blank ` +
          `(saw "${reading.text}")`
      );
      assert.doesNotMatch(
        reading.accessibleLabel,
        /\bDelayed\b/i,
        `the loading due reading for "${reading.propertyName}" must not claim Delayed ` +
          `(saw "${reading.accessibleLabel}")`
      );
      assert.doesNotMatch(
        reading.text,
        /\bDelayed\b/i,
        `the loading visible reading for "${reading.propertyName}" must not claim Delayed ` +
          `(saw "${reading.text}")`
      );
    }
    assert.ok(
      this.reminderHeldUrls.length > 0,
      'the loading scenario must have observed the held reminders request'
    );
  } finally {
    const release = this.releaseReminderLoading;
    this.releaseReminderLoading = null;
    if (release) await release();
  }
});

// ---------------------------------------------------------------------------
// Rule: The due and delayed mark are accessible
// ---------------------------------------------------------------------------

Given('a property is marked Delayed with one past-due reminder', async function () {
  const today = await browserToday(this);
  const yesterday = addCalendarDays(today, -1);
  const dueDay = Number(yesterday.slice(8, 10));
  const property = await arrangeOwnedProperty(this, {
    address: 'Acceptance Probe Way Due Accessible',
  });
  const label = await arrangePaymentLabel(this);
  const reminder = await arrangeReminder(this, {
    property,
    label,
    frequency: 'one_off',
    startDate: yesterday,
    dueDay,
    today,
  });
  assert.strictEqual(
    reminder.nextDueDate,
    yesterday,
    `the arranged reminder must be pending for ${yesterday} (got ${reminder.nextDueDate})`
  );
  this.accessibleDueProperty = property;
  this.accessibleDueLabel = label;
  this.accessibleDueReminder = reminder;
  this.accessibleDueToday = today;
  this.accessibleOverdueCount = 1;
});

When("a screen-reader user reads that property's line", async function () {
  assert.ok(
    this.accessibleDueProperty,
    'the Given must have arranged the delayed property'
  );
  const page = requirePage(this);
  await shell.open(page);
  await propertiesView.open(page);
  const reading = await waitForDueReading(
    page,
    this.accessibleDueProperty.name,
    (candidate) =>
      /\bDelayed\b/i.test(candidate.accessibleLabel) &&
      /past due/i.test(candidate.accessibleLabel) &&
      candidate.iconCount > 0 &&
      !/loading due dates/i.test(candidate.accessibleLabel),
    'the delayed property’s accessible reading'
  );
  this.screenReaderReading = reading;
});

Then('the line announces "Delayed" and that one reminder is past due', async function () {
  assert.ok(
    this.screenReaderReading,
    'the When must have read the delayed property’s line'
  );
  const reading = this.screenReaderReading;
  assert.match(
    reading.accessibleLabel,
    /\bDelayed\b/i,
    `the accessible name must announce Delayed (saw "${reading.accessibleLabel}")`
  );
  assertPastDueCount(
    reading,
    this.accessibleOverdueCount || 1,
    'the delayed property’s announced line'
  );
});

Then('the alert icon alone is not the only signal', async function () {
  assert.ok(
    this.screenReaderReading,
    'the When must have read the delayed property’s line'
  );
  const reading = this.screenReaderReading;
  assert.ok(
    reading.iconCount > 0,
    'the delayed line must carry the alert icon'
  );
  assert.ok(
    reading.iconAriaHidden.every((value) => value === 'true'),
    `the alert icon must be decorative (aria-hidden="true"), saw ${JSON.stringify(reading.iconAriaHidden)}`
  );
  assert.match(
    reading.accessibleLabel,
    /\bDelayed\b/i,
    `the accessible name must carry the word Delayed, not only an icon ` +
      `(saw "${reading.accessibleLabel}")`
  );
  assert.match(
    reading.text,
    /\bDelayed\b/i,
    `the visible line must carry the word Delayed, not only an icon ` +
      `(saw "${reading.text}")`
  );
  assert.match(
    reading.accessibleLabel,
    /\b1\s+(?:payment\s+)?reminder\s+past due\b/i,
    `the accessible name must state one reminder is past due ` +
      `(saw "${reading.accessibleLabel}")`
  );
  assert.match(
    reading.text,
    /\b1\s+missed\b/i,
    `the visible line must state the past-due count as text (saw "${reading.text}")`
  );
});
