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
      units: 1,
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
