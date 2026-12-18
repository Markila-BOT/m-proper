# 0017 Rental contracts render client-side and are never stored

- Status: proposed
- Date: 2026-12-15
- Supersedes: none

## Context and Problem Statement

The landlord needs to generate a printable rental contract PDF on demand from a supplied template, filling Lessor and Lessee names and ID details plus contract term, start month, and monthly rent. ID details are sensitive personal information, and the user chose no saved contract record with download on demand. The app already has owner-scoped JSON routes over Postgres and a verified session cookie; adding a server PDF route or contract table would move PII server-side and create a persistent store the product does not need.

## Considered Options

- **Server-side PDF route backed by a saved contract row**: central generation and re-download; requires a schema migration, owner-scoped CRUD, a binary exception to the JSON-envelope API, and storage/logging of IDs.
- **Client-side PDF from a bundled tokenized template and React state only**: form values stay in memory, the browser creates the PDF Blob and download; no API route, table, storage, or PII logs.
- **Browser print of a secret HTML page**: no PDF library; output depends on the user's print dialog, headers/footers, and page sizing rather than a deterministic document.
- **Third-party document API**: no local renderer; sends PII to a vendor.

## Decision Outcome

Chosen option: "Client-side PDF from a bundled tokenized template and React state only", because it makes the no-storage choice structural rather than a promise: there is nowhere for the ID details to persist, and the only network read is the existing owner-scoped property list used to pick the target property or unit.

Rules:

- The Contract template is a versioned asset with explicit `{{token}}` placeholders and a repeated Lessees block; values are substituted in a single pass and rendered as text, never as markup.
- The Contracts surface lives inside the authenticated shell at `/contracts`; form state is component state only and is discarded on leaving or reloading.
- No API route, database table/migration, blob storage, localStorage/sessionStorage, console log, or analytics event carries Lessor/Lessee details.
- PDF generation uses a client-side renderer with an explicit dependency version (ADR-0001), lazy-loaded on the Contracts route; the downloaded file is named from the property/unit target and years, not party names.
- A missing required template placeholder fails the generation check; the exact contract wording/layout is supplied before apply.

### Consequences

- Good, because Lessor/Lessee ID details never leave the browser for generation.
- Good, because no migration, storage cleanup, retention policy, or access-control surface is added for contract records.
- Good, because the contract template stays a reviewable versioned asset transcribed from the landlord's document.
- Trade-off: contracts cannot be reopened or re-downloaded from history; the landlord re-enters the form each time.
- Trade-off: the client bundle grows with a PDF renderer (mitigated by lazy loading), and rendering fidelity depends on transcribing the supplied template into the renderer's block model.
