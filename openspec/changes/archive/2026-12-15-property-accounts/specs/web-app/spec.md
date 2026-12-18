# web-app

## Purpose

Extends the Properties surface so a landlord can create and edit properties with explicit units and flexible utility/tax accounts, and view those details on the register. Every existing shell, ledger, reminders, settings, and unreachable-state behavior stands.

## MODIFIED Requirements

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

## ADDED Requirements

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
