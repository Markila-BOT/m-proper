# property-due-status Specification

## Purpose

Defines the Properties register's due-day reading: showing when each property's next payment or rent is due and marking a property Delayed when a pending payment reminder has passed its due date, using the existing owner-scoped payment reminders and the Local-Date Rule.

## Requirements

### Requirement: The register shows each property's nearest due day

For every property that has at least one **Payment reminder** with a pending **Occurrence**, the Properties register MUST show the nearest pending due date's day of the month and the reminder's **Payment label** name. The reading MUST come from the authenticated owner's existing payment reminders and MUST NOT expose another owner's reminder. When a property has no reminders or no pending occurrence, the register MUST show an honest empty mark rather than a fabricated day. The day MUST be derived from the stored calendar date `YYYY-MM-DD`, never from a UTC instant.

#### Scenario: A property with a pending reminder shows its due day

```gherkin
Given a signed-in landlord owns a property with a monthly payment reminder labelled "Rent" due on the 15th
When the landlord opens the Properties register
Then that property's line shows the 15th as its due day
And the line names "Rent" as the reminder
```

#### Scenario: A property with no pending reminder shows an empty mark

```gherkin
Given a signed-in landlord owns a property with no payment reminders
When the landlord opens the Properties register
Then that property's line shows an empty due mark
And no due day is invented
```

#### Scenario: Another owner's reminder never appears

```gherkin
Given landlord A owns a reminder for their property
When landlord B opens the Properties register
Then B's property lines show only B's reminders
And A's reminder day is absent
```

### Requirement: A missed payment marks the property Delayed

The register MUST mark a property Delayed when any of its payment reminders has a pending occurrence whose due date is before the browser's local today. The delayed mark MUST include a stamp-colored alert icon, the word "Delayed", and the number of the property's reminders that are past due. A pending occurrence due today or later MUST NOT mark the property Delayed. The delayed state MUST use the browser's local calendar day, consistent with the Reminders history's **Overdue** rule.

#### Scenario: A past-due reminder marks the property delayed

```gherkin
Given a property has a pending reminder that was due before today
When the landlord opens the Properties register
Then that property's line shows the alert icon and "Delayed"
And the line shows how many of its reminders are past due
```

#### Scenario: A reminder due today is not delayed

```gherkin
Given a property has a pending reminder due today
When the landlord opens the Properties register
Then that property's line shows today's day of the month
And it does not show the delayed mark
```

#### Scenario: A paid reminder is not delayed

```gherkin
Given a property's reminder occurrence is paid
When the landlord opens the Properties register
Then that property's line does not mark the reminder delayed
```

### Requirement: Multiple reminders summarize to the nearest due and the delay count

When a property has more than one payment reminder with a pending occurrence, the register MUST show only the nearest due item (the earliest pending due date) and, when any are past due, the count of past-due reminders. The register MUST NOT list every due day on the property line.

#### Scenario: Two reminders show the nearest due day

```gherkin
Given a property has a "Rent" reminder due on the 5th and a "Realty Tax" reminder due on the 20th
When the landlord opens the Properties register
Then the property line shows the 5th as its nearest due day
And the line does not list both due days
```

#### Scenario: Multiple missed reminders show the count

```gherkin
Given a property has two reminders whose pending due dates are before today
When the landlord opens the Properties register
Then the property line is marked Delayed
And the line says two reminders are past due
```

### Requirement: The due reading is honest while loading or unavailable

While the payment reminders are loading, the register MUST NOT report a property as having no due date. When the payment reminders fetch fails, the register MUST name that due dates are unavailable and MUST NOT show an empty mark or Delayed state as if the schedule were known. A failure of the properties or ledger fetch keeps its existing handling.

#### Scenario: A reminders failure is named, not shown as no due date

```gherkin
Given the payment reminders API is unreachable
When the landlord opens the Properties register
Then each property's due reading says due dates are unavailable
And no property is marked Delayed from an unknown schedule
And no property is shown as having no reminders
```

#### Scenario: Loading does not claim an empty schedule

```gherkin
Given the payment reminders are still loading
When the landlord opens the Properties register
Then the due reading shows its loading state
And it does not show the empty due mark
```

### Requirement: The due and delayed mark are accessible

The due and delayed mark MUST be readable by assistive technology, not carried by color or icon alone. The alert icon MUST be decorative with the word "Delayed" and a count available as text, and the due cell MUST expose the nearest due day and reminder label in its accessible name or visible text.

#### Scenario: A delayed property is announced in words

```gherkin
Given a property is marked Delayed with one past-due reminder
When a screen-reader user reads that property's line
Then the line announces "Delayed" and that one reminder is past due
And the alert icon alone is not the only signal
```
