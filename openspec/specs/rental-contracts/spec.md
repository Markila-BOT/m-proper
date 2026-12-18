# rental-contracts Specification

## Purpose

Defines the one-off Rental contract generator: choosing one property or unit owned by the signed-in landlord, capturing the dynamic Lessor/Lessee, term, and rent fields, substituting them safely into the landlord-supplied Contract template, and downloading a printable PDF on demand with no stored contract record.

## Requirements

### Requirement: A rental contract targets exactly one owned property or unit

The rental contract form MUST let the signed-in landlord select exactly one target: a property or one of its **Property unit**s, using only the properties and units returned for that landlord. The selected target's name, address, and unit name (when a unit is selected) MUST prefill the contract template, and the form MUST expose an editable contract address field prefilled from the selected property's address so the landlord can override it manually. The form MUST NOT allow selecting another landlord's property or unit, and MUST NOT generate a contract before a target is selected.

#### Scenario: A property is selected as the contract target

```gherkin
Given a signed-in landlord owns a property with no units
When the landlord selects that property in the rental contract form
Then the form uses that property's name and address for the contract
And the contract address field is prefilled from the property address
And no other landlord's property is offered
```

#### Scenario: A unit is selected as the contract target

```gherkin
Given a signed-in landlord owns a property with units
When the landlord selects one unit as the contract target
Then the form uses that property's name and address plus that unit's name for the contract
And only one property or unit is targeted
```

#### Scenario: The contract address can be manually overridden

```gherkin
Given a signed-in landlord selected a contract target
When the landlord edits the contract address field
Then the generated contract uses the edited address
And the selected property and unit remain the target
```

#### Scenario: Generating without a target is refused

```gherkin
Given the rental contract form has no target selected
When the landlord attempts to download the contract
Then the form names the missing target
And no PDF is downloaded
```

### Requirement: The form captures the dynamic contract fields

The rental contract form MUST capture **Lessor** details (full name, ID type, ID number), one or more **Lessees** (each with full name, ID type, and ID number), the contract year from and year to, the month the contract starts and ends, the monthly rental amount in pesos, the contract address, and modifiable percentages for arrears interest (default 3), escalation (default 6), and attorney's fee (default 25). The landlord MUST be able to add and remove multiple Lessees. Required fields MUST be trimmed before use. The contract year from and year to MUST be four-digit years with year to not earlier than year from; start and end months MUST be real months from January to December; the monthly rental amount MUST be greater than zero with at most two decimal places; percentages MUST be numbers from 0 to 100 with at most two decimal places; and the contract address MUST be non-empty. Any missing or invalid field MUST prevent download and show a message naming the field and the fix.

The form MUST derive: the deposit and advance as 2 × monthly rental amount; the escalation amount as monthly rental amount × escalation percent ÷ 100; the escalation start month and year as the month after the contract start (December rolling into January of the next year); and the attorney-fee minimum as one month's monthly rental amount. Changing the rent or any percentage MUST change the derived contract values.

#### Scenario: A complete contract with multiple Lessees is accepted

```gherkin
Given a signed-in landlord owns a property
When the landlord fills the Lessor name and ID details
And adds two Lessees with their names and ID details
And sets the contract years from 2026 to 2027, the start month to June, the end month to December, the monthly rental amount to 15000, and valid percentages
Then the form accepts the fields as valid
And the two Lessees are kept separately in the contract data
```

#### Scenario: Computed amounts follow the rent and percentages

```gherkin
Given the landlord sets the monthly rental amount to 15000, arrears interest to 4%, escalation to 5%, and attorney's fee to 20%
And sets the contract start to January 2026
Then the derived deposit and advance is 30000
And the escalation amount is 750
And the escalation start is February 2026
And the attorney-fee minimum is 15000
```

#### Scenario: Multiple Lessees can be added and removed

```gherkin
Given the rental contract form has one Lessee row
When the landlord adds another Lessee row
Then the form shows two Lessee rows
When the landlord removes the second Lessee row
Then the form shows one Lessee row
```

#### Scenario: A missing Lessor or Lessee is rejected

```gherkin
Given the rental contract form has a valid target and term
When the landlord leaves the Lessor name blank or removes all Lessees
Then the form names the missing party field
And no PDF is downloaded
```

#### Scenario: An invalid term or amount is rejected

```gherkin
Given the rental contract form has valid party details
When the landlord sets the end year before the start year, uses month 13, enters a zero, negative, or three-decimal rental amount, or enters a percentage outside 0 to 100
Then the form names the invalid field and the fix
And no PDF is downloaded
```

### Requirement: Dynamic fields are substituted into the Contract template safely

