# web-app

## Purpose

Adds the Contracts route and navigation tab plus the rental contract form and download surface inside the signed-in shell. Every existing shell, ledger, properties, reminders, settings, and unreachable-state behavior stands.

## ADDED Requirements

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
