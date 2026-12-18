| Term | Definition | Use When | Avoid |
| --- | --- | --- | --- |
| Property lessee | A person renting a property or one of its units, recorded with full name, ID type, ID number, optional contact number and previous address, and lease period; current when the local today falls within that period. | Describing a tenant record, current occupancy, or the contract form's prefill. | "Tenant account" (there is no login), "Occupant" (unless they are the lessee) |
| Current lessee | A property lessee whose lease start is on or before the local today and whose lease end is null or on/after the local today. | Describing occupancy now or what the contract form preloads. | "Active flag" (current is derived, not stored) |
| Lease period | The start date and optional end date that make a property lessee current, past, or future. | Describing a lessee's term. | "Contract term" (the rental contract's year fields are separate) |
| Due status | The Properties register's reading of a property's nearest pending payment-reminder due day, plus a Delayed mark when a pending date has passed the local today. | Describing the register's due-day cell or its delayed summary. | "Rent schedule" (rent is one reminder label, not a separate schedule) |
| Delayed | A property's due status when at least one of its payment reminders has a pending occurrence due before the browser's local today; shown with an alert icon, the word, and the past-due count. | Describing a missed payment/rent on the Properties register. | "Late fee", "Overdue" (reserved for one occurrence in the reminder history) |
| Rental contract | A one-off, generated lease document for one property or unit, filled from the landlord's template and the contract form; downloaded as a PDF and never stored. | Describing the generated document or the Contracts surface. | "Agreement record", "saved contract" |
| Contract template | The landlord-supplied, tokenized document asset whose placeholders are replaced with the rental contract form's dynamic fields. | Describing the layout/wording asset or its placeholder tokens. | "Formatter" |
| Property unit | A named rentable or billable division of a property (for example "Unit 1") that can hold its own utility and tax accounts. | Describing one unit of a multi-unit property or scoping an account to a unit. | "Room" when the property record is meant |
| Property account | A utility or tax identifier recorded for a property or one of its units: a label, optional provider, account number, meter number, and notes. | Describing electricity, water, internet, or property-tax account details. | "Utility bill" (that is an expense), "Meter" alone (one field of an account) |
| Payment reminder | A property-linked recurring obligation, such as realty tax, whose due dates and amounts are tracked until paid. | Describing the trackable obligation itself. | "Bill", "subscription" |
| Occurrence | One due date of a payment reminder, carrying an expected amount and a pending, paid, or skipped status. | Referring to a single scheduled due date. | "Instance", "installment" |
| Payment label | A settings-managed name for a kind of payment (for example, Realty Tax) that can map to a ledger category. | Naming the picklist entry or the reminder's kind. | "Tag", "type" (reserved for other meanings) |
| Expected amount | The amount an occurrence is due for on its date; editable per occurrence so 2026 can differ from 2027. | Describing the scheduled price before payment. | "Due price" |
| Paid amount | The amount actually paid for an occurrence, defaulting to the expected amount, recorded with its paid date. | Describing the actual payment in the history. | "Actual price" |
| Recurrence | The rule — monthly, quarterly, annual, or one-off — that generates occurrences from an anchor date and due day. | Describing how dates are generated. | "Schedule" (the schedule is the generated result) |
| Due day | The day of the month an occurrence falls due; it clamps to the month's last day. | Describing the monthly anchor. | "Payment date" |
| Overdue | A pending occurrence whose due date has passed; an in-app state, never a transaction. | Describing the reminder's past-due state. | "Late fee" |
| Skipped occurrence | A due date the landlord decided not to pay, preserved in the history. | Describing a deliberate non-payment. | "Cancelled" |
| Linked expense | The ledger transaction a paid occurrence points to, created from the paid amount and date. | Describing the optional ledger record of a payment. | "Auto-expense" (it is user-confirmed) |
| Last-payment seed | The reminder form's offer of the most recent matching ledger payment as a starting amount. | Describing the prefill convenience. | "Auto-fill" |
| Payment history | The ordered record of a reminder's occurrences, expected and paid amounts, and statuses. | Describing the auditable record. | "Log" |
| Landlord account | A Supabase Auth user who owns a portfolio of properties and payment records. | Describing the identity that signs in. | "User" (too generic) |
| Portfolio | Every property and record owned by one landlord account. | Describing the scope one account sees. | "Tenant" (reserved for rental tenants) |
| Sign-up | Creating a landlord account with an email and password, confirmed by email. | Describing first-time account creation. | "Registration" (prefer the product word) |
| Sign-in | Authenticating an account and starting a cookie-backed session. | Describing login. | "Log on" |
| Session | The cookie-backed Supabase session that keeps a landlord signed in across requests. | Describing persistence of identity. | "Login token" |
| Password reset | The emailed recovery flow that lets a landlord choose a new password. | Describing recovery. | "Forgot password" (the control, not the flow) |
| Bootstrap owner | The landlord account that receives the existing unowned records in the tenancy migration. | Describing the one-time data migration. | "Default user" |
| Owner scope | The rule that every property and record belongs to exactly one landlord account. | Describing tenancy and isolation. | "User filter" |
| Ledger entry | One income or expense line owned by a landlord account. | Describing a transaction row. | "Record" (the ledger is the record) |
| Local ledger | The retired browser-only transaction store; its entries are discarded, not imported. | Describing the pre-server ledger and its retirement. | "Offline ledger" |
