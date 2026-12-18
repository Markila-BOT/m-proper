## 1. Template input and dependency spike

- [x] 1.1 Confirm the landlord-supplied Contract template wording/layout is attached or pasted before coding; if it is missing, pause and ask for it rather than inventing legal wording.
- [x] 1.2 Transcribe the supplied template into the versioned tokenized template asset (`web/src/rental-contracts/template.ts`) using the design token contract and repeated Lessees block; omit no required token.
- [x] 1.3 Add `@react-pdf/renderer` with an explicit caret version (ADR-0001) and run a small client-side spike in the Vite build to verify PDF generation, A4 pagination, and React 19 compatibility; if incompatible, fall back to `pdf-lib` behind the same template/resolver contract.

## 2. Contract model, validation, and token resolver

- [x] 2.1 Add `web/src/rental-contracts/contract.ts` with `Party`, `RentalContractInput`, month labels, and validators: required trimmed Lessor/Lessee name, ID type, ID number; at least one Lessee; four-digit years with end >= start; start month 1–12; positive monthly amount with at most two decimals; one target property plus optional unit id.
- [x] 2.2 Add `web/src/rental-contracts/template.ts` types, required-token manifest, single-pass token resolver, repeated `{{#each lessees}}` block rendering, month-name formatting, `PHP 1,234.56` amount formatting, unknown-token failure, and missing-placeholder validation helper.
- [x] 2.3 Add unit tests for validators, multiple Lessees, edge cases (zero/negative/three-decimal rent, reversed years, month 13, blank fields), token substitution for every field, escaped/literal markup and placeholder-like values, and missing/unknown token failures.

## 3. Client-side PDF and download

- [x] 3.1 Add a generic `downloadBlob(blob, filename)` helper in `web/src/lib/download.ts` (reusing the anchor + object URL pattern) with unit tests or existing test coverage.
- [x] 3.2 Implement the react-pdf ContractDocument mapping template blocks to A4 pages, signature blocks for Lessor and each Lessee, page numbers/breaks, and built-in fonts with no runtime font fetch.
- [x] 3.3 Implement lazy-loaded PDF generation from `RentalContractInput`: resolve template, render to Blob, and download with filename `rental-contract-<property-slug>[-<unit-slug>]-<yearFrom>-<yearTo>.pdf`; ensure object URLs are revoked and no party names/IDs appear in filename or logs.
- [x] 3.4 Add tests that a generated PDF is produced from a valid model, contains the dynamic fields (text extraction or rendered-model assertions), and that no API call/persistence/log is invoked during generation.

## 4. Contracts route, shell tab, and form UI

- [x] 4.1 Add `web/src/routes/_authenticated.contracts.tsx` and a Contracts tab in `NavigationTabs` following URL-as-state; confirm signed-out visitors are redirected to sign-in with `/contracts` as return target.
- [x] 4.2 Build the Contracts view: target selector from `useProperties` (properties plus units when the `property-accounts` units shape is present; show shared `UnreachableState` on properties fetch failure), Lessor fields, repeatable Lessees with add/remove, year from/to, start month, monthly rental amount, and accessible inline validation tied to inputs.
- [x] 4.3 Wire the Download PDF button: validate first, block on errors, show pending/error state, keep form values after download, and ensure leaving/reloading resets state with no localStorage/sessionStorage/query cache persistence.
- [x] 4.4 Ensure the view follows the shell's opaque content-panel and accessible naming patterns (ADR-0004) and does not log Lessor/Lessee details; add component/unit tests for the form, validation messages, and no-storage behavior.

## 5. Acceptance, checks, and validation

- [x] 5.1 Add acceptance step definitions and page object for the Contracts surface: tab/route reachability, signed-out redirect, unreachable properties state, target selection, add/remove Lessees, validation errors, successful PDF download event with `.pdf` filename/magic header, and form reset/no stored record.
- [x] 5.2 Run `pnpm --filter web test:unit`, `pnpm --filter web build`, `pnpm lint:specs`, `pnpm test:specs`, and `openspec validate rental-contract-generation --type change --strict`; fix failures.

> **Verification note:** `pnpm --filter web test:unit` (987 pass), `pnpm --filter web build`, `pnpm lint:specs`, and change-scoped live acceptance (`HARNESS_CHANGE=rental-contract-generation`, 16/16 scenarios / 117/117 steps pass) ran green; `openspec validate` reports 0 errors (existing-style warnings only). Full `pnpm test:specs` was not separately run because the suite's git-clean self-checks cannot pass on the uncommitted workspace.

## 6. Deferred template confirmation

- [x] 6.1 After apply, review the generated PDF against the attached template's layout/wording with the landlord and record any template-only revisions without changing the token contract. Landlord review completed; revisions recorded below and tracked in section 7.

> **Template review outcome:** landlord confirmed the template transcription and requested revisions tracked in section 7: make example rent-derived amounts and percentages dynamic so computations change with inputs, derive escalation start from contract start, make the contract address editable, and bind start/end months and years dynamically.


## 7. Template review revisions

- [x] 7.1 Revise the contract model, resolver, and template: add editable `contractAddress` (prefilled from selected property), `endMonth`, configurable percentages (arrears interest default 3%, escalation default 6%, attorney's fee default 25%), computed deposit/advance (2 × rent), computed escalation amount (rent × escalation %), escalation start derived as next month after contract start (December rolls into January of next year), and attorney-fee minimum equal to one month's rent; replace all remaining static example amounts/months/years/address references with dynamic or derived tokens and update the required-token manifest and unit tests.
- [x] 7.2 Update the Contracts form UI for contract address prefill/manual override, end month, percentage fields with defaults, validation, and tests for computed/derived values and validation messages.
- [x] 7.3 Update acceptance tests/page objects for the new fields and computed behavior, regenerate a sample PDF for review, and rerun unit/build/lint/validate plus targeted acceptance checks.
