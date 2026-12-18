'use strict';

// The World is a thin state holder: harness handles plus this scenario's
// recorded responses, created smoke rows, and disposable identities. Intent-
// level API calls record only the scenario's *subject* requests — arrangement
// (probe creation) and internal verification reads stay unrecorded so "the
// response" in a Then step means exactly the request the scenario names.

const { setWorldConstructor, World } = require('@cucumber/cucumber');
const api = require('./api-client');
const authState = require('./auth-state');
const identities = require('./identities');
const { removeScenarioDisposableUsers } = require('./cleanup');
const { REMINDER_TODAY } = require('./payment-fixtures');
const { state, nextProbeName } = require('./harness');

class AcceptanceWorld extends World {
  constructor(options) {
    super(options);
    this.harness = state;
    this.responses = []; // this scenario's subject requests
    this.createdPropertyIds = []; // smoke rows to delete in After (the primary owner's)
    this.createdProperties = []; // smoke rows created as a named owner: { id, subject }
    this.createdTransactionIds = []; // ledger rows to delete in After (the primary owner's)
    this.createdTransactions = []; // ledger rows created as a named owner: { id, subject }
    this.transactionSubjects = []; // owners whose ledger this scenario touched: { key, subject }
    this.probeTransactionDescriptions = []; // descriptions the scenario sent, valid or not
    this.createdPaymentLabels = []; // payment labels to delete in After: { id, subject }
    this.createdPaymentReminders = []; // payment reminders to delete in After: { id, subject }
    this.createdPaymentLabelIds = []; // primary owner's labels: [id]
    this.createdPaymentReminderIds = []; // primary owner's reminders: [id]
    this.probeNames = []; // probe names this scenario used
    this.subjectPropertyId = null; // the property the scenario's steps focus on
    this.disposableIdentities = []; // Auth users created for this scenario
    this.probeApps = []; // second app instances this scenario started
    this.httpContexts = []; // request contexts this scenario opened (forged cookies)
    // The retired local ledger's exemption: only the legacy-notice
    // scenarios set this, and they must clear the old key themselves. The
    // After sweep still runs for them and names any survivor (see
    // support/cleanup.js and pages/ledger-view.js).
    this.legacyLedgerExempt = false;
  }

  // ---- recorded (subject) requests ----

  async getPropertiesList() {
    const response = await api.getPropertiesList();
    this.responses.push(response);
    return response;
  }

  // A list request made as an explicit subject: `{ identity }` for a seeded
  // owner, `{ storageState }` for a disposable or forged cookie, or
  // `{ session: false }` for no cookie at all. Never an Authorization header.
  async getPropertiesListAs(subject) {
    const response = await api.getPropertiesList(subject);
    this.responses.push(response);
    return response;
  }

  async postProperty(payload, subject = {}) {
    const response = await api.postProperty(payload, subject);
    this.responses.push(response);
    this.rememberCreated(response, subject);
    return response;
  }

