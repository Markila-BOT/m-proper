// web/src/lib/api/property-accounts.ts
/**
 * The property units and accounts contract: validation, owner-scoped queries,
 * and the wire shapes.
 *
 * The owner always comes from the verified identity, never the body. Every
 * statement carries the owner predicate, because the connection is the database
 * owner and RLS is not what scopes these rows (ADR-0008). Composite keys in the
 * database pin a unit and an account to the same owner and property as well.
 */
import { and, asc, eq } from 'drizzle-orm'

import type { PropertyAccount, PropertyUnit } from '../domain.ts'
import {
  propertyAccounts as propertyAccountsTable,
  propertyUnits as propertyUnitsTable,
} from '../../../db/schema.ts'
import type { DatabaseExecutor } from '../db.ts'

export const PROPERTY_ID_REQUIRED_MESSAGE = 'Property ID is required'
export const UNIT_NAME_REQUIRED_MESSAGE = 'Unit name is required'
export const ACCOUNT_LABEL_REQUIRED_MESSAGE = 'Account label is required'
export const INVALID_UNIT_ID_MESSAGE =
  'Invalid unitId. It must be a UUID or null'
export const DUPLICATE_UNIT_NAME_MESSAGE =
  'Unit names must be unique within a property'
export const UNIT_NOT_IN_PROPERTY_MESSAGE =
  'Unit does not belong to the specified property'
export const EMPTY_ACCOUNT_UPDATE_MESSAGE =
  'Invalid update. Provide at least one of label, provider, accountNumber, meterNumber, notes, or unitId'
export const INVALID_ACCOUNTS_MESSAGE =
  'Invalid accounts. Accounts must be an array of account objects'
export const INVALID_UNITS_MESSAGE =
  'Invalid units. Units must be an array of unit objects'
export const TOO_MANY_UNITS_MESSAGE =
  'Invalid units. At most 100 units may be created at once'
export const TOO_MANY_ACCOUNTS_MESSAGE =
  'Invalid accounts. At most 100 accounts may be created at once'

const MAX_INITIAL_UNITS = 100
const MAX_INITIAL_ACCOUNTS = 100

/** A validated create, with the owner already derived from the identity. */
export interface NewPropertyUnit {
  ownerId: string
  propertyId: string
  name: string
}

export interface NewPropertyAccount {
  ownerId: string
  propertyId: string
  unitId: string | null
  label: string
  provider: string | null
  accountNumber: string | null
  meterNumber: string | null
  notes: string | null
}

/** A validated PATCH; `unitId` is present only when scope moves. */
export interface PropertyUnitChanges {
  name?: string
}

export interface PropertyAccountChanges {
  unitId?: string | null
  label?: string
  provider?: string | null
  accountNumber?: string | null
  meterNumber?: string | null
  notes?: string | null
}

export interface NewInitialPropertyAccount {
  label: string
  provider: string | null
  accountNumber: string | null
  meterNumber: string | null
  notes: string | null
}

export interface NewInitialPropertyUnit {
  name: string
  accounts: NewInitialPropertyAccount[]
}

type Validation<T> =
  { ok: true; value: T } | { ok: false; status: 400 | 404; message: string }

interface Owner {
  userId: string
}

const UUID_CANONICAL =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UUID_SIMPLE = /^[0-9a-f]{32}$/i

/**
 * Parses a UUID the way the properties route does: hyphenated or hyphenless,
 * normalised lowercase; anything else is null. A malformed id never reaches
 * Postgres as a uuid cast error.
 */
export function parsePropertyId(value: string): string | null {
  const trimmed = value.trim()

  if (UUID_CANONICAL.test(trimmed)) {
    return trimmed.toLowerCase()
  }

  if (UUID_SIMPLE.test(trimmed)) {
    const hex = trimmed.toLowerCase()

    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join('-')
  }

  return null
}

function invalid(
  message: string,
  status: 400 | 404 = 400,
): { ok: false; status: 400 | 404; message: string } {
  return { ok: false, status, message }
}

function isRecord(body: unknown): body is Record<string, unknown> {
  return typeof body === 'object' && body !== null && !Array.isArray(body)
}

function requiredText(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const trimmed = value.trim()

  return trimmed === '' ? null : trimmed
}

/** An absent, null, or blank optional field reads as null; other shapes reject. */
function optionalText(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null
  }

  if (typeof value !== 'string') {
    return undefined
  }

  return requiredText(value)
}

function invalidOptionalText(field: string): {
  ok: false
  status: 400
  message: string
} {
  return {
    ok: false,
    status: 400,
    message: `Invalid ${field}. It must be a string or null`,
  }
}

