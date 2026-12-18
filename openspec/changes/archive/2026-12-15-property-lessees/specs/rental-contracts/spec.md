# rental-contracts

## Purpose

Extends the rental contract form with the saved current lessees of the selected property or unit as a prefill. Every existing contract-target, validation, template-substitution, download, and no-storage behavior stands.

## ADDED Requirements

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
