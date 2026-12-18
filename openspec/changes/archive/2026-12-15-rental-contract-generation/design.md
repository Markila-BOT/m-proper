# rental-contract-generation — Design

## Context

The app is one TanStack Start server over Supabase Postgres, with owner-scoped JSON routes (`/api/properties` etc.), a cookie-verified identity, and URL-as-state views under the signed-in shell (ADR-0003, ADR-0008, ADR-0010). Properties currently expose `name`, `address`, `type`, `isActive`, and units; the separate `property-accounts` change introduces explicit **Property unit** rows and the nested `units` array, which this change uses for property-or-unit targeting when it lands first.

The landlord needs to produce a rental contract PDF from a template they supply, filling Lessor and Lessee identity details, contract year from/to, start month, monthly rent, and the selected property/unit. They chose **no saved record**: download on demand, with Lessor/Lessee ID details entered per contract and never stored. The exact contract wording/layout will be attached before apply; this design fixes the dynamic token contract and the generation pipeline, not the legal text.

Relevant in-force ADRs: ADR-0001 explicit dependency version ranges, ADR-0002 executable specs, ADR-0003 URL as state, ADR-0004 bounded glass material, ADR-0006 property-deletion cascade (unchanged), ADR-0008 per-landlord ownership, ADR-0010 TanStack server routes, ADR-0011 Drizzle owns schema (no schema change here), ADR-0013 forward-only release, ADR-0014 free-tier connections. ADR-0015 and ADR-0016 are proposed, not in force; `property-accounts` is a sibling planned change.

## Goals / Non-Goals

**Goals**

- Select one owned property or unit and capture the dynamic contract fields.
- Substitute values into a versioned landlord-supplied template with strict validation and safe text handling.
- Produce a printable A4 PDF on demand as a browser download.
- Keep Lessor/Lessee PII local to the page: no API route, database table, blob storage, or logs.

**Non-Goals**

- No saved contract records, history, or re-download from server storage.
- No e-signature, notarization, template editor, arbitrary user uploads, or third-party document API.
- No server-side PDF rendering or schema/migration changes.
- No automatic integration with ledger, reminders, or account details beyond target selection.

## Container View

```mermaid
flowchart LR
  B[Landlord browser]
  subgraph Web[TanStack Start web app]
    R[Contracts route<br/>/_authenticated/contracts]
    F[Contract form + validation<br/>React state only]
    T[Versioned contract template<br/>token resolver]
    P[PDF renderer<br/>lazy-loaded @react-pdf/renderer]
    Q[Existing properties query<br/>GET /api/properties]
  end
  API[Existing properties API<br/>verified owner]
  DB[(Postgres properties / units)]

  B --> R
  R --> F
  F --> Q
  Q --> API --> DB
  F --> T --> P
  P -->|Blob + anchor download| B
```

- The only network read on the contract path is the existing owner-scoped property list used to populate the target selector.
- Form values flow only through React state into the template resolver and PDF blob; nothing is posted back.
- `downloadBlob` extends the existing browser download helper (`web/src/lib/download.ts`) with a generic Blob download.

## Decisions

### 1. Client-side PDF generation from a structured tokenized template

Store the supplied contract as a versioned template module under `web/src/rental-contracts/template.ts`: an ordered list of document blocks (heading, paragraph, party table, signature lines) with `{{token}}` placeholders and a repeated Lessees block. Resolve tokens in one pass against the form model, validate the template against a required-token manifest, and render with `@react-pdf/renderer` (`pdf(<ContractDocument .../>).toBlob()`), dynamically imported on the Contracts route.

**Why:** generation happens entirely in the browser, so ID details never leave the device; the template is a plain data asset that can be transcribed directly from the supplied document; react-pdf gives selectable text, A4 pages, page breaks, and no headless Chromium on Vercel Hobby. **Alternatives:** server-side PDF route (rejected: sends PII to the server and adds a binary exception to the JSON-envelope API without a storage need); `window.print()` of HTML (rejected: browser-dependent output, not a reliable downloaded PDF); raster `html2canvas`/`jsPDF` (rejected: blurry text, larger bundle, poor pagination); a document API (rejected: third-party PII exposure).

Dependency policy (ADR-0001): add `@react-pdf/renderer` with an explicit caret version verified against React 19/Vite during the dependency check; no CDN/font fetch at runtime (use built-in PDF fonts).

### 2. Template token contract and safe substitution

Tokens are fixed and explicit:

- Target: `{{property.name}}`, `{{property.address}}` (the contract address field, prefilled from the selected property and editable), `{{property.unit}}` (empty when targeting a property without a unit).
- Lessor: `{{lessor.name}}`, `{{lessor.idType}}`, `{{lessor.idNumber}}`.
- Lessees: a repeating block `{{#each lessees}} ... {{lessee.name}} ... {{lessee.idType}} ... {{lessee.idNumber}} ... {{/each}}` rendered once per Lessee in form order.
- Term and rent: `{{yearFrom}}`, `{{yearTo}}`, `{{startMonth}}`, `{{endMonth}}` (English month names), `{{monthlyRentalAmount}}` (formatted as `PHP 15,000.00` using en-PH grouping).
- Rates and derived values: `{{arrearsInterestPercent}}` (default 3%), `{{escalationPercent}}` (default 6%), `{{attorneyFeePercent}}` (default 25%); `{{depositAmount}}` = 2 × monthly rental amount; `{{escalationAmount}}` = monthly rental amount × escalation percent ÷ 100; `{{escalationStartMonth}}`/`{{escalationStartYear}}` = the month after startMonth/yearFrom (December rolls to January of the next year); `{{attorneyFeeMinimum}}` = monthly rental amount.