function parseOptionalUnitId(value: unknown): Validation<string | null> {
  if (value === undefined || value === null) {
    return { ok: true, value: null }
  }

  if (typeof value !== 'string') {
    return invalid(INVALID_UNIT_ID_MESSAGE)
  }

  const trimmed = value.trim()

  if (trimmed === '') {
    return { ok: true, value: null }
  }

  const unitId = parsePropertyId(trimmed)

  if (unitId === null) {
    return invalid(`Property unit ${trimmed} not found`, 404)
  }

  return { ok: true, value: unitId }
}

function parseAccountInput(
  value: unknown,
  accountsMessage = INVALID_ACCOUNTS_MESSAGE,
): Validation<NewInitialPropertyAccount> {
  if (!isRecord(value)) {
    return invalid(accountsMessage)
  }

  const label = requiredText(value.label)

  if (label === null) {
    return invalid(ACCOUNT_LABEL_REQUIRED_MESSAGE)
  }

  const fields = [
    ['provider', value.provider],
    ['accountNumber', value.accountNumber],
    ['meterNumber', value.meterNumber],
    ['notes', value.notes],
  ] as const
  const parsed: Record<string, string | null> = {}

  for (const [field, raw] of fields) {
    const text = optionalText(raw)

    if (text === undefined) {
      return invalidOptionalText(field)
    }

    parsed[field] = text
  }

  return {
    ok: true,
    value: {
      label,
      provider: parsed.provider ?? null,
      accountNumber: parsed.accountNumber ?? null,
      meterNumber: parsed.meterNumber ?? null,
      notes: parsed.notes ?? null,
    },
  }
}

/**
 * Validates the initial `units` field of a property create: an array of unit
 * objects with a trimmed non-empty name, optional nested accounts, and no
 * duplicate names within one property ignoring case.
 */
export function validateInitialPropertyUnits(
  value: unknown,
): Validation<NewInitialPropertyUnit[]> {
  if (value === undefined) {
    return { ok: true, value: [] }
  }

  if (!Array.isArray(value)) {
    return invalid(INVALID_UNITS_MESSAGE)
  }

  if (value.length > MAX_INITIAL_UNITS) {
    return invalid(TOO_MANY_UNITS_MESSAGE)
  }

  const names = new Set<string>()
  const units: NewInitialPropertyUnit[] = []

  for (const entry of value) {
    if (!isRecord(entry)) {
      return invalid(
        'Invalid units. Each unit must be an object with a non-empty name',
      )
    }

    const name = requiredText(entry.name)

    if (name === null) {
      return invalid(UNIT_NAME_REQUIRED_MESSAGE)
    }

    const key = name.toLowerCase()

    if (names.has(key)) {
      return invalid(DUPLICATE_UNIT_NAME_MESSAGE)
    }

    names.add(key)

    const rawAccounts = entry.accounts

    if (rawAccounts !== undefined && !Array.isArray(rawAccounts)) {
      return invalid(INVALID_ACCOUNTS_MESSAGE)
    }

    const accountEntries = rawAccounts ?? []

    if (accountEntries.length > MAX_INITIAL_ACCOUNTS) {
      return invalid(TOO_MANY_ACCOUNTS_MESSAGE)
    }

    const accounts: NewInitialPropertyAccount[] = []

    for (const rawAccount of accountEntries) {
      const parsed = parseAccountInput(rawAccount)

      if (!parsed.ok) {
        return parsed
      }

      accounts.push(parsed.value)
    }

    units.push({ name, accounts })
  }

  return { ok: true, value: units }
}

/** Validates the top-level initial `accounts` (property-level) of a create. */
export function validateInitialPropertyAccounts(
  value: unknown,
): Validation<NewInitialPropertyAccount[]> {
  if (value === undefined) {
    return { ok: true, value: [] }
  }

  if (!Array.isArray(value)) {
    return invalid(INVALID_ACCOUNTS_MESSAGE)
  }

  if (value.length > MAX_INITIAL_ACCOUNTS) {
    return invalid(TOO_MANY_ACCOUNTS_MESSAGE)
  }

  const accounts: NewInitialPropertyAccount[] = []

  for (const rawAccount of value) {
    const parsed = parseAccountInput(rawAccount)

    if (!parsed.ok) {
      return parsed
    }

    accounts.push(parsed.value)
  }

  return { ok: true, value: accounts }
}

/** Validates a unit create body. The owner comes only from the identity. */
export function validateCreatePropertyUnit(
  body: unknown,
  owner: Owner,
): Validation<NewPropertyUnit> {
  if (!isRecord(body)) {
    return invalid(UNIT_NAME_REQUIRED_MESSAGE)
  }

  if (typeof body.propertyId !== 'string' || body.propertyId.trim() === '') {
    return invalid(PROPERTY_ID_REQUIRED_MESSAGE)
  }

  const trimmedPropertyId = body.propertyId.trim()
  const propertyId = parsePropertyId(trimmedPropertyId)

  if (propertyId === null) {
    return invalid(`Property ${trimmedPropertyId} not found`, 404)
  }

  const name = requiredText(body.name)

  if (name === null) {
    return invalid(UNIT_NAME_REQUIRED_MESSAGE)
  }

  return { ok: true, value: { ownerId: owner.userId, propertyId, name } }
}

