// web/src/lib/api/properties.ts
/**
 * The properties contract, ported from `api/src/routes/properties.rs` and
 * extended by `property-accounts`.
 *
 * Validation happens before any query, the owner always comes from the verified
 * identity, and every statement carries the owner predicate. The connection is
 * the database owner, so RLS is not what scopes these rows (ADR-0008); the
 * queries are. The legacy `properties.units` count is neither selected nor
 * written; units live in `property_units`.
 */
import { and, desc, eq } from 'drizzle-orm'

import { PROPERTY_TYPE } from '../domain.ts'
import type { Property, PropertyType } from '../domain.ts'
import { properties as propertiesTable } from '../../../db/schema.ts'
import type { DatabaseExecutor } from '../db.ts'
import {
  toPropertyAccount,
  toPropertyUnit,
  validateInitialPropertyAccounts,
  validateInitialPropertyUnits,
} from './property-accounts.ts'
import type {
  NewInitialPropertyAccount,
  NewInitialPropertyUnit,
  PropertyAccountRow,
  PropertyUnitRow,
} from './property-accounts.ts'

export { parsePropertyId } from './property-accounts.ts'

export const MISSING_FIELDS_MESSAGE =
  'Missing required fields: name, address, and type are required'
export const INVALID_TYPE_MESSAGE =
  'Invalid property type. Must be one of: "residential", "commercial", "lot"'
export const INVALID_IS_ACTIVE_MESSAGE =
  'Invalid isActive. It must be a boolean'
export const EMPTY_PROPERTY_UPDATE_MESSAGE =
  'Invalid update. Provide at least one of name, address, type, or isActive'

/** A validated create, with the owner already derived from the identity. */
export interface NewProperty {
  name: string
  address: string
  type: PropertyType
  units: NewInitialPropertyUnit[]
  accounts: NewInitialPropertyAccount[]
  isActive: boolean
  ownerId: string
}

/** The fields a PATCH may move. */
export interface PropertyChanges {
  name?: string
  address?: string
  type?: PropertyType
  isActive?: boolean
}

export type CreateValidation =
  { ok: true; value: NewProperty } | { ok: false; status: 400; message: string }

export type UpdateValidation =
  | { ok: true; value: PropertyChanges }
  | { ok: false; status: 400; message: string }

interface Owner {
  userId: string
}

const VALID_TYPES: ReadonlySet<string> = new Set(Object.values(PROPERTY_TYPE))

function invalid(message: string): { ok: false; status: 400; message: string } {
  return { ok: false, status: 400, message }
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

export function isPropertyType(value: string): value is PropertyType {
  return VALID_TYPES.has(value)
}

/**
 * Validates a create body. Any owner the client sends is simply never read:
 * only `owner.userId` reaches the row. Initial units and accounts are validated
 * before any write so a rejected item cannot leave a partial property.
 */
export function validateCreateProperty(
  body: unknown,
  owner: Owner,
): CreateValidation {
  if (!isRecord(body)) {
    return invalid(MISSING_FIELDS_MESSAGE)
  }

  const name = requiredText(body.name)
  const address = requiredText(body.address)
  const type = requiredText(body.type)

  if (name === null || address === null || type === null) {
    return invalid(MISSING_FIELDS_MESSAGE)
  }

  if (!isPropertyType(type)) {
    return invalid(INVALID_TYPE_MESSAGE)
  }

  const isActive = body.isActive

  if (
    isActive !== undefined &&
    isActive !== null &&
    typeof isActive !== 'boolean'
  ) {
    return invalid(INVALID_IS_ACTIVE_MESSAGE)
  }

  const units = validateInitialPropertyUnits(body.units)

  if (!units.ok) {
    return invalid(units.message)
  }

  const accounts = validateInitialPropertyAccounts(body.accounts)

  if (!accounts.ok) {
    return invalid(accounts.message)
  }

  return {
    ok: true,
    value: {
      name,
      address,
      type,
      units: units.value,
      accounts: accounts.value,
      isActive: typeof isActive === 'boolean' ? isActive : true,
      ownerId: owner.userId,
    },
  }
}

/** Validates a PATCH body. Unknown fields are ignored; an empty update is 400. */
export function validateUpdateProperty(body: unknown): UpdateValidation {
  if (!isRecord(body)) {
    return invalid(EMPTY_PROPERTY_UPDATE_MESSAGE)
  }

  const changes: PropertyChanges = {}

  if (body.name !== undefined) {
    const name = requiredText(body.name)

    if (name === null) {
      return invalid(MISSING_FIELDS_MESSAGE)
    }

    changes.name = name
  }

  if (body.address !== undefined) {
    const address = requiredText(body.address)

    if (address === null) {
      return invalid(MISSING_FIELDS_MESSAGE)
    }

    changes.address = address
  }

  if (body.type !== undefined) {
    const type = requiredText(body.type)

    if (type === null) {
      return invalid(MISSING_FIELDS_MESSAGE)
    }

    if (!isPropertyType(type)) {
      return invalid(INVALID_TYPE_MESSAGE)
    }

    changes.type = type
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') {
      return invalid(INVALID_IS_ACTIVE_MESSAGE)
    }

    changes.isActive = body.isActive
  }

  if (Object.keys(changes).length === 0) {
    return invalid(EMPTY_PROPERTY_UPDATE_MESSAGE)
  }

  return { ok: true, value: changes }
}

