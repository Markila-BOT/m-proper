# web-app Specification

## Purpose

Defines the landlord web application shell that manages properties via the HTTP API and keeps transaction bookkeeping available in the browser for this change.

## Requirements

### Requirement: Property management UI
The web application MUST allow the user to view the list of properties from the properties API, create a new property, edit an existing property, and delete a property. The create and edit flows MUST support explicit **Property unit**s and **Property account**s (label, provider, account number, meter number, notes, and whether the account is property-level or attached to a unit), and the property surface MUST display the recorded units and accounts. Property mutations MUST refresh the visible property list from the API after success.

#### Scenario: View properties from API

```gherkin
Given the user opens the application with the properties API available
Then the application displays properties returned by the API
And a property with units and accounts shows them in its details
```

#### Scenario: Create property from UI

```gherkin
Given the user submits a valid new property form
Then the application creates the property through the API
And the new property appears in the list
```

#### Scenario: Create property with units and accounts from UI

```gherkin
Given the user opens the property create form
When the user adds a unit and an account with a label and optional details and submits
Then the application creates the property with that unit and account through the API
And the property details show the unit and account
```

#### Scenario: Edit property and account details from UI

```gherkin
Given an existing property has an account
When the user edits the property details or the account and saves
Then the application updates the property and account through the API
And the updated details appear on the property surface
```

#### Scenario: Delete property from UI

```gherkin
Given the user deletes a property
Then the application removes it through the API
And it no longer appears in the list
```

### Requirement: An unreachable API is named, not zeroed

When the properties API is unreachable, the web application MUST distinguish that condition from an empty ledger: one shared unreachable state MUST appear at the property rail, the properties register, and the totals strip, naming the problem and the recovery in the application's own voice. The state MUST NOT be a modal or a transient notification, and the silent zero — empty lists with ₱0.00 figures as though the ledger were merely empty — MUST NOT render unaccompanied by that state.

#### Scenario: The unreachable state speaks where the silent zero used to

```gherkin
Given the web application is open and the properties API is unreachable
When the properties fetch rejects
Then the shared unreachable state appears at the property rail
And the same state appears at the properties register
And the same state appears at the totals strip
And the state names the problem and the recovery
And the empty ledger's zeroed figures do not render as though the ledger were merely empty
```

### Requirement: The ledger shows a running balance
The web application MUST show a running balance column on the ledger, derived client-side from the transactions displayed on the page, with no opening-balance concept and no API changes.

#### Scenario: The ledger shows a running balance

```gherkin
Given the ledger shows its recorded transactions
When the user reads down the ledger
Then a running balance accumulates along the ledger's right edge in displayed order
And it is derived from the transactions on the page with no opening balance
```

### Requirement: The ledger can be sorted by its columns
The web application MUST let the user sort the ledger by its columns, and the running balance MUST follow the displayed order after a sort.

#### Scenario: The ledger can be sorted by its columns

```gherkin
Given the ledger showing its transactions
When the user sorts by a column
Then the rows reorder by that column
And the running balance follows the new displayed order
```

### Requirement: Dates are chosen from calendar pickers

The web application MUST offer calendar pickers for date entry: a single-day picker in the transaction form and one range picker for the filter's from/to pair. Each picker MUST accept typed entry of a local calendar date (or range) and MUST reject an invalid or impossible value with a message that names the problem and the recovery, leaving the stored value unchanged. The calendar MUST be fully keyboard-operable, and closing the picker MUST restore focus to its trigger.

#### Scenario: The calendar is keyboard-operable

```gherkin
Given the transaction form is open
When the user opens the date picker and moves by arrow keys, PageUp, and PageDown, then presses Enter
Then a date is chosen and the picker closes
And focus returns to the picker's trigger
```

#### Scenario: An impossible typed date is rejected

```gherkin
Given the transaction form's date picker is open
When the user types an impossible calendar date and confirms
Then the picker shows a message naming the problem and the recovery
And the stored date is unchanged
```

#### Scenario: The filter pair accepts a typed range

```gherkin
Given the ledger filters are visible
When the user opens the range picker and selects a start and an end day
Then the ledger filters to that inclusive range
And the from and to fields show the chosen days
```

#### Scenario: The calendar's month controls work with a pointer

```gherkin
Given the transaction form's date picker is open
When the user clicks the next-month control
Then the calendar shows the following month
```

### Requirement: Long option lists are searchable

