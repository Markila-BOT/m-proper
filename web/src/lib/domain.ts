// web/src/lib/domain.ts
// Domain constants previously in shared/ — kept local to the web app.

export const PROPERTY_TYPE = {
  RESIDENTIAL: 'residential',
  COMMERCIAL: 'commercial',
  LOT: 'lot',
} as const

export type PropertyType = (typeof PROPERTY_TYPE)[keyof typeof PROPERTY_TYPE]

export const TRANSACTION_TYPE = {
  INCOME: 'income',
  EXPENSE: 'expense',
} as const

export type TransactionType =
  (typeof TRANSACTION_TYPE)[keyof typeof TRANSACTION_TYPE]

export const PROPERTY_TYPE_LABELS = {
  [PROPERTY_TYPE.RESIDENTIAL]: 'Residential',
  [PROPERTY_TYPE.COMMERCIAL]: 'Commercial',
  [PROPERTY_TYPE.LOT]: 'Lot',
} as const

export const TRANSACTION_TYPE_LABELS = {
  [TRANSACTION_TYPE.INCOME]: 'Income',
  [TRANSACTION_TYPE.EXPENSE]: 'Expense',
} as const

export type PropertyUnit = {
  id: string
  propertyId: string
  name: string
  createdAt: string
  updatedAt: string
}

export type PropertyAccount = {
  id: string
  propertyId: string
  unitId: string | null
  label: string
  provider: string | null
  accountNumber: string | null
  meterNumber: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

export type PropertyLessee = {
  id: string
  propertyId: string
  unitId: string | null
  fullName: string
  idType: string
  idNumber: string
  contactNumber: string | null
  previousAddress: string | null
  leaseStart: string
  leaseEnd: string | null
  createdAt: string
  updatedAt: string
}

export type Property = {
  id: string
  name: string
  address: string
  type: PropertyType
  units: PropertyUnit[]
  accounts: PropertyAccount[]
  isActive: boolean
  createdAt: string
}

export type UpdatePropertyRequest = {
  name?: string
  address?: string
  type?: PropertyType
  isActive?: boolean
}

export type CreatePropertyAccountInput = {
  label: string
  provider?: string | null
  accountNumber?: string | null
  meterNumber?: string | null
  notes?: string | null
}

export type CreatePropertyUnitInput = {
  name: string
  accounts?: CreatePropertyAccountInput[]
}

export type CreatePropertyRequest = {
  name: string
  address: string
  type: PropertyType
  isActive?: boolean
  units?: CreatePropertyUnitInput[]
  accounts?: CreatePropertyAccountInput[]
}

export type CreatePropertyUnitRequest = {
  propertyId: string
  name: string
}

export type UpdatePropertyUnitRequest = {
  name: string
}

export type CreatePropertyAccountRequest = CreatePropertyAccountInput & {
  propertyId: string
  unitId?: string | null
}

export type UpdatePropertyAccountRequest = {
  label?: string
  provider?: string | null
  accountNumber?: string | null
  meterNumber?: string | null
  notes?: string | null
  unitId?: string | null
}

export type CreatePropertyLesseeRequest = {
  propertyId: string
  unitId?: string | null
  fullName: string
  idType: string
  idNumber: string
  contactNumber?: string | null
  previousAddress?: string | null
  leaseStart: string
  leaseEnd?: string | null
}

export type UpdatePropertyLesseeRequest = {
  unitId?: string | null
  fullName?: string
  idType?: string
  idNumber?: string
  contactNumber?: string | null
  previousAddress?: string | null
  leaseStart?: string
  leaseEnd?: string | null
}

/**
 * The wire ledger entry: the fields the `/api/transactions` routes return.
 * Owner is absent in every convention, and the amount is a JSON number whose
 * scale fits `numeric(12,2)`.
 */
export type Transaction = {
  id: string
  propertyId: string
  date: string
  description: string
  category: string
  type: TransactionType
  amount: number
  createdAt: string
}

/**
 * The POST body `/api/transactions` accepts. The owner is never read from it;
 * an `id` is honoured only when it is a UUID, which is how ledger restore stays
 * idempotent.
 */
export type CreateTransactionRequest = {
  id?: string
  propertyId: string
  date: string
  description: string
  category: string
  type: TransactionType
  amount: number
}

// Payment reminders (design decision 3). A label's category and an occurrence's
// ledger id are cross-store references, not foreign keys.

export const REMINDER_FREQUENCY = {
  MONTHLY: 'monthly',
  QUARTERLY: 'quarterly',
  ANNUAL: 'annual',
  ONE_OFF: 'one_off',
} as const

export type ReminderFrequency =
  (typeof REMINDER_FREQUENCY)[keyof typeof REMINDER_FREQUENCY]

export const OCCURRENCE_STATUS = {
  PENDING: 'pending',
  PAID: 'paid',
  SKIPPED: 'skipped',
} as const

export type OccurrenceStatus =
  (typeof OCCURRENCE_STATUS)[keyof typeof OCCURRENCE_STATUS]

/** A picklist entry; `category` is the mapped expense-category name, or null. */
export type PaymentLabel = {
  id: string
  name: string
  category: string | null
  usageCount: number
  createdAt: string
  updatedAt: string
}

export type CreatePaymentLabelRequest = {
  name: string
  category?: string | null
}

export type UpdatePaymentLabelRequest = {
  name?: string
  category?: string | null
}

/**
 * The wire reminder: its property and label names, the recurrence, the default
 * expected amount, the next pending due date, and the horizon generation
 * currently reaches. `endDate` null means open-ended.
 */
export type PaymentReminder = {
  id: string
  propertyId: string
  propertyName: string
  labelId: string
  labelName: string
  frequency: ReminderFrequency
  startDate: string
  endDate: string | null
  dueDay: number
  defaultAmount: number
  notes: string | null
  nextDueDate: string | null
  horizonEnd: string
  createdAt: string
  updatedAt: string
}

/** A reminder read by id carries its materialized occurrences. */
export type PaymentReminderDetail = PaymentReminder & {
  occurrences: PaymentOccurrence[]
}

export type PaymentOccurrence = {
  id: string
  reminderId: string
  dueDate: string
  expectedAmount: number
  status: OccurrenceStatus
  paidDate: string | null
  paidAmount: number | null
  linkedTransactionId: string | null
  createdAt: string
  updatedAt: string
}

/**
 * The POST body `/api/payment-reminders` accepts. `today` is the browser's
 * local calendar date, which bounds an open-ended generation horizon; the API
 * falls back to its own date.
 */
export type CreatePaymentReminderRequest = {
  propertyId: string
  labelId: string
  frequency: ReminderFrequency
  startDate: string
  endDate?: string | null
  dueDay: number
  defaultAmount: number
  notes?: string | null
  today?: string
}

export type UpdatePaymentReminderRequest = {
  frequency?: ReminderFrequency
  startDate?: string
  endDate?: string | null
  dueDay?: number
  defaultAmount?: number
  notes?: string | null
  today?: string
}

export type UpdatePaymentOccurrenceRequest = {
  expectedAmount?: number
  status?: OccurrenceStatus
  paidDate?: string | null
  paidAmount?: number | null
  linkedTransactionId?: string | null
  today?: string
}
