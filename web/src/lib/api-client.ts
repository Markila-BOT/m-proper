// web/src/lib/api-client.ts
// Hand-maintained client for the routes the app serves on its own origin
// (`/api/properties`, `/api/transactions`, `/api/payment-labels`,
// `/api/payment-reminders`, `/api/payment-occurrences` and their `/:id` items).
// There is no generated contract and no API host: the domain types here and the
// route handlers share `#/lib/domain`, so a shape drift fails the type check.

import type {
  CreatePaymentLabelRequest,
  CreatePaymentReminderRequest,
  CreatePropertyAccountRequest,
  CreatePropertyLesseeRequest,
  CreatePropertyRequest,
  CreatePropertyUnitRequest,
  CreateTransactionRequest,
  PaymentLabel,
  PaymentOccurrence,
  PaymentReminder,
  PaymentReminderDetail,
  Property,
  PropertyAccount,
  PropertyLessee,
  PropertyUnit,
  Transaction,
  UpdatePaymentLabelRequest,
  UpdatePaymentOccurrenceRequest,
  UpdatePaymentReminderRequest,
  UpdatePropertyAccountRequest,
  UpdatePropertyLesseeRequest,
  UpdatePropertyRequest,
  UpdatePropertyUnitRequest,
} from '#/lib/domain'

export type ApiEnvelope<T = unknown> = {
  message: string
  success: boolean
  data?: T
}

/**
 * A rejected API call, keeping the HTTP status the envelope arrived with.
 * The message stays the envelope's own voice (callers show it verbatim); the
 * status is what lets a delete tell "not there" (404) from "failed".
 */
export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * A delete's 404 means the row is not there — the delete's own goal — so the
 * ledger treats it as done. Every other rejection stays a failure.
 */
export function isAlreadyGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
}

// The properties routes live on the app's own origin (web-app spec "Property
// calls stay on the app's origin"), so there is no API host to configure. The
// browser sends its session cookie with every call; `credentials:
// 'same-origin'` states that intent rather than leaning on the default.
const UNREADABLE_RESPONSE =
  'The server sent an unreadable response. Try again shortly.'

async function parseEnvelope<T>(response: Response): Promise<ApiEnvelope<T>> {
  try {
    return (await response.json()) as ApiEnvelope<T>
  } catch {
    // A proxy's HTML page or an empty body is not an envelope. Rejecting here
    // keeps the failure in the app's own voice (and the query's error branch
    // mounts the unreachable state) instead of leaking a SyntaxError.
    throw new Error(UNREADABLE_RESPONSE)
  }
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, {
    ...init,
    credentials: 'same-origin',
  })
}

export const propertiesApi = {
  async getAll(): Promise<Property[]> {
    const response = await apiFetch('/api/properties')
    const result = await parseEnvelope<Property[]>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return result.data ?? []
  },

  async create(property: CreatePropertyRequest): Promise<Property> {
    const response = await apiFetch('/api/properties', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(property),
    })
    const result = await parseEnvelope<Property>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    if (!result.data) {
      throw new Error('No data returned from server')
    }
    return result.data
  },

  update(id: string, changes: UpdatePropertyRequest): Promise<Property> {
    return sendJson(`/api/properties/${id}`, 'PATCH', changes)
  },

  async delete(id: string): Promise<boolean> {
    const response = await apiFetch(`/api/properties/${id}`, {
      method: 'DELETE',
    })
    const result = await parseEnvelope(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return true
  },
}

async function deleteResource(path: string): Promise<boolean> {
  const response = await apiFetch(path, { method: 'DELETE' })
  const result = await parseEnvelope(response)
  if (!result.success) {
    throw new ApiError(result.message, response.status)
  }
  return true
}

