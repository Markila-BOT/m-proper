'use strict';

// Thin loader over the web app's rental-contract model and template modules.
// The contract form and PDF generation run entirely in the browser; the pure
// template/token modules are the same code the browser bundle imports, so an
// acceptance scenario that must observe resolved template text (where PDF
// extraction would be brittle) runs the model's own resolver in Node rather
// than duplicating its substitution rules.

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const RENTAL_CONTRACTS_DIR = path.resolve(
  __dirname,
  '..',
  '..',
  'web',
  'src',
  'rental-contracts'
);

const loaded = new Map();

async function loadModule(filename) {
  if (!loaded.has(filename)) {
    loaded.set(
      filename,
      import(pathToFileURL(path.join(RENTAL_CONTRACTS_DIR, filename)).href)
    );
  }
  return loaded.get(filename);
}

async function loadTemplateModule() {
  return loadModule('template.ts');
}

async function loadContractModule() {
  return loadModule('contract.ts');
}

async function templateSourceOfDefault() {
  const template = await loadTemplateModule();
  return template.templateSource(template.CONTRACT_TEMPLATE);
}

async function validateTemplatePlaceholders(templateOrSource) {
  const template = await loadTemplateModule();
  return template.validateTemplatePlaceholders(templateOrSource);
}

// Resolve the bundled template against a target and a form-shaped input using
// the app's own findContractTarget/validateRentalContract/contractTemplateData
// path. Returns the resolved model and its plain-text source.
async function resolveTemplateForTarget({ property, unitId = null, input }) {
  const contract = await loadContractModule();
  const template = await loadTemplateModule();
  const requested = {
    ...input,
    propertyId: property.id,
    unitId: unitId ?? null,
  };
  const validation = contract.validateRentalContract(requested);

  if (!validation.ok) {
    throw new Error(
      `the scenario's contract input is not valid for the model: ${JSON.stringify(
        validation.errors
      )}`
    );
  }

  const target = contract.findContractTarget([property], {
    propertyId: property.id,
    unitId: unitId ?? null,
  });

  if (target === null) {
    throw new Error(
      `the arranged property ${property.id} with unit ${unitId ?? '(none)'} is not a valid contract target`
    );
  }

  const resolved = template.resolveContractTemplate(
    contract.contractTemplateData(target, validation.value)
  );

  return {
    target,
    resolved,
    source: template.templateSource(resolved),
  };
}

module.exports = {
  templateSourceOfDefault,
  validateTemplatePlaceholders,
  resolveTemplateForTarget,
};