The transaction category select MUST offer search over its options, including a visible no-match state, and MUST remain fully keyboard-operable; the property filter MAY keep the plain select.

#### Scenario: Searching narrows the category list

```gherkin
Given the transaction form's category select is open
When the user types part of a category name
Then only matching categories remain listed
And when nothing matches, a no-match message appears
And keyboard selection still works on the narrowed list
```

### Requirement: The shell requires a signed-in landlord

The shell MUST expose public sign-in, sign-up, confirmation, reset-request, and new-password surfaces, and MUST protect every ledger screen. An unauthenticated visit MUST be sent to sign-in and returned afterwards. The return target MUST be a same-origin relative path beginning with a single `/`; an absolute URL, a protocol-relative path, a scheme, or a backslash-prefixed path MUST fall back to the default page. The header MUST show the signed-in landlord and a sign-out control.

#### Scenario: An unauthenticated visit is sent to sign-in

```gherkin
Given the visitor is signed out
When the visitor opens a ledger screen
Then the app sends the visitor to sign in
And after a successful sign-in it returns to the intended screen
```

#### Scenario: A tampered return target is refused

```gherkin
Given the visitor is signed out
When the return target is an absolute URL, a protocol-relative path, or has a scheme
Then after sign-in the app lands on the default screen, not the target
```

#### Scenario: The header identifies the landlord and signs out

```gherkin
Given a signed-in landlord
Then the header shows the landlord's email
When the landlord signs out
Then the session ends and a protected screen sends the visitor to sign in
```

### Requirement: API requests carry the landlord's access token

Every properties request MUST carry the landlord's Supabase session cookie, and the server MUST resolve the identity from it. When the access token has expired, the **server** MUST refresh the session and answer with rotated cookies before serving the request; the browser does not refresh, and no token is readable from script. A session that cannot be refreshed MUST sign the landlord out. A server-side auth outage — including an unreachable key set — MUST surface as the app's unreachable state, not as a sign-out or an empty record.

#### Scenario: A valid token reaches the API

```gherkin
Given a signed-in landlord
When the app requests the properties list
Then the request carries the session cookie
And the response is accepted
```

#### Scenario: An expired token refreshes once and retries

```gherkin
Given the session's access token has expired and the refresh token is valid
When the app makes a request
Then the server refreshes the session once and answers with rotated cookies
And the request succeeds without a second client round trip
```

#### Scenario: A revoked session signs out

```gherkin
Given the session can no longer be refreshed
When the app makes a request
Then the landlord is signed out and sent to sign in
```

#### Scenario: An auth outage is not a sign-out

```gherkin
Given the API cannot verify tokens because the key set is unavailable
When the app makes a request
Then the app shows the unreachable state
And the session is not cleared
```

### Requirement: Sign-out clears the visible state

Sign-out MUST clear the visible ledger, the query cache, and the in-memory property and filter state, so no previous landlord's data is left on screen after the session ends. Where the browser ledger is stored, and how a pre-auth ledger is offered for import, belong to the server-transactions change, which retires the local ledger in favour of the server's.

#### Scenario: Sign-out clears the visible state

```gherkin
Given a signed-in landlord with properties and a ledger on screen
When the landlord signs out
Then the visible ledger, property list, and cached queries are cleared
And the next account does not see the previous landlord's data flash on screen
```

### Requirement: Property calls stay on the app's origin

The web application MUST call the properties routes on its own origin, so no API host or port is configured for a deployment, and local development MUST work without a base URL. No runtime override MAY redirect the calls.

#### Scenario: Same-origin calls need no configured host

```gherkin
Given the web application is deployed at its production origin
When the app requests the properties list
Then the request targets the same origin
And no separate API base URL was configured
```

### Requirement: The ledger is server-backed

The ledger MUST list, create, delete, and restore **Ledger entries** through the API as the signed-in owner. It MUST fetch the owner's rows on mount, on window focus, and after each mutation, and MUST show a loading state, the empty state when the owner has no entries, the "No matches" state when filters hide every entry, and the unreachable state when the fetch fails — never the empty state for a failure. The five-second undo MUST delete the row and re-create it through the API with its original id; the window lives in memory, so a reload or navigation makes the deletion final. The filters, sorting, running balance, book-authority rail and caveat, totals strip, and CSV export MUST stay client-derived over the complete fetched owner set, unchanged from today.

#### Scenario: The ledger lists the owner's entries after a reload