export const propertyUnitsApi = {
  create(unit: CreatePropertyUnitRequest): Promise<PropertyUnit> {
    return sendJson('/api/property-units', 'POST', unit)
  },

  update(
    id: string,
    changes: UpdatePropertyUnitRequest,
  ): Promise<PropertyUnit> {
    return sendJson(`/api/property-units/${id}`, 'PATCH', changes)
  },

  remove(id: string): Promise<boolean> {
    return deleteResource(`/api/property-units/${id}`)
  },
}

export const propertyAccountsApi = {
  create(account: CreatePropertyAccountRequest): Promise<PropertyAccount> {
    return sendJson('/api/property-accounts', 'POST', account)
  },

  update(
    id: string,
    changes: UpdatePropertyAccountRequest,
  ): Promise<PropertyAccount> {
    return sendJson(`/api/property-accounts/${id}`, 'PATCH', changes)
  },

  remove(id: string): Promise<boolean> {
    return deleteResource(`/api/property-accounts/${id}`)
  },
}

export const propertyLesseesApi = {
  async getAll(): Promise<PropertyLessee[]> {
    const response = await apiFetch('/api/property-lessees')
    const result = await parseEnvelope<PropertyLessee[]>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return result.data ?? []
  },

  create(lessee: CreatePropertyLesseeRequest): Promise<PropertyLessee> {
    return sendJson('/api/property-lessees', 'POST', lessee)
  },

  update(
    id: string,
    changes: UpdatePropertyLesseeRequest,
  ): Promise<PropertyLessee> {
    return sendJson(`/api/property-lessees/${id}`, 'PATCH', changes)
  },

  remove(id: string): Promise<boolean> {
    return deleteResource(`/api/property-lessees/${id}`)
  },
}

export const transactionsApi = {
  async getAll(): Promise<Transaction[]> {
    const response = await apiFetch('/api/transactions')
    const result = await parseEnvelope<Transaction[]>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return result.data ?? []
  },

  async create(transaction: CreateTransactionRequest): Promise<Transaction> {
    const response = await apiFetch('/api/transactions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(transaction),
    })
    const result = await parseEnvelope<Transaction>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    if (!result.data) {
      throw new Error('No data returned from server')
    }
    return result.data
  },

  async remove(id: string): Promise<boolean> {
    const response = await apiFetch(`/api/transactions/${id}`, {
      method: 'DELETE',
    })
    const result = await parseEnvelope(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return true
  },
}

/**
 * Appends the browser's local calendar date to a reminder read. The API bounds
 * an open-ended generation horizon by it; without one it uses its own day.
 */
function withToday(path: string, today?: string): string {
  return today === undefined || today === ''
    ? path
    : `${path}?today=${encodeURIComponent(today)}`
}

/**
 * A JSON write that must return its row. The envelope and the error status are
 * read the same way as every other call; a success without data is a broken
 * server, not an empty record.
 */
async function sendJson<T>(
  path: string,
  method: 'POST' | 'PATCH',
  body: unknown,
): Promise<T> {
  const response = await apiFetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await parseEnvelope<T>(response)
  if (!result.success) {
    throw new ApiError(result.message, response.status)
  }
  if (!result.data) {
    throw new Error('No data returned from server')
  }
  return result.data
}

