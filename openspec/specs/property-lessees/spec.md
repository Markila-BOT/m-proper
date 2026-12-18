# property-lessees Specification

## Purpose

Defines owner-scoped **Property lessee** records attached to a property or one of its units: full name, ID type, ID number, optional contact number and previous address, and lease period; the derived current/past/future reading; CRUD and cascade rules; RLS defense; and the property/unit surfaces that show who is renting now.

## Requirements

### Requirement: Lessee records are owner-scoped and lease-period based

Every **Property lessee** MUST belong to exactly one **Landlord account**, one property, and either no unit (property-level) or one of that property's units. A lessee MUST carry a trimmed non-empty full name, ID type, ID number, a valid lease start date, and an optional lease end date that is on or after the start date. A lessee MAY carry an optional contact number and an optional previous address; both MUST be trimmed when supplied and stored and returned as null when absent or blank. The API MUST list only the authenticated owner's lessees, MUST derive the owner from the verified token, and MUST answer 401 when the identity is missing or invalid. Reading, updating, or deleting another landlord's lessee MUST answer 404 exactly as an unknown id does, so existence does not leak. A unit-scoped lessee MUST name a unit belonging to the same property; a cross-property or cross-owner unit MUST be refused.

#### Scenario: A current lessee is recorded for a property

```gherkin
Given a signed-in landlord owns a property
When the landlord adds a lessee with full name, ID type, ID number, contact number, previous address, and a lease start date in the past
Then the lessee is listed for that property with its contact number and previous address
And the lessee reads as current
```

#### Scenario: A unit-scoped lessee is recorded

```gherkin
Given a signed-in landlord owns a property with a unit
When the landlord adds a lessee to that unit
Then the unit shows the lessee as its current lessee
And the lessee is not listed as a property-level lessee
```

#### Scenario: Another landlord's lessee is invisible and immutable

```gherkin
Given landlord A owns a lessee record
When landlord B lists lessees
Then A's lessee is absent
When landlord B updates or deletes that lessee by id
Then the request answers 404 with success false
And A's lessee is unchanged
```

#### Scenario: An unauthenticated lessee request is refused

```gherkin
Given a lessee request with no access token
When the API answers
Then it answers 401 with the standard envelope
And nothing is read or written
```

### Requirement: Invalid lessee details are refused

The API MUST reject a missing or blank full name, ID type, or ID number; a lease start date that is not a real calendar date in `YYYY-MM-DD` form; and a lease end date before the start date. A blank optional end date, contact number, or previous address MUST be stored and returned as null; a non-string contact number or previous address MUST be refused with HTTP 400. An update MUST accept a partial change (including contact number and previous address), MUST reject an empty update, and MUST keep the record unchanged when validation fails.

#### Scenario: A lessee missing ID details is refused

```gherkin
Given a signed-in landlord owns a property
When the landlord adds a lessee with a blank ID number
Then the request answers 400 with success false
And no lessee is created
```

#### Scenario: An end date before the start date is refused

```gherkin
Given a signed-in landlord owns a property
When the landlord adds a lessee whose lease ends before it starts
Then the request answers 400 with success false
And no lessee is created
```

#### Scenario: Optional contact number and previous address may be omitted

```gherkin
Given a signed-in landlord owns a property
When the landlord adds a lessee with no contact number or previous address
Then the request answers 201 with success true
And the lessee is returned with null contact number and null previous address
```

#### Scenario: A lessee is edited

```gherkin
Given a property has a lessee named "Ada Reyes"
When the landlord changes the name, ID details, contact number, previous address, or lease period
Then the response returns the updated lessee
And the property's lessee list shows the new values
```

### Requirement: Current, future, and past lessees are derived from the lease period

The system MUST derive a lessee's current state from the browser's local today: current when the lease start is on or before today and the lease end is null or on/after today; future when the start is after today; past when the end is before today. Lease dates MUST be compared as stored calendar strings, never through a UTC instant. Past and future lessees MUST remain stored and visible as history rather than being deleted automatically when the lease ends. The API MUST return the lease dates so the client can derive these readings.

#### Scenario: An open-ended lessee stays current

```gherkin
Given a lessee's lease started before today and has no end date
When the landlord opens the lessee list
Then that lessee reads as current
```

#### Scenario: An ended lease becomes history

```gherkin
Given a lessee's lease ended before today
When the landlord opens the lessee list
Then that lessee reads as past
And the record remains available in the lease history
```

#### Scenario: A future lease is not current

```gherkin
Given a lessee's lease starts after today
When the landlord opens the lessee list
Then that lessee reads as future
And it is not counted among the current lessees
```

#### Scenario: A lease ending today is current

```gherkin
Given a lessee's lease end date is today
When the landlord opens the lessee list
Then that lessee reads as current
```

### Requirement: Deleting a property or unit cascades to its lessees

Deleting a property MUST delete all of its vertically scoped lessees, property-level and unit-level, in the same transaction. Deleting a unit MUST delete the lessees attached to that unit and MUST NOT delete property-level lessees or lessees attached to other units. The property delete confirmation MUST name the lessee records that will be deleted with the property.

#### Scenario: A property's lessees are deleted with it

```gherkin
Given a property has a property-level lessee and a unit-level lessee
When the landlord deletes the property
Then the property is gone
And both lessee records are gone
And another property's lessees remain
```

#### Scenario: Deleting a unit keeps property-level lessees

```gherkin
Given a property has a property-level lessee and two units each with a lessee
When the landlord deletes one unit
Then that unit's lessee is gone
And the property-level lessee remains
And the other unit's lessee remains
```

### Requirement: Lessees are closed to the direct Data API

The system MUST NOT expose `property_lessees` through the Supabase Data API: the `anon` and `authenticated` grants MUST be revoked, and Row Level Security policies MUST exist on the table as defense if that path is ever re-enabled. The app routes remain the only writer. A direct Data API request carrying a landlord's access token MUST be refused.

#### Scenario: A direct Data API request to lessees is refused

```gherkin
Given a landlord's access token
When the client queries the property_lessees table directly through the Supabase Data API
Then the request is refused
And no lessee rows are returned
```

### Requirement: The property and unit surfaces show current lessees and history

The Properties UI MUST show each property's and unit's current lessees with full name, ID type, ID number, contact number and previous address when present, and lease period, MUST let the signed-in landlord add, edit, and delete lessee records, and MUST keep past and future leases available as history. Blank optional contact number and previous address fields MUST be omitted from display rather than rendered as null text. A property or unit with no current lessee MUST say so honestly rather than showing a blank that could read as missing data. A lessees fetch failure MUST name the failed connection and recovery instead of showing an empty list, and lessee details MUST NOT appear in console logs.

#### Scenario: A property details view shows who is renting now

```gherkin
Given a property has a current lessee with contact number and previous address and a past lessee
When the landlord opens the property details
Then the current lessee is listed with name, ID type, ID number, contact number, previous address, and lease period
And the past lessee appears under the lease history
```

#### Scenario: A unitless property says it has no current lessee

```gherkin
Given a property has no current lessee
When the landlord opens the property details
Then the surface says there is no current lessee
And it does not show an empty unexplained list
```

#### Scenario: A failed lessee fetch is named

```gherkin
Given the lessees API is unreachable
When the landlord opens the property details
Then the surface names the failed connection and the recovery
And it does not show an empty current-lessee list as though the record were empty
```