export interface PropertyRow {
  id: string
  name: string
  address: string
  type: string
  isActive: boolean
  createdAt: Date
}

/** The wire property: domain fields only, and no owner in either convention. */
export function toProperty(
  row: PropertyRow,
  units: readonly PropertyUnitRow[] = [],
  accounts: readonly PropertyAccountRow[] = [],
): Property {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    type: row.type as PropertyType,
    units: units.map(toPropertyUnit),
    accounts: accounts.map(toPropertyAccount),
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  }
}

export type DeleteMapping =
  { ok: true } | { ok: false; status: 404; message: string }

/**
 * The one place an affected-row count becomes a result. Zero matched rows is
 * the same 404 for a foreign row and an unknown id, so existence never leaks.
 */
export function deletedOrNotFound(
  rowsAffected: number,
  id: string,
): DeleteMapping {
  if (rowsAffected === 0) {
    return { ok: false, status: 404, message: `Property ${id} not found` }
  }

  return { ok: true }
}

// Drizzle emits every column of a table definition on INSERT. The legacy
// nullable `units` column must not be written by the new code during the
// expand release (design decision 2), so mark that runtime column non-insertable.
// The schema definition itself is untouched for drizzle-kit and the drift tests.
;(
  propertiesTable.units as unknown as {
    config: { generated?: { type: string } }
  }
).config.generated = { type: 'always' }

/** The columns every response and every query shares; owner is absent. */
export const PROPERTY_COLUMNS = {
  id: propertiesTable.id,
  name: propertiesTable.name,
  address: propertiesTable.address,
  type: propertiesTable.type,
  isActive: propertiesTable.isActive,
  createdAt: propertiesTable.createdAt,
} as const

export function listOwnedPropertiesQuery(
  db: DatabaseExecutor,
  ownerId: string,
) {
  return db
    .select(PROPERTY_COLUMNS)
    .from(propertiesTable)
    .where(eq(propertiesTable.ownerId, ownerId))
    .orderBy(desc(propertiesTable.isActive), desc(propertiesTable.createdAt))
}

export function insertOwnedPropertyQuery(
  db: DatabaseExecutor,
  property: NewProperty,
) {
  return db
    .insert(propertiesTable)
    .values({
      name: property.name,
      address: property.address,
      type: property.type,
      isActive: property.isActive,
      ownerId: property.ownerId,
    })
    .returning(PROPERTY_COLUMNS)
}

export function updateOwnedPropertyQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
  changes: PropertyChanges,
) {
  return db
    .update(propertiesTable)
    .set(changes)
    .where(
      and(eq(propertiesTable.id, id), eq(propertiesTable.ownerId, ownerId)),
    )
    .returning(PROPERTY_COLUMNS)
}

export function deleteOwnedPropertyQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .delete(propertiesTable)
    .where(
      and(eq(propertiesTable.id, id), eq(propertiesTable.ownerId, ownerId)),
    )
    .returning({ id: propertiesTable.id })
}
