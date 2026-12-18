# properties Specification

## Purpose

Defines the HTTP contract for creating, listing, and deleting landlord properties persisted in Postgres.

## Requirements

### Requirement: List properties

The system MUST require a valid **Access token** and MUST expose an HTTP endpoint that returns only the authenticated owner's properties, ordered with active properties first and then by creation date newest-first. Each property MUST include id, name, address, type, `units` as an array of the property's **Property unit** records (id, name), `accounts` as an array of the property's **Property account** records (id, unitId or null, label, provider, accountNumber, meterNumber, notes), isActive, and createdAt; the **Owner ID** MUST NOT appear in the response. Units and accounts MUST appear in a stable creation order. The response MUST use a JSON envelope with `success`, `message`, and `data` (array of properties). An unauthenticated request MUST return 401 with `success: false`.

#### Scenario: Successful list

```gherkin
Given a signed-in landlord owns properties
When the client requests the properties list
Then the system returns HTTP 200 with success true
And data contains only that owner's ordered properties
And each property carries its units array and accounts array
```

#### Scenario: Empty list

```gherkin
Given a signed-in landlord owns no properties
When the client requests the properties list
Then the system returns HTTP 200 with success true
And data is an empty array
```

#### Scenario: A list never includes another owner's property

```gherkin
Given two landlord accounts own different properties
When one landlord requests the properties list
Then the response contains only that landlord's rows
And the other landlord's rows are absent
And their units and accounts are absent
```

### Requirement: Delete property

The system MUST require a valid access token and MUST accept an HTTP DELETE by property id. On success it MUST remove the property only when it belongs to the authenticated owner and return `success: true`. A property owned by another landlord MUST return HTTP 404, the same as an unknown id, so existence does not leak. When the id is missing from the request path the system MUST return HTTP 400 with `success: false`. An unauthenticated request MUST return 401.

#### Scenario: Successful delete

```gherkin
Given a signed-in landlord deletes a property it owns by id
Then the system removes the property
And the response carries success true
```

#### Scenario: Missing id

```gherkin
Given a signed-in client calls delete without a property id
Then the response is HTTP 400 with success false
```

#### Scenario: Another owner's property is not deleted

```gherkin
Given a property belongs to another landlord
When the signed-in landlord deletes that id
Then the response is HTTP 404 with success false
And the property remains
```

### Requirement: Create property

The system MUST require a valid access token and MUST accept an HTTP POST with JSON body containing required fields `name`, `address`, and `type`, and optional fields `isActive`, `units`, and `accounts`. Valid `type` values MUST be one of `residential`, `commercial`, or `lot`. Supplied `units` MUST be an array of objects each with a non-empty `name` and optional nested `accounts`; supplied top-level `accounts` MUST be an array of account objects with a non-empty `label` and optional `provider`, `accountNumber`, `meterNumber`, and `notes`. Initial units and accounts MUST be persisted with the property in one transaction, so any invalid unit or account rejects the whole request. The **Owner ID** MUST be derived from the verified subject; any client-supplied owner MUST be ignored. On success the system MUST persist the property and return HTTP 201 with `success: true` and the created property in `data`, including its units and accounts. Missing required fields, an invalid type, a blank unit name, a duplicate unit name, or a blank account label MUST return HTTP 400 with `success: false`. A numeric legacy `units` count MUST NOT be stored; if a non-array `units` value is supplied it MUST return HTTP 400 with `success: false`. An unauthenticated request MUST return 401.

#### Scenario: Successful create

```gherkin
Given a signed-in landlord posts a valid property payload
Then the system persists the property for that owner
And the response is HTTP 201 with success true and the created property in data
And another landlord cannot see the created property
```

#### Scenario: Successful create with initial units and accounts

```gherkin
Given a signed-in landlord posts a valid property payload with units and accounts
Then the system persists the property with those units and accounts
And the response is HTTP 201 with success true and the created property carrying them in data
```

#### Scenario: Missing required fields

```gherkin
Given a signed-in client posts a payload missing name, address, or type
Then the response is HTTP 400 with success false
And no property is persisted
```

#### Scenario: Invalid property type

```gherkin
Given a signed-in client posts a property with a type outside residential, commercial, or lot
Then the response is HTTP 400 with success false
And no property is persisted
```