/** Validates a unit rename; only `name` is read from the body. */
export function validateUpdatePropertyUnit(
  body: unknown,
): Validation<PropertyUnitChanges> {
  if (!isRecord(body)) {
    return invalid(UNIT_NAME_REQUIRED_MESSAGE)
  }

  const name = requiredText(body.name)

  if (name === null) {
    return invalid(UNIT_NAME_REQUIRED_MESSAGE)
  }

  return { ok: true, value: { name } }
}

/** Validates an account create body. The owner comes only from the identity. */
export function validateCreatePropertyAccount(
  body: unknown,
  owner: Owner,
): Validation<NewPropertyAccount> {
  if (!isRecord(body)) {
    return invalid(ACCOUNT_LABEL_REQUIRED_MESSAGE)
  }

  if (typeof body.propertyId !== 'string' || body.propertyId.trim() === '') {
    return invalid(PROPERTY_ID_REQUIRED_MESSAGE)
  }

  const trimmedPropertyId = body.propertyId.trim()
  const propertyId = parsePropertyId(trimmedPropertyId)

  if (propertyId === null) {
    return invalid(`Property ${trimmedPropertyId} not found`, 404)
  }

  const parsedUnitId = parseOptionalUnitId(body.unitId)

  if (!parsedUnitId.ok) {
    return parsedUnitId
  }

  const label = requiredText(body.label)

  if (label === null) {
    return invalid(ACCOUNT_LABEL_REQUIRED_MESSAGE)
  }

  const parsed = parseAccountInput({ ...body, label })

  if (!parsed.ok) {
    return parsed
  }

  return {
    ok: true,
    value: {
      ownerId: owner.userId,
      propertyId,
      unitId: parsedUnitId.value,
      ...parsed.value,
    },
  }
}

/** Validates a partial account update; at least one field must move. */
export function validateUpdatePropertyAccount(
  body: unknown,
): Validation<PropertyAccountChanges> {
  if (!isRecord(body)) {
    return invalid(EMPTY_ACCOUNT_UPDATE_MESSAGE)
  }

  const changes: PropertyAccountChanges = {}

  if (body.label !== undefined) {
    const label = requiredText(body.label)

    if (label === null) {
      return invalid(ACCOUNT_LABEL_REQUIRED_MESSAGE)
    }

    changes.label = label
  }

  const fields = [
    ['provider', body.provider],
    ['accountNumber', body.accountNumber],
    ['meterNumber', body.meterNumber],
    ['notes', body.notes],
  ] as const

  for (const [field, raw] of fields) {
    if (raw === undefined) {
      continue
    }

    const text = optionalText(raw)

    if (text === undefined) {
      return invalidOptionalText(field)
    }

    changes[field] = text
  }

  if (body.unitId !== undefined) {
    const parsedUnitId = parseOptionalUnitId(body.unitId)

    if (!parsedUnitId.ok) {
      return parsedUnitId
    }

    changes.unitId = parsedUnitId.value
  }

  if (Object.keys(changes).length === 0) {
    return invalid(EMPTY_ACCOUNT_UPDATE_MESSAGE)
  }

  return { ok: true, value: changes }
}

/** The unit columns every response and every query shares; owner is absent. */
export const PROPERTY_UNIT_COLUMNS = {
  id: propertyUnitsTable.id,
  propertyId: propertyUnitsTable.propertyId,
  name: propertyUnitsTable.name,
  createdAt: propertyUnitsTable.createdAt,
  updatedAt: propertyUnitsTable.updatedAt,
} as const

export interface PropertyUnitRow {
  id: string
  propertyId: string
  name: string
  createdAt: Date
  updatedAt: Date
}

/** The account columns every response and every query shares; owner is absent. */
export const PROPERTY_ACCOUNT_COLUMNS = {
  id: propertyAccountsTable.id,
  propertyId: propertyAccountsTable.propertyId,
  unitId: propertyAccountsTable.unitId,
  label: propertyAccountsTable.label,
  provider: propertyAccountsTable.provider,
  accountNumber: propertyAccountsTable.accountNumber,
  meterNumber: propertyAccountsTable.meterNumber,
  notes: propertyAccountsTable.notes,
  createdAt: propertyAccountsTable.createdAt,
  updatedAt: propertyAccountsTable.updatedAt,
} as const

