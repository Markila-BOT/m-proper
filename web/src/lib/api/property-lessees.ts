// web/src/lib/api/property-lessees.ts
/**
 * The property lessee contract: validation, owner-scoped queries, and the wire
 * shape.
 *
 * The owner always comes from the verified identity, never the body. Every
 * statement carries the owner predicate, because the connection is the database
 * owner and RLS is not what scopes these rows (ADR-0008). Composite keys in the
 * database pin a lessee to the same owner and property as well.
 */
import { and, asc, eq } from 'drizzle-orm'

import type { PropertyLessee } from '../domain.ts'
import { propertyLessees as propertyLesseesTable } from '../../../db/schema.ts'
import type { DatabaseExecutor } from '../db.ts'
import { parsePropertyId } from './properties.ts'
import { isCalendarDate } from './payment-reminders.ts'

export const INVALID_BODY_MESSAGE = 'Invalid request body'
export const PROPERTY_ID_REQUIRED_MESSAGE = 'Property ID is required'
export const FULL_NAME_REQUIRED_MESSAGE = 'Full name is required'
export const ID_TYPE_REQUIRED_MESSAGE = 'ID type is required'
export const ID_NUMBER_REQUIRED_MESSAGE = 'ID number is required'
export const INVALID_UNIT_ID_MESSAGE =
  'Invalid unitId. It must be a UUID or null'
export const INVALID_CONTACT_NUMBER_MESSAGE =
  'Invalid contactNumber. It must be a string or null'
export const INVALID_PREVIOUS_ADDRESS_MESSAGE =
  'Invalid previousAddress. It must be a string or null'
export const INVALID_LEASE_START_MESSAGE =
  'Invalid lease start date. It must be a real calendar date in YYYY-MM-DD format'
export const INVALID_LEASE_END_MESSAGE =
  'Invalid lease end date. It must be a real calendar date in YYYY-MM-DD format'
export const LEASE_END_BEFORE_START_MESSAGE =
  'Invalid lease end date. It must be on or after the lease start date'
export const EMPTY_LESSEE_UPDATE_MESSAGE =
  'Invalid update. Provide at least one of fullName, idType, idNumber, contactNumber, previousAddress, leaseStart, leaseEnd, or unitId'

/** A validated create, with the owner already derived from the identity. */
export interface NewPropertyLessee {
  ownerId: string
  propertyId: string
  unitId: string | null
  fullName: string
  idType: string
  idNumber: string
  contactNumber: string | null
  previousAddress: string | null
  leaseStart: string
  leaseEnd: string | null
}

/** A validated PATCH; `unitId` is present only when scope moves. */
export interface PropertyLesseeChanges {
  unitId?: string | null
  fullName?: string
  idType?: string
  idNumber?: string
  contactNumber?: string | null
  previousAddress?: string | null
  leaseStart?: string
  leaseEnd?: string | null
}

type Validation<T> =
  { ok: true; value: T } | { ok: false; status: 400 | 404; message: string }

interface Owner {
  userId: string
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

function optionalEndDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null) {
    return null
  }

  if (typeof value !== 'string') {
    return undefined
  }

  const trimmed = value.trim()

  if (trimmed === '') {
    return null
  }

  return isCalendarDate(trimmed) ? trimmed : undefined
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

