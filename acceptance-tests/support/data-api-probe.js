'use strict';

// The direct Supabase Data API probe.
//
// The project disables the Data API (design §4), so a browser carrying a
// landlord's access token cannot read the app's tables through PostgREST —
// neither the properties register nor the ledger. This module makes exactly
// the request such a browser would make: the public publishable/anon key as
// `apikey` and the landlord's real access token as the Bearer credential.
// Nothing here uses the service key — the point is that a landlord's own token
// is refused.
//
// The refusal is asserted over HTTP. The requirement's other half — that the
// table is created with RLS enabled, no client policies, and no `anon`/
// `authenticated` grants — lives in the database catalog, and this harness has
// no SQL client (`psql` is absent and the project has no Postgres driver in
// Node); the API's privileged `DATABASE_URL` connection is the only SQL path,
// which is exactly the service-role-equivalent path the scenario must not lean
// on. The steps therefore assert the HTTP refusal and say so, rather than
// pretending to read grants they cannot see.

const { acceptanceEnv } = require('./env');
const { readPublicWebEnv } = require('./web-bundle');

const TABLE_SELECTS = {
  properties: 'id,name,address,type,is_active,created_at',
  property_units: 'id,property_id,name,created_at,updated_at',
  property_accounts:
    'id,property_id,unit_id,label,provider,account_number,meter_number,notes,created_at,updated_at',
  property_lessees:
    'id,property_id,unit_id,full_name,id_type,id_number,contact_number,previous_address,lease_start,lease_end,created_at,updated_at',
  transactions: 'id,property_id,date,description,category,type,amount,created_at',
};

function projectUrl() {
  return acceptanceEnv().SUPABASE_URL.replace(/\/+$/, '');
}

// The browser's public publishable key (web/.env). It is public by design and
// is the key a Data API request would carry; the service key never appears in
// this module.
function publishableKey() {
  const env = readPublicWebEnv();
  return env.VITE_SUPABASE_ANON_KEY || null;
}

// A browser-shaped Data API request for one table. Returns the raw status and
// body so the step can assert the refusal, not a shaped envelope: PostgREST's
// own error body is part of the evidence.
async function queryDirectly(table, { accessToken, includeKey = true } = {}) {
  if (!accessToken) throw new Error('The direct Data API probe needs the landlord’s access token.');
  const select = TABLE_SELECTS[table];
  if (!select) throw new Error(`The direct Data API probe does not know the "${table}" table.`);

  const headers = { authorization: `Bearer ${accessToken}` };
  const key = publishableKey();
  if (includeKey) {
    if (!key) {
      throw new Error('web/.env does not define the publishable key the Data API request needs.');
    }
    headers.apikey = key;
  }

  const url = `${projectUrl()}/rest/v1/${table}?select=${select}`;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  return { status: response.status, ok: response.ok, body, text };
}

function queryPropertiesDirectly(options = {}) {
  return queryDirectly('properties', options);
}

function queryPropertyUnitsDirectly(options = {}) {
  return queryDirectly('property_units', options);
}

function queryPropertyAccountsDirectly(options = {}) {
  return queryDirectly('property_accounts', options);
}

function queryPropertyLesseesDirectly(options = {}) {
  return queryDirectly('property_lessees', options);
}

function queryTransactionsDirectly(options = {}) {
  return queryDirectly('transactions', options);
}

module.exports = {
  projectUrl,
  publishableKey,
  queryDirectly,
  queryPropertiesDirectly,
  queryPropertyUnitsDirectly,
  queryPropertyAccountsDirectly,
  queryPropertyLesseesDirectly,
  queryTransactionsDirectly,
};