```gherkin
Given a landlord created entries through the API
When the landlord reloads the ledger
Then the entries are listed from the server
And the totals, running balance, sorting, filters, and export reflect those rows
```

#### Scenario: A failed fetch is never the empty state

```gherkin
Given the API cannot be reached
When the ledger loads
Then the unreachable state names the failure and offers a retry
And the empty state is not shown
```

#### Scenario: A failed create keeps the form populated

```gherkin
Given the API cannot be reached
When the landlord submits a new entry
Then the form keeps its values
And an inline error names the failure and the recovery
```

#### Scenario: A failed delete keeps the row

```gherkin
Given the API refuses the delete
When the landlord deletes an entry
Then the row remains visible
And an error names the failure
```

#### Scenario: The undo window ends with a reload

```gherkin
Given a landlord deleted an entry
When the landlord reloads the page before restoring it
Then the entry remains deleted
And no undo is offered
```

#### Scenario: Another device sees the deletion immediately

```gherkin
Given a landlord deleted an entry
When another signed-in session loads the ledger
Then it does not list the entry
And the first session still holds the undo snapshot
```

### Requirement: The local ledger is retired with an export-first notice

On the first server-backed load, if a populated **Local ledger** exists, the app MUST offer a legacy CSV export and MUST state that the entries are not imported. **Ledger discard** MUST clear the old key only after the export completes or after an explicit confirmation to continue without exporting. A malformed legacy payload MUST be reported as unreadable, never half-imported. The new ledger MUST never read the old key after the discard.

#### Scenario: A populated legacy ledger is exported and discarded

```gherkin
Given the browser holds entries from the old local ledger
When the landlord opens the ledger
Then the app offers a legacy CSV export and states that the entries are not imported
When the landlord exports and continues
Then the old key is cleared
And the server ledger starts empty
```

#### Scenario: A malformed legacy ledger is not imported

```gherkin
Given the old local ledger holds unreadable data
When the landlord opens the ledger
Then the app says the old data cannot be read
And nothing is imported
```

### Requirement: The property delete confirmation names the ledger entries

The property delete confirmation MUST name the ledger entries that will be deleted with the property before the operator confirms.

#### Scenario: The confirmation names the ledger loss

```gherkin
Given a property has ledger entries
When the operator asks to delete the property
Then the confirmation names the ledger entries that will be deleted
```

### Requirement: The reminders surfaces live inside the signed-in shell

The Reminders tab, the Reminders view, and Settings MUST render only for a signed-in landlord, inside the same guard as the ledger. A visitor without a session MUST be sent to sign-in with the current location as the return target. A 401 from the reminders API after one token refresh MUST end the session; a 503 MUST render the unreachable state and MUST NOT sign the landlord out.

#### Scenario: A signed-out visitor cannot open Settings

```gherkin
Given a visitor with no session
When the visitor opens /settings
Then the app sends them to sign-in with /settings as the return target
And the label manager does not render
```

#### Scenario: An auth outage is not a sign-out

```gherkin
Given a signed-in landlord on the Reminders view
When the reminders API answers 503
Then the page shows the unreachable state
And the session is still there
```

### Requirement: The shell carries a Reminders tab and a Settings control

The shell MUST expose a fourth section tab, Reminders, at `/reminders`, and a Settings control in the header at `/settings`. Both routes follow the URL-as-state model. `/reports` stays reachable only by direct URL as the honest placeholder, not a tab.

#### Scenario: The shell reaches both new surfaces

```gherkin
Given the application is open
When the operator follows the Reminders tab
Then the Reminders surface is shown at /reminders
And the operator can reach Settings from the header control
```

### Requirement: The Reminders surface lists reminders and their payment history

The Reminders surface MUST list the reminders with their property, label, next due date, expected amount, and status; MUST let the operator create, edit, and delete a reminder; MUST show each reminder's **Payment history** with its expected and paid amounts; MUST read a pending **Occurrence** whose due date has passed as **Overdue**; MUST offer the **Last-payment seed** when the label maps to a category and the ledger already holds a matching payment; and MUST state when a paid occurrence's **Ledger link** is not among the ledger entries the API returns. Deleting a reminder MUST warn that its payment history will be deleted.

#### Scenario: Marking an occurrence paid offers the linked expense

```gherkin
Given a pending occurrence is due
When the operator marks it paid and chooses to record the linked expense
Then the ledger holds an expense for that property, category, paid amount, and paid date
And the occurrence reads paid with that ledger link
```