export const paymentLabelsApi = {
  async getAll(): Promise<PaymentLabel[]> {
    const response = await apiFetch('/api/payment-labels')
    const result = await parseEnvelope<PaymentLabel[]>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return result.data ?? []
  },

  create(label: CreatePaymentLabelRequest): Promise<PaymentLabel> {
    return sendJson('/api/payment-labels', 'POST', label)
  },

  update(
    id: string,
    changes: UpdatePaymentLabelRequest,
  ): Promise<PaymentLabel> {
    return sendJson(`/api/payment-labels/${id}`, 'PATCH', changes)
  },

  async remove(id: string): Promise<boolean> {
    const response = await apiFetch(`/api/payment-labels/${id}`, {
      method: 'DELETE',
    })
    const result = await parseEnvelope(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return true
  },
}

export const paymentRemindersApi = {
  async getAll(today?: string): Promise<PaymentReminder[]> {
    const response = await apiFetch(withToday('/api/payment-reminders', today))
    const result = await parseEnvelope<PaymentReminder[]>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return result.data ?? []
  },

  async getById(id: string, today?: string): Promise<PaymentReminderDetail> {
    const response = await apiFetch(
      withToday(`/api/payment-reminders/${id}`, today),
    )
    const result = await parseEnvelope<PaymentReminderDetail>(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    if (!result.data) {
      throw new Error('No data returned from server')
    }
    return result.data
  },

  create(reminder: CreatePaymentReminderRequest): Promise<PaymentReminder> {
    return sendJson('/api/payment-reminders', 'POST', reminder)
  },

  update(
    id: string,
    changes: UpdatePaymentReminderRequest,
  ): Promise<PaymentReminder> {
    return sendJson(`/api/payment-reminders/${id}`, 'PATCH', changes)
  },

  async remove(id: string): Promise<boolean> {
    const response = await apiFetch(`/api/payment-reminders/${id}`, {
      method: 'DELETE',
    })
    const result = await parseEnvelope(response)
    if (!result.success) {
      throw new ApiError(result.message, response.status)
    }
    return true
  },
}

export const paymentOccurrencesApi = {
  update(
    id: string,
    changes: UpdatePaymentOccurrenceRequest,
  ): Promise<PaymentOccurrence> {
    return sendJson(`/api/payment-occurrences/${id}`, 'PATCH', changes)
  },
}

export const queryKeys = {
  properties: {
    all: ['properties'] as const,
    lists: () => [...queryKeys.properties.all, 'list'] as const,
    list: (filters: string) =>
      [...queryKeys.properties.lists(), { filters }] as const,
    details: () => [...queryKeys.properties.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.properties.details(), id] as const,
  },
  transactions: {
    all: ['transactions'] as const,
    lists: () => [...queryKeys.transactions.all, 'list'] as const,
    list: (filters: string) =>
      [...queryKeys.transactions.lists(), { filters }] as const,
    details: () => [...queryKeys.transactions.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.transactions.details(), id] as const,
  },
  paymentLabels: {
    all: ['payment-labels'] as const,
    lists: () => [...queryKeys.paymentLabels.all, 'list'] as const,
    list: () => [...queryKeys.paymentLabels.lists()] as const,
    details: () => [...queryKeys.paymentLabels.all, 'detail'] as const,
    detail: (id: string) => [...queryKeys.paymentLabels.details(), id] as const,
  },
  paymentReminders: {
    all: ['payment-reminders'] as const,
    lists: () => [...queryKeys.paymentReminders.all, 'list'] as const,
    list: () => [...queryKeys.paymentReminders.lists()] as const,
    details: () => [...queryKeys.paymentReminders.all, 'detail'] as const,
    detail: (id: string) =>
      [...queryKeys.paymentReminders.details(), id] as const,
    occurrences: (reminderId: string) =>
      [
        ...queryKeys.paymentReminders.detail(reminderId),
        'occurrences',
      ] as const,
  },
  propertyLessees: {
    all: ['property-lessees'] as const,
    lists: () => [...queryKeys.propertyLessees.all, 'list'] as const,
    list: () => [...queryKeys.propertyLessees.lists()] as const,
    details: () => [...queryKeys.propertyLessees.all, 'detail'] as const,
    detail: (id: string) =>
      [...queryKeys.propertyLessees.details(), id] as const,
  },
  paymentOccurrences: {
    all: ['payment-occurrences'] as const,
    lists: () => [...queryKeys.paymentOccurrences.all, 'list'] as const,
    list: (reminderId: string) =>
      [...queryKeys.paymentOccurrences.lists(), { reminderId }] as const,
    details: () => [...queryKeys.paymentOccurrences.all, 'detail'] as const,
    detail: (id: string) =>
      [...queryKeys.paymentOccurrences.details(), id] as const,
  },
}
