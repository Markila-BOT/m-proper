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

export type Property = {
  id: string
  name: string
  address: string
  type: PropertyType
  units?: number
  isActive: boolean
  createdAt: string
}

export type CreatePropertyRequest = {
  name: string
  address: string
  type: PropertyType
  units?: number
  isActive?: boolean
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