#### Scenario: Units below zero is rejected

```gherkin
Given a signed-in client posts a valid property payload whose units value is a negative number
Then the response is HTTP 400 with success false
And no property is persisted
```

#### Scenario: A numeric units count is rejected

```gherkin
Given a signed-in client posts a valid property payload whose units value is a number
Then the response is HTTP 400 with success false
And no property is persisted
```

#### Scenario: A rejected initial account rejects the property

```gherkin
Given a signed-in client posts a valid property payload with an account whose label is blank
Then the response is HTTP 400 with success false
And no property, unit, or account is persisted
```

#### Scenario: An unauthenticated create is rejected

```gherkin
Given a request has no access token
When the client posts a valid property payload
Then the response is HTTP 401 with success false
And no property is persisted
```

### Requirement: Owned tables are closed to the direct Data API

The system MUST NOT expose owned tables through the Supabase Data API: the project disables the Data API, and the `anon` and `authenticated` grants on `properties` are revoked. Row Level Security policies MUST exist on `properties` as defense if that path is ever re-enabled. The Rust API remains the only writer. A direct Data API request carrying a landlord's access token MUST be refused.

#### Scenario: A direct Data API request is refused

```gherkin
Given a landlord's access token
When the client queries the properties table directly through the Supabase Data API
Then the request is refused
And no property rows are returned
```

### Requirement: Deleting a property deletes its ledger entries

Deleting a property MUST hard-delete the property and its **Ledger entry** rows in the same database transaction through the foreign-key cascade. The web confirmation MUST name the ledger entries that will be lost.

#### Scenario: A property's ledger entries are deleted with it

```gherkin
Given a property has ledger entries
When the operator deletes the property
Then the property is gone
And its ledger entries are gone with it
And another property's entries remain
```

### Requirement: Deleting a property removes its payment records

Only the property's own landlord can delete it (the owner rule from `landlord-accounts`), and the cascade removes only that landlord's reminders and occurrences.

Deleting a property MUST delete its **Payment reminder**s and their **Occurrence**s in the same transaction. The property and its payment records are removed together or not at all.

#### Scenario: A property's reminders and history are deleted with it

```gherkin
Given a property has a payment reminder with occurrences
When the operator deletes the property
Then the property is gone
And its reminder is gone
And the reminder's occurrences are gone with it
```

### Requirement: Update property

The system MUST require a valid access token and MUST accept an HTTP PATCH by property id with a JSON body containing any of `name`, `address`, `type`, and `isActive`. The system MUST validate the supplied fields with the same rules as create and MUST update only the authenticated owner's property. On success it MUST return HTTP 200 with `success: true` and the updated property in `data`, including its units and accounts. A missing or invalid id, an empty update, or an invalid field MUST return HTTP 400 with `success: false`. A property owned by another landlord MUST return HTTP 404, the same as an unknown id. An unauthenticated request MUST return 401.

#### Scenario: A property is updated

```gherkin
Given a signed-in landlord owns a property
When the landlord updates its name, address, type, or active flag
Then the response is HTTP 200 with success true and the updated property in data
And the property list shows the updated fields
```

#### Scenario: An invalid update is rejected

```gherkin
Given a signed-in landlord owns a property
When the landlord updates it with an invalid field value
Then the response is HTTP 400 with success false
And the property is unchanged
```

#### Scenario: Another owner's property is not updated

```gherkin
Given a property belongs to another landlord
When the signed-in landlord patches that property id
Then the response is HTTP 404 with success false
And the property remains unchanged
```

### Requirement: Deleting a property removes its units and accounts

Deleting a property MUST delete its **Property unit**s and all of its **Property account**s, whether attached to the property or to a unit, in the same database transaction. The property delete confirmation MUST name the units and accounts that will be deleted with it.

#### Scenario: A property's units and accounts are deleted with it

```gherkin
Given a property has units and accounts
When the landlord deletes the property
Then the property is gone
And its units are gone
And all of its accounts are gone
And another property's accounts remain
```

#### Scenario: The confirmation names the units and accounts loss

```gherkin
Given a property has units and accounts
When the landlord asks to delete the property
Then the confirmation names the units and accounts that will be deleted
```
