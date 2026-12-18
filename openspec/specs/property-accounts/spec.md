# property-accounts Specification

## Purpose

Defines owner-scoped property units and the flexible list of utility and tax accounts attached to a property or one of its units: the API contract, validation, cascade deletion, RLS defense, and the web surfaces for viewing and editing them.

## Requirements

### Requirement: Property units are explicit owner-scoped rows

A property's unit count MUST be represented by **Property unit** rows, each carrying an id, its property id, a trimmed non-empty name, and timestamps. The API MUST let the authenticated owner create, rename, and delete units, and MUST list them with the property. Unit names MUST be unique within one property (case-insensitive). Every unit route MUST require a verified identity and answer 401 when it is missing or invalid. The owner MUST come from the verified token; a property or unit owned by another landlord MUST answer 404 exactly as an unknown id does. A unit MUST belong to a property owned by the same landlord.

#### Scenario: A unit is added to a property

```gherkin
Given a signed-in landlord owns a property
When the landlord adds a unit named "Unit 1" to that property
Then the unit is listed with that property
And the unit carries its id, property id, and name
```

#### Scenario: Duplicate unit names in one property are rejected

```gherkin
Given a property already has a unit named "Unit 1"
When the landlord adds another unit named "unit 1" to the same property
Then the request is refused with HTTP 400 and success false
And the property still has one unit
```

#### Scenario: A unit is renamed and deleted

```gherkin
Given a property has a unit named "Unit 1"
When the landlord renames it to "Ground Floor"
Then the property lists the unit as "Ground Floor"
When the landlord deletes that unit
Then the unit is gone from the property
```

#### Scenario: Another landlord cannot add or change a unit

```gherkin
Given a property belongs to landlord A
When landlord B adds a unit to that property
Then the request answers 404 with success false
And no unit is created
```

#### Scenario: An unauthenticated unit request is refused

```gherkin
Given a unit request with no access token
When the API answers
Then it answers 401 with the standard envelope
And nothing is read or written
```

### Requirement: Flexible accounts attach to a property or a unit

A **Property account** MUST carry an id, its property id, an optional unit id, a required trimmed non-empty label, and optional trimmed provider, account number, meter number, and notes. A property-level account has no unit id; a unit-level account names a unit belonging to the same property. The API MUST let the authenticated owner create, update, and delete accounts and MUST list them with the property. Updating an account MUST allow changing its label, provider, account number, meter number, notes, and optional unit scope. Blank optional fields MUST be stored and returned as null. An account whose property or unit belongs to another landlord, or whose unit belongs to a different property, MUST be refused; a foreign account on update or delete MUST answer 404. Every account route MUST require a verified identity and answer 401 when it is missing or invalid, and the owner MUST come from the verified token.

#### Scenario: Account details are recorded for a property and a unit

```gherkin
Given a signed-in landlord owns a property with a unit named "Unit 1"
When the landlord adds an account labelled "Electricity" with provider "Meralco" and account number "1234" to the property
And adds an account labelled "Water" with provider "Maynilad", contract account "68544368", and meter number "AJP-15-24-580490" to "Unit 1"
Then the property lists the Electricity account with no unit id
And the Water account is listed against "Unit 1"
```

#### Scenario: An account label is required

```gherkin
Given a signed-in landlord owns a property
When the landlord adds an account with a blank label
Then the request answers 400 with success false
And no account is created
```

#### Scenario: An account cannot name a unit from another property

```gherkin
Given a landlord owns two properties and a unit on the second property
When the landlord adds an account to the first property naming that unit
Then the request is refused with HTTP 400 with success false
And no account is created
```

#### Scenario: Another landlord cannot read or change an account

```gherkin
Given landlord A owns an account
When landlord B lists properties
Then A's account is absent
When landlord B updates or deletes that account by id
Then the request answers 404 with success false
And A's account is unchanged
```

#### Scenario: An account is updated and deleted

```gherkin
Given a property has an account labelled "Internet"
When the landlord changes its label to "Fiber Internet" and its account number to "998877"
Then the property lists the account with the new label and account number
When the landlord deletes the account
Then the account is gone from the property
```

### Requirement: Creating or deleting records cascades units and accounts

Creating a property MUST accept optional initial units (each with a name and optional accounts) and optional property-level accounts, and MUST create the property, its units, and its accounts together or not at all. Deleting a property MUST delete its units and all of its accounts, property-level and unit-level. Deleting a unit MUST delete the accounts attached to that unit and MUST NOT delete property-level accounts or other units' accounts.

#### Scenario: Initial units and accounts are created with the property

```gherkin
Given a signed-in landlord posts a property with one unit named "Unit 1" holding a Water account and a property-level Electricity account
Then the response is HTTP 201 with the property carrying both units and both accounts
```

#### Scenario: A rejected initial account rolls back the property

```gherkin
Given a signed-in landlord posts a new property carrying an account with a blank label
Then the response is HTTP 400 with success false
And no property, unit, or account is persisted
```

#### Scenario: Deleting a unit removes only its own accounts

```gherkin
Given a property has a property-level account and two units each with an account
When the landlord deletes one unit
Then that unit's account is gone
And the other unit's account and the property-level account remain
```

#### Scenario: Deleting a property removes its units and accounts

```gherkin
Given a property has units and accounts
When the landlord deletes the property
Then the property is gone
And its units are gone
And all of its accounts are gone
```

### Requirement: The new tables are closed to the direct Data API

The system MUST NOT expose `property_units` or `property_accounts` through the Supabase Data API: the `anon` and `authenticated` grants on both tables MUST be revoked, and Row Level Security policies MUST exist on both tables as defense if that path is ever re-enabled. The app routes remain the only writer. A direct Data API request carrying a landlord's access token MUST be refused.

#### Scenario: A direct Data API request to the new tables is refused

```gherkin
Given a landlord's access token
When the client queries the property_units or property_accounts table directly through the Supabase Data API
Then the request is refused
And no rows are returned
```

### Requirement: Units and accounts are managed on the property surface

The Properties UI MUST display a property's units and accounts, MUST let the signed-in landlord add, rename, and delete units, and MUST let the landlord add, edit, and delete property-level or unit-level accounts with label, provider, account number, meter number, and notes. The property create form MUST allow initial units and accounts, and an existing property MUST be editable after creation. Blank optional fields MUST render as absent rather than as null text. Units and accounts that the landlord cannot see MUST not appear for another owner.

#### Scenario: A landlord records utility accounts from the Properties surface

```gherkin
Given a signed-in landlord opens the property create form
When the landlord fills the property, adds a unit, and enters a Water account with account number and meter number
Then the property appears in the register
And opening its details shows the unit and the account details
```

#### Scenario: An existing account is edited and deleted on the property surface

```gherkin
Given a property has an Electricity account
When the landlord edits its provider and account number and saves
Then the property surface shows the updated details
When the landlord deletes the account
Then the account no longer appears
```