#### Scenario: A past pending occurrence reads Overdue

```gherkin
Given a pending occurrence's due date has passed
When the operator opens its history
Then it reads Overdue
```

#### Scenario: A missing ledger entry is named honestly

```gherkin
Given a paid occurrence has a ledger link
When its ledger transaction is deleted
Then the occurrence still reads paid
And the history says the entry is not in the ledger
```

#### Scenario: The last-payment seed offers the most recent matching payment

```gherkin
Given the ledger holds a property-tax payment for this property on 2025-11-20
And the label "Realty Tax" maps to "Property Taxes"
When the operator opens a new reminder form for that property and label
Then the form offers that payment's amount and date as a seed
```

#### Scenario: Deleting a reminder warns about the lost history

```gherkin
Given a reminder has paid occurrences
When the operator asks to delete the reminder
Then the confirmation names the payment history that will be deleted
```

### Requirement: The Settings surface manages payment labels

The Settings surface MUST list the **Payment label**s, let the operator create, rename, map, and delete them, and MUST refuse to delete a label that a reminder still uses, naming the reminders that hold it.

#### Scenario: A label created on Settings is offered by the reminder form

```gherkin
Given the operator opens Settings
When the operator creates "Realty Tax" mapped to "Property Taxes"
Then the label list shows it
And the reminder form offers it as a picklist choice
```

#### Scenario: Deleting a label in use is refused with the holders named

```gherkin
Given a reminder still uses the label "Realty Tax"
When the operator deletes it on Settings
Then the error names the reminder holding it
And the label remains in the list
```

### Requirement: The Reminders and Settings surfaces name an unreachable API

When the reminders API cannot be reached, the Reminders surface and the Settings label list MUST name the failed connection and the recovery, and MUST NOT show an empty list or a zero total as if the record were empty.

#### Scenario: A failed reminders fetch names the problem

```gherkin
Given the reminders API is unreachable
When the operator opens the Reminders tab
Then the surface names the failed connection and the recovery
And it does not show an empty list or a zero total
```

### Requirement: The property delete confirmation names the payment history loss

The property delete confirmation MUST name the payment reminders and history that will be deleted with the property before the operator confirms.

#### Scenario: The confirmation names the loss

```gherkin
Given a property has payment reminders
When the operator asks to delete the property
Then the confirmation names the reminders and payment history that will be deleted
```

### Requirement: Units and accounts are editable from the property surface

The property surface MUST let the signed-in landlord add, rename, and delete units, and add, edit, and delete property-level or unit-level accounts. The surface MUST show provider, account number, meter number, and notes when present and MUST omit blank optional fields instead of rendering null or empty placeholders as text. Delete confirmations for a unit MUST name the accounts attached to that unit, and the property delete confirmation MUST name the units and accounts that will be deleted.

#### Scenario: A unit is added and removed from the property surface

```gherkin
Given a property is open on the properties surface
When the landlord adds a unit named "Unit 1"
Then the property shows "Unit 1"
When the landlord deletes "Unit 1"
Then the confirmation names any accounts attached to it
And after confirming the unit no longer appears
```

#### Scenario: A property-level account and a unit-level account are distinguished

```gherkin
Given a property has one unit and two accounts, one property-level and one unit-level
When the landlord opens the property details
Then the property-level account is shown for the property
And the unit-level account is shown against that unit
```

### Requirement: The Contracts surface lives in the signed-in shell

The shell MUST expose a Contracts section at `/contracts` and a Contracts navigation tab, following the URL-as-state model. The Contracts surface MUST render only behind the authenticated shell guard; a 401 that ends the session MUST follow the existing sign-in behavior. The rental contract form MUST be inside this surface with a property/unit target selector populated from the signed-in landlord's properties, the dynamic field inputs, a download control, and inline field validation messages. When the properties fetch fails, the surface MUST name the failed connection and recovery using the shared unreachable state rather than showing an empty target list.

#### Scenario: The shell reaches the Contracts surface

```gherkin
Given a signed-in landlord opens the application
When the landlord follows the Contracts tab
Then the Contracts surface is shown at /contracts
And the rental contract form is visible
```

#### Scenario: A failed properties fetch is named on Contracts

```gherkin
Given the properties API is unreachable
When the signed-in landlord opens the Contracts tab
Then the surface names the failed connection and the recovery
And it does not show an empty target list as though the landlord owned no properties
```