The resolver scans only the original template string in a single pass, inserts values as React text nodes (never HTML), and never re-scans substituted values. A required-token manifest lists every token above; a unit test fails if the template omits one, and an unknown token fails resolution rather than rendering literally. Optional `{{property.unit}}` renders empty for a whole-property target.

### 3. Form model, validation, and one target per contract

Add a pure `web/src/rental-contracts/contract.ts` model with:

```ts
type Party = { name: string; idType: string; idNumber: string }
type RentalContractInput = {
  propertyId: string
  unitId: string | null
  contractAddress: string // prefilled from selected property, editable
  lessor: Party
  lessees: Party[]
  yearFrom: number
  yearTo: number
  startMonth: number // 1..12
  endMonth: number // 1..12
  monthlyRentalAmount: number // > 0, <= 2 decimals
  arrearsInterestPercent: number // 0..100, <= 2 decimals, default 3
  escalationPercent: number // 0..100, <= 2 decimals, default 6
  attorneyFeePercent: number // 0..100, <= 2 decimals, default 25
}
```

Validation runs before rendering: target present and owned (the selector options come only from the landlord's properties list); contract address trimmed non-empty; Lessor name/ID type/ID number required; at least one Lessee with required name/ID type/ID number; four-digit years with `yearTo >= yearFrom`; integer start/end months 1–12; positive amount with at most two decimal places; percentages 0–100 with at most two decimal places. Derived values are computed from the validated model: deposit/advance = `2 * monthlyRentalAmount`, escalation = `monthlyRentalAmount * escalationPercent / 100`, escalation start = next month after startMonth/yearFrom (rolling the year at December), attorney-fee minimum = `monthlyRentalAmount`. Strings are trimmed; errors name the field and the fix and associate with inputs via `aria-describedby`. Multiple Lessees are added/removed rows, at least one required.

The target selector lists the landlord's properties and each property's `units`; selecting a target captures propertyId + unitId|null and prefills the editable contract address from the property's address. This change builds on the archived `property-accounts` shape; verify `units` is present before wiring unit options.

### 4. No storage, no logging, no network persistence

Contract state lives only in component state on `/contracts`: no API route, no database table/migration, no localStorage/sessionStorage, no query cache entry, no analytics event. No `console.log`/error report carries field values; validation messages name the field without echoing the entered ID number. Leaving the route unmounts the view and resets the form; after download the form stays filled for an intentional repeat download. The Contracts route sits inside `_authenticated` so the existing session guard redirects signed-out visitors to sign-in with the return path. A properties fetch failure renders the shared `UnreachableState` rather than an empty selector.

### 5. Filename, download, and printable layout

After `toBlob()`, trigger the existing anchor-download pattern via a generic `downloadBlob(blob, filename)`, creating and revoking an object URL. Filename: `rental-contract-<property-slug>[-<unit-slug>]-<yearFrom>-<yearTo>.pdf`, slugged from the property/unit name (not from Lessor/Lessee names) with unsafe characters stripped. The template renders A4 with sensible margins, repeating page treatment, signature blocks for Lessor and every Lessee, and page breaks; the document uses selectable text and landscape/portrait per the supplied template's needs (default portrait).

### 6. Shell placement and UI composition

Add `/contracts` as a file route `_authenticated.contracts.tsx` and a Contracts tab in `NavigationTabs` (URL as state, ADR-0003), using the existing shell chrome and paper surfaces. The Contracts view stacks: target selector (property, unit if present), Lessor section, Lessees section with add/remove controls, term and rent fields, inline validation, and a Download PDF button with pending state and error announcement on failure. The view lives on opaque content panels inside the shell (ADR-0004); no glass over the form or PDF preview.

## Risks / Trade-offs

- **Template not yet supplied** → apply is blocked until the landlord attaches the contract; tasks start with transcription and token-manifest confirmation. Design fixes tokens now so the template can be checked against them.
- **`@react-pdf/renderer` compatibility with React 19/Vite/Nitro** → dependency spike first; if incompatible, fall back to `pdf-lib` with a small layout adapter while keeping the same template/resolver contract.
- **Bundle size** → dynamic import of the renderer and template on download/route load; measure build output.
- **PII in the user's device/download folder** → inherent to a downloadable PDF; app never stores or logs it, and filename excludes party names.
- **Template injection via party names** → single-pass token resolution, React text nodes only, tests for script-like and placeholder-like input.
- **Property units not yet explicit** → coordinate with `property-accounts`; property-only target remains valid until units array is available, and unit selector tests run against the combined shape.
- **Long-form UX on mobile** → stacked responsive fields, add/remove Lessee controls with accessible labels, inline errors; no fixed-width legal preview required.
- **PDF layout drift from supplied document** → transcribe blocks from attached template and add a visual/print sanity check during apply.
- **Derived-value rounding** → format computed currency values to two decimals and percentages with at most two decimals; store/compute from the entered rent and percentage so changing either updates the contract text.
- **Contract address override** → prefilled from the target property but editable; the selected property/unit id remains the generation target.

## Migration Plan

No database migration. Add the template asset, dependency, route/tab, model, renderer, and tests in one change; deploy with the existing release flow. Rollback is a code/dependency revert; no stored data or schema to unwind.

## Open Questions

1. **Contract template attachment** — resolved: the landlord supplied the lease agreement; template transcription and review now follow the revised token contract above.
2. Assumption recorded for review: each party has one ID type + one ID number; if the supplied template needs multiple IDs or address/contact fields per party, extend the form model and token manifest.
3. Resolved in template review: attorney-fee minimum equals one month's rent; deposit/advance is 2 × rent; escalation starts the month after contract start; static example amounts are replaced by computed values; contract address is editable after target prefill.