  async patchProperty(id, payload, subject = {}) {
    const response = await api.patchPropertyById(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  async deletePropertyById(id, subject = {}) {
    const response = await api.deletePropertyById(id, subject);
    this.responses.push(response);
    return response;
  }

  async deletePropertyWithoutId() {
    const response = await api.deletePropertyWithoutId();
    this.responses.push(response);
    return response;
  }

  // ---- property units and accounts (the property-accounts capability) ----

  async postPropertyUnit(payload, subject = {}) {
    const response = await api.postPropertyUnit(payload, subject);
    this.responses.push(response);
    return response;
  }

  async patchPropertyUnit(id, payload, subject = {}) {
    const response = await api.patchPropertyUnit(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  async deletePropertyUnitById(id, subject = {}) {
    const response = await api.deletePropertyUnitById(id, subject);
    this.responses.push(response);
    return response;
  }

  async postPropertyAccount(payload, subject = {}) {
    const response = await api.postPropertyAccount(payload, subject);
    this.responses.push(response);
    return response;
  }

  async patchPropertyAccount(id, payload, subject = {}) {
    const response = await api.patchPropertyAccount(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  async deletePropertyAccountById(id, subject = {}) {
    const response = await api.deletePropertyAccountById(id, subject);
    this.responses.push(response);
    return response;
  }

  // ---- property lessees (the property-lessees capability) ----

  async getPropertyLesseesList(subject = {}) {
    const response = await api.getPropertyLesseesList(subject);
    this.responses.push(response);
    return response;
  }

  async postPropertyLessee(payload, subject = {}) {
    const response = await api.postPropertyLessee(payload, subject);
    this.responses.push(response);
    return response;
  }

  async patchPropertyLessee(id, payload, subject = {}) {
    const response = await api.patchPropertyLessee(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  async deletePropertyLesseeById(id, subject = {}) {
    const response = await api.deletePropertyLesseeById(id, subject);
    this.responses.push(response);
    return response;
  }

  // Arrangement: create a lessee without recording it as a subject request.
  // The row hangs from an owned property, so the After property delete sweeps
  // it through the database cascade.
  async postProbePropertyLessee(payload, subject = undefined) {
    return api.postPropertyLessee(payload, subject || undefined);
  }

  // Internal verification list read (not recorded).
  async fetchPropertyLesseesListQuiet(subject = {}) {
    return api.getPropertyLesseesList(subject);
  }

  // ---- ledger entries (the transactions capability) ----

  // The list/create/delete calls the scenario names, in the same record-the-
  // subject shape as the properties ones.
  async getTransactionsList(subject = {}) {
    this.noteLedgerSubject(subject);
    const response = await api.getTransactionsList(subject);
    this.responses.push(response);
    return response;
  }

  async postTransaction(payload, subject = {}) {
    this.noteLedgerSubject(subject);
    const response = await api.postTransaction(payload, subject);
    this.responses.push(response);
    this.rememberCreatedTransaction(response, subject);
    return response;
  }

  async deleteTransactionById(id, subject = {}) {
    this.noteLedgerSubject(subject);
    const response = await api.deleteTransactionById(id, subject);
    this.responses.push(response);
    return response;
  }

  // A ledger payload carrying a run-stamped description, so a row this suite
  // created is recognizable by the teardown sweep and never collides with the
  // operator's ledger. `propertyId` is required from the caller: the entry's
  // owner-visible property is the scenario's arrangement, never a default.
  ledgerPayload(overrides = {}) {
    const description = `${nextProbeName()} ledger entry`;
    this.probeTransactionDescriptions.push(description);
    return {
      date: '2026-03-01',
      description,
      category: 'Rent',
      type: 'income',
      amount: 1000.5,
      ...overrides,
    };
  }

  // Arrangement: create a ledger row without recording it as a subject
  // request, as the primary owner.
  async postProbeTransaction(overrides = {}) {
    const payload = this.ledgerPayload(overrides);
    const response = await api.postTransaction(payload);
    this.rememberCreatedTransaction(response);
    return response;
  }

  // Arrangement for another seeded owner, through that owner's own jar.
  async postProbeTransactionAs(identity, overrides = {}) {
    const subject = await this.seededSubject(identity);
    const payload = this.ledgerPayload(overrides);
    const response = await api.postTransaction(payload, subject);
    this.rememberCreatedTransaction(response, subject);
    return response;
  }

  // Remembers an owner whose ledger this scenario touched, so After lists and
  // deletes through that owner's own session (a cross-owner delete answers 404
  // and would leave the row behind).
  noteLedgerSubject(subject) {
    const key = !subject
      ? 'primary'
      : subject.identity
        ? `identity:${subject.identity}`
        : subject.storageState
          ? 'storageState'
          : 'primary';
    if (this.transactionSubjects.some((entry) => entry.key === key)) return;
    this.transactionSubjects.push({ key, subject: subject || {} });
  }

  // A 200 is the idempotent replay of a row this owner already holds; both
  // statuses name a row the scenario created and the After hook must remove.
  rememberCreatedTransaction(response, subject) {
    if (!response || !response.body || !response.body.data) return;
    if (response.status !== 201 && response.status !== 200) return;
    const id = response.body.data.id;
    if (!id) return;
    if (subject && (subject.identity || subject.storageState)) {
      this.createdTransactions.push({ id, subject });
    } else {
      this.createdTransactionIds.push(id);
    }
  }

  // ---- payment labels, reminders, and occurrences (the payment-reminders capability) ----

  // The calls the scenario names, in the same record-the-subject shape as the
  // properties and ledger ones. `subject` is `{ identity }`, `{ storageState }`,
  // or `{ session: false }`; the owner always comes from the session.
  async getPaymentLabelsList(subject = {}) {
    const response = await api.getPaymentLabelsList(subject);
    this.responses.push(response);
    return response;
  }

  async postPaymentLabel(payload, subject = {}) {
    const response = await api.postPaymentLabel(payload, subject);
    this.responses.push(response);
    this.rememberCreatedPaymentLabel(response, subject);
    return response;
  }

  async patchPaymentLabel(id, payload, subject = {}) {
    const response = await api.patchPaymentLabel(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  async deletePaymentLabelById(id, subject = {}) {
    const response = await api.deletePaymentLabelById(id, subject);
    this.responses.push(response);
    return response;
  }

  async getPaymentRemindersList(subject = {}) {
    const response = await api.getPaymentRemindersList(subject);
    this.responses.push(response);
    return response;
  }

  async getPaymentReminderById(id, subject = {}, options = {}) {
    const response = await api.getPaymentReminderById(id, { ...subject, ...options });
    this.responses.push(response);
    return response;
  }

  async postPaymentReminder(payload, subject = {}) {
    const response = await api.postPaymentReminder(payload, subject);
    this.responses.push(response);
    this.rememberCreatedPaymentReminder(response, subject);
    return response;
  }

  async patchPaymentReminder(id, payload, subject = {}) {
    const response = await api.patchPaymentReminder(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  async deletePaymentReminderById(id, subject = {}) {
    const response = await api.deletePaymentReminderById(id, subject);
    this.responses.push(response);
    return response;
  }

  async patchPaymentOccurrence(id, payload, subject = {}) {
    const response = await api.patchPaymentOccurrence(id, payload, subject);
    this.responses.push(response);
    return response;
  }

  // A run-stamped label name, so the teardown sweep can recognize a label this
  // suite created even when its create response never arrived. Scenarios that
  // name a label in their Gherkin ("Realty Tax") pass that name instead.
  paymentLabelPayload(overrides = {}) {
    return {
      name: `${nextProbeName()} label`,
      category: 'Property Taxes',
      ...overrides,
    };
  }

  // Arrangement: create a label without recording it as a subject request.
  async postProbePaymentLabel(overrides = {}, subject = undefined) {
    const payload = this.paymentLabelPayload(overrides);
    const response = await api.postPaymentLabel(payload, subject || undefined);
    this.rememberCreatedPaymentLabel(response, subject);
    return response;
  }

  // Arrangement teardown (not recorded): a stranded label or reminder from an
  // earlier run must go before this run's arrangement can create its own.
  async deleteProbePaymentLabel(id, subject = undefined) {
    return api.deletePaymentLabelById(id, subject || undefined);
  }

  async deleteProbePaymentReminder(id, subject = undefined) {
    return api.deletePaymentReminderById(id, subject || undefined);
  }

  // A reminder's recurrence with a fixed local `today`, so an open-ended
  // horizon is the same on every run. The reader repeats this same day.
  paymentReminderPayload(overrides = {}) {
    return {
      frequency: 'monthly',
      startDate: '2026-01-15',
      dueDay: 15,
      defaultAmount: 4500,
      today: REMINDER_TODAY,
      ...overrides,
    };
  }

  // Arrangement: create a reminder without recording it as a subject request.
  // The property and label must already be owned by `subject`'s landlord.
  async postProbePaymentReminder(overrides = {}, subject = undefined) {
    const payload = this.paymentReminderPayload(overrides);
    const response = await api.postPaymentReminder(payload, subject || undefined);
    this.rememberCreatedPaymentReminder(response, subject);
    return response;
  }

  // Internal verification reads (not recorded). `subject` defaults to the
  // primary owner, so cross-owner assertions pass the other owner's jar.
  async fetchPaymentLabelsListQuiet(subject = {}) {
    return api.getPaymentLabelsList(subject);
  }

  async fetchPaymentRemindersListQuiet(subject = {}) {
    return api.getPaymentRemindersList(subject);
  }

  async fetchPaymentReminderQuiet(id, subject = {}, options = {}) {
    return api.getPaymentReminderById(id, { ...subject, ...options });
  }

  // A 200 is the idempotent replay of a row this owner already holds; both
  // statuses name a row the scenario created and the After hook must remove.
  rememberCreatedPaymentLabel(response, subject) {
    this.rememberPaymentRow(response, subject, this.createdPaymentLabels, this.createdPaymentLabelIds);
  }

  rememberCreatedPaymentReminder(response, subject) {
    this.rememberPaymentRow(
      response,
      subject,
      this.createdPaymentReminders,
      this.createdPaymentReminderIds
    );
  }

  rememberPaymentRow(response, subject, ownedList, primaryList) {
    if (!response || !response.body || !response.body.data) return;
    if (response.status !== 201 && response.status !== 200) return;
    const id = response.body.data.id;
    if (!id) return;
    if (subject && (subject.identity || subject.storageState)) {
      if (!ownedList.some((entry) => entry.id === id)) ownedList.push({ id, subject });
    } else if (!primaryList.includes(id)) {
      primaryList.push(id);
    }
  }

  // ---- seeded owners (design §9: primary = test owner A, second = owner B) ----

  // The cached session for a seeded owner. The harness signs A in at boot; B is
  // signed in once per origin on first use, in a context of its own.
  async seededSession(identity = 'primary') {
    return authState.ensureSession({
      browser: state.browser,
      origin: state.webBaseUrl,
      identity,
    });
  }

  // The HTTP subject for a seeded owner: the client resolves the same signed-in
  // storage state the browser holds and carries it in a request context.
  async seededSubject(identity = 'primary') {
    await this.seededSession(identity);
    return { identity };
  }

  async seededToken(identity = 'primary') {
    const session = await this.seededSession(identity);
    return session.accessToken;
  }

  // ---- unrecorded helpers (arrangement and verification) ----

  // A unique, run-stamped smoke property so scenarios never collide with each
  // other or with the operator's ledger, and cleanup can recognize them.
  probePayload(overrides = {}) {
    const name = nextProbeName();
    this.probeNames.push(name);
    return {
      name,
      address: 'Acceptance Probe Way 1',
      type: 'residential',
      ...overrides,
    };
  }

  // Arrangement: create a probe property without recording it as a subject.
  async postProbeProperty(overrides = {}) {
    const payload = this.probePayload(overrides);
    const response = await api.postProperty(payload);
    this.rememberCreated(response);
    return response;
  }

  // Arrangement for another seeded owner: the row is created with that owner's
  // real cookie session, never the primary's, and remembered with that subject
  // so the After hook deletes it as the owner who actually holds it.
  async postProbePropertyAs(identity, overrides = {}) {
    const subject = await this.seededSubject(identity);
    const payload = this.probePayload(overrides);
    const response = await api.postProperty(payload, subject);
    this.rememberCreated(response, subject);
    return response;
  }

  rememberCreated(response, subject) {
    if (!response || response.status !== 201 || !response.body || !response.body.data) return;
    const id = response.body.data.id;
    if (!id) return;
    if (subject && (subject.identity || subject.storageState)) {
      this.createdProperties.push({ id, subject });
    } else {
      this.createdPropertyIds.push(id);
    }
  }

  // Internal verification read (not recorded).
  async fetchPropertiesListQuiet() {
    return api.getPropertiesList();
  }

  // Internal verification read as another owner (not recorded).
  async fetchPropertiesListAsQuiet(subject) {
    return api.getPropertiesList(subject);
  }

  // Internal ledger verification read (not recorded). `subject` defaults to
  // the primary owner, so cross-owner assertions pass the other owner's jar.
  async fetchTransactionsListQuiet(subject = {}) {
    return api.getTransactionsList(subject);
  }

  async checkApiHealth() {
    return api.getApiHealth();
  }

  // ---- disposable identities ----

  // Create an Auth user through the admin API and remember it for the After
  // hook. `confirmed: false` gives the refusal path its subject.
  async createDisposableIdentity({ confirmed = true, email, password } = {}) {
    const identity = await identities.createDisposableUser({ confirmed, email, password });
    this.disposableIdentities.push(identity);
    return identity;
  }

  async createUnconfirmedDisposableIdentity(options = {}) {
    return this.createDisposableIdentity({ ...options, confirmed: false });
  }

  // Adopt an account this scenario did not create through the admin helper —
  // a browser sign-up, or a user the admin link generator returned — so the
  // After hook and the run-wide sweep remove it too. The disposable guard
  // rejects any seeded or foreign address.
  adoptDisposableIdentity({ id, email, password = null, confirmed = false }) {
    const identity = identities.registerDisposableUser({ id, email, password, confirmed });
    this.disposableIdentities.push(identity);
    return identity;
  }

  async removeDisposableIdentities() {
    return removeScenarioDisposableUsers(this);
  }

  lastResponse() {
    if (this.responses.length === 0) {
      throw new Error('No API response has been recorded for this scenario yet.');
    }
    return this.responses[this.responses.length - 1];
  }
}

setWorldConstructor(AcceptanceWorld);