The system MUST render the landlord-supplied **Contract template** with the dynamic fields of the current form: Lessor name and ID details, every Lessee name and ID details, contract year from and year to, start and end months, monthly rental amount, contract address, selected property/unit name, arrears-interest/escalation/attorney-fee percentages, and the derived deposit/advance, escalation amount, escalation start month/year, and attorney-fee minimum. Every dynamic value MUST be treated as plain text so a value containing markup or template-like text cannot inject markup, scripts, or extra placeholders into the document. The template MUST contain placeholders for every dynamic field; a missing required placeholder in the template MUST fail the generation check rather than silently omitting a field.

#### Scenario: All dynamic fields appear in the generated contract

```gherkin
Given a valid rental contract form for a unit
When the contract is rendered
Then the document shows the Lessor name and ID details
And shows every Lessee name and ID details
And shows the selected property and unit, contract address, the year from and to, the start and end months, and the formatted monthly rental amount
And shows the percentages and derived amounts and escalation start
```

#### Scenario: Markup in a name is rendered as text

```gherkin
Given a Lessee name containing script-like markup
When the contract is rendered
Then the markup appears as literal text in the document
And no executable content or extra placeholder substitution is produced
```

#### Scenario: A template missing a required placeholder fails generation

```gherkin
Given the Contract template lacks a placeholder for the monthly rental amount
When the generation check runs
Then the check fails naming the missing placeholder
And no silent omission is accepted
```

### Requirement: Download is an on-demand printable PDF with no stored record

The system MUST generate a printable A4 PDF on demand when the landlord submits a valid rental contract form, and MUST deliver it through the browser as a downloadable PDF file with a descriptive filename. Generation MUST happen in the browser from the bundled template and the current form state: the form data MUST NOT be sent to an API route, written to the database, or kept in browser persistence such as local or session storage. Reloading or leaving the form MUST discard the entered details, and the only lasting output is the downloaded file. Generation MUST NOT log Lessor or Lessee ID details. An authenticated-landlord check MUST gate the Contracts surface; a signed-out visitor MUST be sent to sign-in with the Contracts route as the return target.

#### Scenario: A valid form downloads a PDF

```gherkin
Given a signed-in landlord filled a valid rental contract form
When the landlord clicks download
Then a valid PDF file is downloaded with a descriptive filename
And the form remains available for another download
```

#### Scenario: Nothing is stored after leaving the form

```gherkin
Given a signed-in landlord filled Lessor and Lessee ID details
When the landlord reloads the page or leaves the Contracts route
And returns to the form
Then the form fields are empty
And local storage, session storage, and the database hold no contract record
```

#### Scenario: Generation does not send ID details over the network

```gherkin
Given a signed-in landlord filled a valid rental contract form
When the landlord triggers the download
Then no request carrying the Lessor or Lessee details is sent to the API
And no console log contains those ID details
```

#### Scenario: A signed-out visitor cannot open Contracts

```gherkin
Given a visitor with no session
When the visitor opens /contracts
Then the app sends them to sign-in with /contracts as the return target
And the contract form does not render
```

### Requirement: The contract form preloads the target's current lessees

When the landlord selects a property or unit on the rental contract form, the form MUST preload that target's **Current lessee**s from the saved **Property lessee** records, including each lessee's full name, ID type, and ID number. The lease period determines which lessees are current; it is not a contract-form field. Contact number and previous address are not preloaded into the contract form. The preloaded rows MUST remain editable and removable for that contract. When the target has no current lessee, the form MUST start with an empty Lessee row rather than inventing a lessee. When the lessee fetch fails, the form MUST still allow manual Lessee entry and MUST name that saved lessees could not be loaded. Selecting a different property or unit MUST replace the prefill with that target's current lessees.

#### Scenario: Saved current lessees fill the contract form

```gherkin
Given a property has two current lessees with names and ID details
When the landlord selects that property on the rental contract form
Then the form shows those two Lessee rows with their names and ID details
And the landlord can edit or remove either row before downloading
```

#### Scenario: A target with no current lessee starts empty

```gherkin
Given a unit has no current lessee
When the landlord selects that unit on the rental contract form
Then the form shows one blank Lessee row
And no lessee details are invented from the lease history
```

#### Scenario: Switching the target replaces the prefill

```gherkin
Given a property and one of its units have different current lessees
When the landlord switches the contract target between them
Then the Lessee rows show only the newly selected target's current lessees
```

#### Scenario: A lessee fetch failure does not block manual entry

```gherkin
Given the saved lessees cannot be loaded
When the landlord selects a contract target
Then the form names that saved lessees could not be loaded
And the landlord can still enter Lessee details manually
```