/** Validates a lessee create body. The owner comes only from the identity. */
export function validateCreatePropertyLessee(
  body: unknown,
  owner: Owner,
): Validation<NewPropertyLessee> {
  if (!isRecord(body)) {
    return invalid(INVALID_BODY_MESSAGE)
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

  const fullName = requiredText(body.fullName)

  if (fullName === null) {
    return invalid(FULL_NAME_REQUIRED_MESSAGE)
  }

  const idType = requiredText(body.idType)

  if (idType === null) {
    return invalid(ID_TYPE_REQUIRED_MESSAGE)
  }

  const idNumber = requiredText(body.idNumber)

  if (idNumber === null) {
    return invalid(ID_NUMBER_REQUIRED_MESSAGE)
  }

  const contactNumber = optionalText(body.contactNumber)

  if (contactNumber === undefined) {
    return invalid(INVALID_CONTACT_NUMBER_MESSAGE)
  }

  const previousAddress = optionalText(body.previousAddress)

  if (previousAddress === undefined) {
    return invalid(INVALID_PREVIOUS_ADDRESS_MESSAGE)
  }

  if (typeof body.leaseStart !== 'string' || !isCalendarDate(body.leaseStart)) {
    return invalid(INVALID_LEASE_START_MESSAGE)
  }

  const leaseStart = body.leaseStart
  const leaseEnd = optionalEndDate(body.leaseEnd)

  if (leaseEnd === undefined) {
    return invalid(INVALID_LEASE_END_MESSAGE)
  }

  if (leaseEnd !== null && leaseEnd < leaseStart) {
    return invalid(LEASE_END_BEFORE_START_MESSAGE)
  }

  return {
    ok: true,
    value: {
      ownerId: owner.userId,
      propertyId,
      unitId: parsedUnitId.value,
      fullName,
      idType,
      idNumber,
      contactNumber,
      previousAddress,
      leaseStart,
      leaseEnd,
    },
  }
}

/** Validates a partial lessee update; at least one field must move. */
export function validateUpdatePropertyLessee(
  body: unknown,
): Validation<PropertyLesseeChanges> {
  if (!isRecord(body)) {
    return invalid(EMPTY_LESSEE_UPDATE_MESSAGE)
  }

  const changes: PropertyLesseeChanges = {}

  if (body.fullName !== undefined) {
    const fullName = requiredText(body.fullName)

    if (fullName === null) {
      return invalid(FULL_NAME_REQUIRED_MESSAGE)
    }

    changes.fullName = fullName
  }

  if (body.idType !== undefined) {
    const idType = requiredText(body.idType)

    if (idType === null) {
      return invalid(ID_TYPE_REQUIRED_MESSAGE)
    }

    changes.idType = idType
  }

  if (body.idNumber !== undefined) {
    const idNumber = requiredText(body.idNumber)

    if (idNumber === null) {
      return invalid(ID_NUMBER_REQUIRED_MESSAGE)
    }

    changes.idNumber = idNumber
  }

  if (body.contactNumber !== undefined) {
    const contactNumber = optionalText(body.contactNumber)

    if (contactNumber === undefined) {
      return invalid(INVALID_CONTACT_NUMBER_MESSAGE)
    }

    changes.contactNumber = contactNumber
  }

  if (body.previousAddress !== undefined) {
    const previousAddress = optionalText(body.previousAddress)

    if (previousAddress === undefined) {
      return invalid(INVALID_PREVIOUS_ADDRESS_MESSAGE)
    }

    changes.previousAddress = previousAddress
  }

  if (body.leaseStart !== undefined) {
    if (
      typeof body.leaseStart !== 'string' ||
      !isCalendarDate(body.leaseStart)
    ) {
      return invalid(INVALID_LEASE_START_MESSAGE)
    }

    changes.leaseStart = body.leaseStart
  }

  if (body.leaseEnd !== undefined) {
    const leaseEnd = optionalEndDate(body.leaseEnd)

    if (leaseEnd === undefined) {
      return invalid(INVALID_LEASE_END_MESSAGE)
    }

    changes.leaseEnd = leaseEnd
  }

  if (
    changes.leaseStart !== undefined &&
    changes.leaseEnd !== undefined &&
    changes.leaseEnd !== null &&
    changes.leaseEnd < changes.leaseStart
  ) {
    return invalid(LEASE_END_BEFORE_START_MESSAGE)
  }

  if (body.unitId !== undefined) {
    const parsedUnitId = parseOptionalUnitId(body.unitId)

    if (!parsedUnitId.ok) {
      return parsedUnitId
    }

    changes.unitId = parsedUnitId.value
  }

  if (Object.keys(changes).length === 0) {
    return invalid(EMPTY_LESSEE_UPDATE_MESSAGE)
  }

  return { ok: true, value: changes }
}

/** The lessee columns every response and every query shares; owner is absent. */
export const PROPERTY_LESSEE_COLUMNS = {
  id: propertyLesseesTable.id,
  propertyId: propertyLesseesTable.propertyId,
  unitId: propertyLesseesTable.unitId,
  fullName: propertyLesseesTable.fullName,
  idType: propertyLesseesTable.idType,
  idNumber: propertyLesseesTable.idNumber,
  contactNumber: propertyLesseesTable.contactNumber,
  previousAddress: propertyLesseesTable.previousAddress,
  leaseStart: propertyLesseesTable.leaseStart,
  leaseEnd: propertyLesseesTable.leaseEnd,
  createdAt: propertyLesseesTable.createdAt,
  updatedAt: propertyLesseesTable.updatedAt,
} as const

export interface PropertyLesseeRow {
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
  createdAt: Date
  updatedAt: Date
}

export function toPropertyLessee(row: PropertyLesseeRow): PropertyLessee {
  return {
    id: row.id,
    propertyId: row.propertyId,
    unitId: row.unitId,
    fullName: row.fullName,
    idType: row.idType,
    idNumber: row.idNumber,
    contactNumber: row.contactNumber,
    previousAddress: row.previousAddress,
    leaseStart: row.leaseStart,
    leaseEnd: row.leaseEnd,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function listOwnedPropertyLesseesQuery(
  db: DatabaseExecutor,
  ownerId: string,
) {
  return db
    .select(PROPERTY_LESSEE_COLUMNS)
    .from(propertyLesseesTable)
    .where(eq(propertyLesseesTable.ownerId, ownerId))
    .orderBy(
      asc(propertyLesseesTable.propertyId),
      asc(propertyLesseesTable.unitId),
      asc(propertyLesseesTable.leaseStart),
    )
}

export function findOwnedPropertyLesseeQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .select(PROPERTY_LESSEE_COLUMNS)
    .from(propertyLesseesTable)
    .where(
      and(
        eq(propertyLesseesTable.id, id),
        eq(propertyLesseesTable.ownerId, ownerId),
      ),
    )
    .limit(1)
}

export function insertOwnedPropertyLesseeQuery(
  db: DatabaseExecutor,
  lessee: NewPropertyLessee,
) {
  return db
    .insert(propertyLesseesTable)
    .values({
      ownerId: lessee.ownerId,
      propertyId: lessee.propertyId,
      unitId: lessee.unitId,
      fullName: lessee.fullName,
      idType: lessee.idType,
      idNumber: lessee.idNumber,
      contactNumber: lessee.contactNumber,
      previousAddress: lessee.previousAddress,
      leaseStart: lessee.leaseStart,
      leaseEnd: lessee.leaseEnd,
    })
    .returning(PROPERTY_LESSEE_COLUMNS)
}

export function updateOwnedPropertyLesseeQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
  changes: PropertyLesseeChanges,
) {
  const set: Partial<typeof propertyLesseesTable.$inferInsert> = {
    ...changes,
    updatedAt: new Date(),
  }

  return db
    .update(propertyLesseesTable)
    .set(set)
    .where(
      and(
        eq(propertyLesseesTable.id, id),
        eq(propertyLesseesTable.ownerId, ownerId),
      ),
    )
    .returning(PROPERTY_LESSEE_COLUMNS)
}

export function deleteOwnedPropertyLesseeQuery(
  db: DatabaseExecutor,
  id: string,
  ownerId: string,
) {
  return db
    .delete(propertyLesseesTable)
    .where(
      and(
        eq(propertyLesseesTable.id, id),
        eq(propertyLesseesTable.ownerId, ownerId),
      ),
    )
    .returning({ id: propertyLesseesTable.id })
}