export interface PropertyAccountRow {
  id: string
  propertyId: string
  unitId: string | null
  label: string
  provider: string | null
  accountNumber: string | null
  meterNumber: string | null
  notes: string | null
  createdAt: Date
  updatedAt: Date
}

export function toPropertyUnit(row: PropertyUnitRow): PropertyUnit {
  return {
    id: row.id,
    propertyId: row.propertyId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function toPropertyAccount(row: PropertyAccountRow): PropertyAccount {
  return {
    id: row.id,
    propertyId: row.propertyId,
    unitId: row.unitId,
    label: row.label,
    provider: row.provider,
    accountNumber: row.accountNumber,
    meterNumber: row.meterNumber,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function listOwnedPropertyUnitsQuery(
  db: DatabaseExecutor,
  ownerId: string,
) {
  return db
    .select(PROPERTY_UNIT_COLUMNS)
    .from(propertyUnitsTable)
    .where(eq(propertyUnitsTable.ownerId, ownerId))
    .orderBy(asc(propertyUnitsTable.createdAt), asc(propertyUnitsTable.id))
}

export function listOwnedPropertyAccountsQuery(
  db: DatabaseExecutor,
  ownerId: string,
) {
  return db
    .select(PROPERTY_ACCOUNT_COLUMNS)
    .from(propertyAccountsTable)
    .where(eq(propertyAccountsTable.ownerId, ownerId))
    .orderBy(
      asc(propertyAccountsTable.createdAt),
      asc(propertyAccountsTable.id),
    )
}

export function findOwnedPropertyUnitQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .select(PROPERTY_UNIT_COLUMNS)
    .from(propertyUnitsTable)
    .where(
      and(
        eq(propertyUnitsTable.id, id),
        eq(propertyUnitsTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

export function findOwnedPropertyAccountQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .select(PROPERTY_ACCOUNT_COLUMNS)
    .from(propertyAccountsTable)
    .where(
      and(
        eq(propertyAccountsTable.id, id),
        eq(propertyAccountsTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

export function insertOwnedPropertyUnitQuery(
  db: DatabaseExecutor,
  unit: NewPropertyUnit,
  at?: Date,
) {
  return db
    .insert(propertyUnitsTable)
    .values({
      ownerId: unit.ownerId,
      propertyId: unit.propertyId,
      name: unit.name,
      ...(at === undefined ? {} : { createdAt: at, updatedAt: at }),
    })
    .returning(PROPERTY_UNIT_COLUMNS)
}

export function insertOwnedPropertyAccountQuery(
  db: DatabaseExecutor,
  account: NewPropertyAccount,
  at?: Date,
) {
  return db
    .insert(propertyAccountsTable)
    .values({
      ownerId: account.ownerId,
      propertyId: account.propertyId,
      unitId: account.unitId,
      label: account.label,
      provider: account.provider,
      accountNumber: account.accountNumber,
      meterNumber: account.meterNumber,
      notes: account.notes,
      ...(at === undefined ? {} : { createdAt: at, updatedAt: at }),
    })
    .returning(PROPERTY_ACCOUNT_COLUMNS)
}

export function updateOwnedPropertyUnitQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
  changes: PropertyUnitChanges,
) {
  const set: Partial<typeof propertyUnitsTable.$inferInsert> = {
    ...changes,
    updatedAt: new Date(),
  }

  return db
    .update(propertyUnitsTable)
    .set(set)
    .where(
      and(
        eq(propertyUnitsTable.id, id),
        eq(propertyUnitsTable.ownerId, ownerId),
      ),
    )
    .returning(PROPERTY_UNIT_COLUMNS)
}

export function updateOwnedPropertyAccountQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
  changes: PropertyAccountChanges,
) {
  const set: Partial<typeof propertyAccountsTable.$inferInsert> = {
    ...changes,
    updatedAt: new Date(),
  }

  return db
    .update(propertyAccountsTable)
    .set(set)
    .where(
      and(
        eq(propertyAccountsTable.id, id),
        eq(propertyAccountsTable.ownerId, ownerId),
      ),
    )
    .returning(PROPERTY_ACCOUNT_COLUMNS)
}

export function deleteOwnedPropertyUnitQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .delete(propertyUnitsTable)
    .where(
      and(
        eq(propertyUnitsTable.id, id),
        eq(propertyUnitsTable.ownerId, ownerId),
      ),
    )
    .returning({ id: propertyUnitsTable.id })
}

export function deleteOwnedPropertyAccountQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .delete(propertyAccountsTable)
    .where(
      and(
        eq(propertyAccountsTable.id, id),
        eq(propertyAccountsTable.ownerId, ownerId),
      ),
    )
    .returning({ id: propertyAccountsTable.id })
}
