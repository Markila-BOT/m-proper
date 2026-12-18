# rental-contract-generation

## Why

A landlord with filled-in property records still produces rental contracts by hand in a word processor, copying names, ID details, contract term, and rent for each property or unit. That is slow and error-prone, and IDs are sensitive personal information that should not be stored or logged just to produce a PDF. A form that fills the landlord's contract template and downloads a print-ready PDF on demand solves this without adding another record store.

## What Changes

- Add a **Rental contract** generator reachable from a new Contracts surface at `/contracts` in the signed-in shell, with a navigable Contracts tab.
- Add a contract form that selects one property or one of its units (one contract per property/unit) and captures dynamic fields: Lessor name and ID details; one or more Lessees with name and ID details; contract year from/to; start and end months; monthly rental amount; contract address (prefilled from the selected property, editable); and modifiable percentages for arrears interest, escalation, and attorney's fee. Deposit/advance, escalation amount, escalation start month/year, and attorney-fee minimum are derived from the rent, percentages, and contract start.
- Validate the dynamic fields and substitute them into the landlord-supplied contract template as escaped text, producing a printable A4 PDF on demand.
- Generate the PDF in the browser from the bundled template and form data, with no API route, no database table, and no stored contract record: closing or reloading the form loses the entered details, and download is the only output. No personal data leaves the browser for generation.
- Ship the supplied contract template as a versioned, tokenized asset. **The exact contract wording/layout must be attached before the apply workflow starts**; the planning artifacts define the dynamic token contract, not the legal wording.
- Keep the generation owner-scoped by construction: the property/unit options come from the signed-in landlord's existing properties API, and generation never reads another owner's rows.

## Capabilities

### New Capabilities

- `rental-contracts`: the contract form fields, validation rules, one-property-or-unit target rule, escaped dynamic-token substitution, on-demand client-side printable PDF download, and no-storage/privacy behavior.

### Modified Capabilities

- `web-app`: adds the Contracts route/tab in the signed-in shell and the form/preview/download surface, following the existing guard, URL-as-state, and unreachable-state patterns.

## Impact

- **Web UI** — new route `web/src/routes/_authenticated.contracts.tsx`, Contracts view/components, a navigation tab, form validation, and download trigger; lazy-loaded PDF/template code so the initial shell bundle is not inflated.
- **Template** — a versioned contract template asset transcribed from the landlord's attached contract before apply, with explicit placeholder tokens for every dynamic field.
- **Dependencies** — one client-side PDF rendering dependency with an explicit version constraint (ADR-0001); exact package chosen in design.
- **Backend/data** — none: no API route, no schema/migration, no database table, no saved history or logs containing Lessor/Lessee ID details.
- **Acceptance** — scenarios for valid/invalid form data, multiple lessees, template substitution/escaping, property/unit targeting, PDF download, no network persistence, and signed-out guard.

## Non-goals

- No saved contracts, database records, document history, or re-download from a stored record; every download is generated from the form.
- No electronic signatures, notarization, document management, or approval workflow.
- No in-app template editor or user-uploaded arbitrary templates; the template is a versioned asset supplied before apply.
- No server-side PDF rendering, PII logging, or third-party document APIs.
- No automatic rent, ledger, payment-reminder, or property-account integration beyond selecting the target property/unit and its address.
- No multi-contract per property/unit storage, renewal history, or bulk generation.
- No legal review or guarantee of enforceability of the supplied template.
