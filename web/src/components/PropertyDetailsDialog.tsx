// web/src/components/PropertyDetailsDialog.tsx
// The per-property edit surface: property fields, Units (add, rename, delete
// with a confirmation naming attached accounts), and Accounts grouped
// property-level and per unit (add, edit, delete with a scope select).
// Blank optional account fields still travel as null but never print.
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { FiLoader } from 'react-icons/fi'

import { PROPERTY_TYPE, PROPERTY_TYPE_LABELS } from '#/lib/domain'
import type {
  Property,
  PropertyAccount,
  PropertyLessee,
  PropertyType,
  PropertyUnit,
} from '#/lib/domain'
import { localDateString } from '#/lib/format'
import {
  accountDetailLines,
  buildAccountChanges,
  buildAccountRequest,
  buildCreateLesseeRequest,
  buildUpdateLesseeRequest,
  buildUpdatePropertyPayload,
  editFormFromProperty,
  lesseeDraftFromLessee,
  newAccountDraft,
  newLesseeDraft,
  validateUnitName,
} from '../properties/propertyForm'
import type {
  AccountDraft,
  LesseeDraft,
  PropertyEditFormState,
} from '../properties/propertyForm'
import {
  lesseeDetailLines,
  lesseeStatus,
  lesseesForScope,
  splitLesseesByStatus,
} from '../properties/lesseeStatus'
import type { LesseeStatus } from '../properties/lesseeStatus'
import { propertyUnitDeleteCopy } from '../transactions/propertyDeletion'
import type { PropertyDeleteLesseesKnowledge } from '../transactions/propertyDeletion'
import {
  useCreatePropertyAccount,
  useCreatePropertyLessee,
  useCreatePropertyUnit,
  useDeletePropertyAccount,
  useDeletePropertyLessee,
  useDeletePropertyUnit,
  usePropertyLessees,
  useUpdateProperty,
  useUpdatePropertyAccount,
  useUpdatePropertyLessee,
  useUpdatePropertyUnit,
} from '../hooks/useProperties'
import PropertyAccountFields from './PropertyAccountFields'
import PropertyLesseeFields from './PropertyLesseeFields'
import { UnreachableState } from './UnreachableState'
import { Button } from './ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Input } from './ui/input'
import { Label } from './ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'

const fieldLabel =
  'mb-1.5 block font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft'
const fieldInput =
  'h-9 w-full rounded-[2px] border border-rule bg-paper px-3 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-paper sm:text-sm'
const sectionTitle =
  'font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft'
const PROPERTY_SCOPE = '__property__'

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function draftFromAccount(account: PropertyAccount): AccountDraft {
  return {
    key: account.id,
    label: account.label,
    provider: account.provider ?? '',
    accountNumber: account.accountNumber ?? '',
    meterNumber: account.meterNumber ?? '',
    notes: account.notes ?? '',
  }
}

type AccountEditor =
  | {
      mode: 'create'
      draft: AccountDraft
      unitId: string | null
    }
  | {
      mode: 'edit'
      accountId: string
      draft: AccountDraft
      unitId: string | null
    }

type LesseeEditor =
  | {
      mode: 'create'
      draft: LesseeDraft
      unitId: string | null
    }
  | {
      mode: 'edit'
      lesseeId: string
      draft: LesseeDraft
      unitId: string | null
    }

function UnitRow({
  unit,
  accounts,
  lesseesKnowledge,
  onRename,
  onDelete,
}: {
  unit: PropertyUnit
  accounts: readonly PropertyAccount[]
  lesseesKnowledge: PropertyDeleteLesseesKnowledge
  onRename: (name: string) => Promise<void>
  onDelete: () => Promise<void>
}) {
  const [name, setName] = useState(unit.name)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setName(unit.name)
  }, [unit.name])

  const submitRename = async () => {
    setError(null)
    const validated = validateUnitName(name)

    if (!validated.ok) {
      setError(validated.message)
      return
    }

    try {
      await onRename(validated.value)
    } catch (caught) {
      setError(messageOf(caught, 'The unit could not be renamed.'))
    }
  }

  const confirmDelete = async () => {
    setError(null)
    try {
      await onDelete()
    } catch (caught) {
      setError(messageOf(caught, 'The unit could not be deleted.'))
    }
  }

  return (
    <li className="space-y-2 rounded-[2px] border border-rule p-3">
      <div
        role="group"
        aria-label={`Unit ${unit.name}`}
        className="flex items-end gap-2"
      >
        <div className="flex-1">
          <Label htmlFor={`unit-name-${unit.id}`} className={fieldLabel}>
            Unit name
          </Label>
          <Input
            id={`unit-name-${unit.id}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={fieldInput}
            aria-label={`Unit name for ${unit.name}`}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void submitRename()}
          aria-label={`Rename ${unit.name}`}
          className="h-9 rounded-[2px]"
        >
          Rename
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setConfirming(true)}
          aria-label={`Delete unit ${unit.name}`}
          className="h-9 rounded-[2px] px-2 text-stamp hover:text-stamp"
        >
          Delete unit
        </Button>
      </div>

      {confirming && (
        <div
          role="group"
          aria-label={`Delete unit ${unit.name}?`}
          className="space-y-2 rounded-[2px] border border-stamp p-2.5"
        >
          <p className="font-sans text-caption text-stamp">
            {propertyUnitDeleteCopy(unit, accounts, lesseesKnowledge)}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => void confirmDelete()}
              disabled={false}
              className="h-8 rounded-[2px] bg-stamp text-paper hover:opacity-90"
            >
              Delete
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              autoFocus
              onClick={() => setConfirming(false)}
              className="h-8 rounded-[2px]"
            >
              Keep
            </Button>
          </div>
        </div>
      )}

      {error !== null && (
        <p role="alert" className="font-sans text-caption text-stamp">
          {error}
        </p>
      )}
    </li>
  )
}

function AccountRow({
  account,
  onEdit,
  onDelete,
}: {
  account: PropertyAccount
  onEdit: () => void
  onDelete: () => Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  const lines = accountDetailLines(account)

  const remove = async () => {
    setError(null)
    try {
      await onDelete()
    } catch (caught) {
      setError(messageOf(caught, 'The account could not be deleted.'))
    }
  }

  return (
    <li className="rounded-[2px] border border-rule p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">{account.label}</p>
          {lines.length > 0 && (
            <dl className="mt-1 space-y-0.5 font-sans text-caption text-ink-soft">
              {lines.map((line) => (
                <div key={line.label} className="flex gap-1.5">
                  <dt className="font-semibold">{line.label}:</dt>
                  <dd className="break-words">{line.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onEdit}
            aria-label={`Edit account ${account.label}`}
            className="h-8 rounded-[2px] px-2"
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void remove()}
            aria-label={`Delete account ${account.label}`}
            className="h-8 rounded-[2px] px-2 text-stamp hover:text-stamp"
          >
            Delete
          </Button>
        </div>
      </div>
      {error !== null && (
        <p role="alert" className="mt-2 font-sans text-caption text-stamp">
          {error}
        </p>
      )}
    </li>
  )
}

function LesseeRow({
  lessee,
  status,
  onEdit,
  onDelete,
}: {
  lessee: PropertyLessee
  status?: LesseeStatus
  onEdit: () => void
  onDelete: () => Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  const lines = lesseeDetailLines(lessee)

  const remove = async () => {
    setError(null)
    try {
      await onDelete()
    } catch (caught) {
      setError(messageOf(caught, 'The lessee could not be deleted.'))
    }
  }

  return (
    <li className="rounded-[2px] border border-rule p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-ink">{lessee.fullName}</p>
          {status !== undefined && (
            <p className="mt-0.5 font-mono text-[11px] font-bold uppercase tracking-[0.14em] text-ink-soft">
              {status === 'future' ? 'Future' : 'Past'}
            </p>
          )}
          <dl className="mt-1 space-y-0.5 font-sans text-caption text-ink-soft">
            {lines.map((line) => (
              <div key={line.label} className="flex gap-1.5">
                <dt className="font-semibold">{line.label}:</dt>
                <dd className="break-words">{line.value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onEdit}
            aria-label={`Edit lessee ${lessee.fullName}`}
            className="h-8 rounded-[2px] px-2"
          >
            Edit
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void remove()}
            aria-label={`Delete lessee ${lessee.fullName}`}
            className="h-8 rounded-[2px] px-2 text-stamp hover:text-stamp"
          >
            Delete
          </Button>
        </div>
      </div>
      {error !== null && (
        <p role="alert" className="mt-2 font-sans text-caption text-stamp">
          {error}
        </p>
      )}
    </li>
  )
}

function LesseeGroup({
  label,
  ariaLabel,
  lessees,
  today,
  onEdit,
  onDelete,
}: {
  label: string
  ariaLabel: string
  lessees: readonly PropertyLessee[]
  today: string
  onEdit: (lessee: PropertyLessee) => void
  onDelete: (lessee: PropertyLessee) => Promise<void>
}) {
  const { current, history } = splitLesseesByStatus(lessees, today)

  return (
    <div role="group" aria-label={ariaLabel} className="space-y-2">
      <h4 className="font-sans text-sm font-semibold text-ink">{label}</h4>
      <div className="space-y-1.5">
        <h5 className={sectionTitle}>Current lessees</h5>
        {current.length === 0 ? (
          <p className="font-sans text-caption text-ink-soft">
            No current lessee.
          </p>
        ) : (
          <ul aria-label={`Current lessees for ${label}`} className="space-y-2">
            {current.map((lessee) => (
              <LesseeRow
                key={lessee.id}
                lessee={lessee}
                onEdit={() => onEdit(lessee)}
                onDelete={() => onDelete(lessee)}
              />
            ))}
          </ul>
        )}
      </div>
      {history.length > 0 && (
        <div className="space-y-1.5">
          <h5 className={sectionTitle}>Lease history</h5>
          <ul aria-label={`Lease history for ${label}`} className="space-y-2">
            {history.map((lessee) => (
              <LesseeRow
                key={lessee.id}
                lessee={lessee}
                status={lesseeStatus(lessee, today)}
                onEdit={() => onEdit(lessee)}
                onDelete={() => onDelete(lessee)}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

type PropertyDetailsDialogProps = {
  property: Property
  onClose: () => void
}

export default function PropertyDetailsDialog({
  property,
  onClose,
}: PropertyDetailsDialogProps) {
  const updateProperty = useUpdateProperty()
  const createUnit = useCreatePropertyUnit()
  const updateUnit = useUpdatePropertyUnit()
  const deleteUnit = useDeletePropertyUnit()
  const createAccount = useCreatePropertyAccount()
  const updateAccount = useUpdatePropertyAccount()
  const deleteAccount = useDeletePropertyAccount()
  const {
    data: lesseeData,
    isLoading: lesseesLoading,
    error: lesseesError,
    refetch: refetchLessees,
  } = usePropertyLessees()
  const createLessee = useCreatePropertyLessee()
  const updateLessee = useUpdatePropertyLessee()
  const deleteLessee = useDeletePropertyLessee()
  const lessees = lesseeData ?? []
  const today = localDateString()

  const [propertyForm, setPropertyForm] = useState<PropertyEditFormState>(() =>
    editFormFromProperty(property),
  )
  const [propertyError, setPropertyError] = useState<string | null>(null)
  const [newUnitName, setNewUnitName] = useState('')
  const [unitError, setUnitError] = useState<string | null>(null)
  const [accountError, setAccountError] = useState<string | null>(null)
  const [editor, setEditor] = useState<AccountEditor | null>(null)
  const [lesseeError, setLesseeError] = useState<string | null>(null)
  const [lesseeEditor, setLesseeEditor] = useState<LesseeEditor | null>(null)

  useEffect(() => {
    setPropertyForm(editFormFromProperty(property))
    setPropertyError(null)
    setNewUnitName('')
    setUnitError(null)
    setAccountError(null)
    setEditor(null)
    setLesseeError(null)
    setLesseeEditor(null)
  }, [property.id])

  const propertySaving = updateProperty.isPending

  const saveProperty = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPropertyError(null)
    const built = buildUpdatePropertyPayload(propertyForm)

    if (!built.ok) {
      setPropertyError(built.message)
      return
    }

    try {
      await updateProperty.mutateAsync({
        id: property.id,
        changes: built.value,
      })
    } catch (caught) {
      setPropertyError(messageOf(caught, 'The property could not be saved.'))
    }
  }

  const addUnit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setUnitError(null)
    const validated = validateUnitName(newUnitName)

    if (!validated.ok) {
      setUnitError(validated.message)
      return
    }

    try {
      await createUnit.mutateAsync({
        propertyId: property.id,
        name: validated.value,
      })
      setNewUnitName('')
    } catch (caught) {
      setUnitError(messageOf(caught, 'The unit could not be added.'))
    }
  }

  const removeUnit = async (unit: PropertyUnit) => {
    await deleteUnit.mutateAsync(unit.id)
    if (editor !== null && editor.unitId === unit.id) {
      setEditor(null)
    }
    if (lesseeEditor !== null && lesseeEditor.unitId === unit.id) {
      setLesseeEditor(null)
    }
  }

  const startAddAccount = () => {
    setAccountError(null)
    setEditor({
      mode: 'create',
      draft: newAccountDraft(`new-account-${Date.now()}`),
      unitId: null,
    })
  }

  const startEditAccount = (account: PropertyAccount) => {
    setAccountError(null)
    setEditor({
      mode: 'edit',
      accountId: account.id,
      draft: draftFromAccount(account),
      unitId: account.unitId,
    })
  }

  const saveAccount = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (editor === null) return
    setAccountError(null)

    if (editor.mode === 'create') {
      const built = buildAccountRequest(
        property.id,
        editor.unitId,
        editor.draft,
      )

      if (!built.ok) {
        setAccountError(built.message)
        return
      }

      try {
        await createAccount.mutateAsync(built.value)
        setEditor(null)
      } catch (caught) {
        setAccountError(messageOf(caught, 'The account could not be added.'))
      }
      return
    }

    const built = buildAccountChanges(editor.unitId, editor.draft)

    if (!built.ok) {
      setAccountError(built.message)
      return
    }

    try {
      await updateAccount.mutateAsync({
        id: editor.accountId,
        changes: built.value,
      })
      setEditor(null)
    } catch (caught) {
      setAccountError(messageOf(caught, 'The account could not be saved.'))
    }
  }

  const removeAccount = async (account: PropertyAccount) => {
    await deleteAccount.mutateAsync(account.id)
    if (editor?.mode === 'edit' && editor.accountId === account.id) {
      setEditor(null)
    }
  }

  const updateEditorDraft = (draft: AccountDraft) => {
    setEditor((current) => (current === null ? null : { ...current, draft }))
  }

  const startAddLessee = () => {
    setLesseeError(null)
    setLesseeEditor({
      mode: 'create',
      draft: newLesseeDraft(`new-lessee-${Date.now()}`),
      unitId: null,
    })
  }

  const startEditLessee = (lessee: PropertyLessee) => {
    setLesseeError(null)
    setLesseeEditor({
      mode: 'edit',
      lesseeId: lessee.id,
      draft: lesseeDraftFromLessee(lessee),
      unitId: lessee.unitId,
    })
  }

  const saveLessee = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (lesseeEditor === null) return
    setLesseeError(null)

    if (lesseeEditor.mode === 'create') {
      const built = buildCreateLesseeRequest(
        property.id,
        lesseeEditor.unitId,
        lesseeEditor.draft,
      )

      if (!built.ok) {
        setLesseeError(built.message)
        return
      }

      try {
        await createLessee.mutateAsync(built.value)
        setLesseeEditor(null)
      } catch (caught) {
        setLesseeError(messageOf(caught, 'The lessee could not be added.'))
      }
      return
    }

    const built = buildUpdateLesseeRequest(
      lesseeEditor.unitId,
      lesseeEditor.draft,
    )

    if (!built.ok) {
      setLesseeError(built.message)
      return
    }

    try {
      await updateLessee.mutateAsync({
        id: lesseeEditor.lesseeId,
        changes: built.value,
      })
      setLesseeEditor(null)
    } catch (caught) {
      setLesseeError(messageOf(caught, 'The lessee could not be saved.'))
    }
  }

  const removeLessee = async (lessee: PropertyLessee) => {
    await deleteLessee.mutateAsync(lessee.id)
    if (lesseeEditor?.mode === 'edit' && lesseeEditor.lesseeId === lessee.id) {
      setLesseeEditor(null)
    }
  }

  const updateLesseeDraft = (draft: LesseeDraft) => {
    setLesseeEditor((current) =>
      current === null ? null : { ...current, draft },
    )
  }

  const unitLesseesKnowledge = (
    unitId: string,
  ): PropertyDeleteLesseesKnowledge => {
    if (lesseesError !== null) return { kind: 'unknown' }
    if (lesseesLoading) return { kind: 'loading' }
    return {
      kind: 'counted',
      lessees: lesseesForScope(lessees, property.id, unitId),
    }
  }

  const propertyLevelAccounts = property.accounts.filter(
    (account) => account.unitId === null,
  )
  const accountsForUnit = (unitId: string) =>
    property.accounts.filter((account) => account.unitId === unitId)
  const propertyLevelLessees = lesseesForScope(lessees, property.id, null)
  const lesseesForUnit = (unitId: string) =>
    lesseesForScope(lessees, property.id, unitId)
  const accountSaving = createAccount.isPending || updateAccount.isPending
  const lesseeSaving = createLessee.isPending || updateLessee.isPending

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-h-[calc(100vh-2.5rem)] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Property details</DialogTitle>
          <DialogDescription>{property.name}</DialogDescription>
        </DialogHeader>

        <form
          onSubmit={saveProperty}
          aria-label="Property fields"
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="property-name" className={fieldLabel}>
                Property name
              </Label>
              <Input
                id="property-name"
                value={propertyForm.name}
                onChange={(event) =>
                  setPropertyForm((prev) => ({
                    ...prev,
                    name: event.target.value,
                  }))
                }
                className={fieldInput}
              />
            </div>
            <div>
              <Label htmlFor="property-address" className={fieldLabel}>
                Address
              </Label>
              <Input
                id="property-address"
                value={propertyForm.address}
                onChange={(event) =>
                  setPropertyForm((prev) => ({
                    ...prev,
                    address: event.target.value,
                  }))
                }
                className={fieldInput}
              />
            </div>
            <div>
              <Label htmlFor="property-type" className={fieldLabel}>
                Property type
              </Label>
              <Select
                value={propertyForm.type}
                onValueChange={(value) =>
                  setPropertyForm((prev) => ({
                    ...prev,
                    type: value as PropertyType,
                  }))
                }
              >
                <SelectTrigger id="property-type" aria-label="Property type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.values(PROPERTY_TYPE).map((type) => (
                    <SelectItem key={type} value={type}>
                      {PROPERTY_TYPE_LABELS[type]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <div className="flex items-center space-x-2 pb-2">
                <input
                  id="property-isActive"
                  type="checkbox"
                  checked={propertyForm.isActive}
                  onChange={(event) =>
                    setPropertyForm((prev) => ({
                      ...prev,
                      isActive: event.target.checked,
                    }))
                  }
                  className="rounded border-gray-300"
                />
                <Label htmlFor="property-isActive" className="cursor-pointer">
                  Active property
                </Label>
              </div>
            </div>
          </div>
          {propertyError !== null && (
            <p role="alert" className="font-sans text-caption text-stamp">
              {propertyError}
            </p>
          )}
          <div className="flex justify-end">
            <Button
              type="submit"
              disabled={propertySaving}
              className="h-9 rounded-[2px]"
            >
              {propertySaving ? (
                <>
                  <FiLoader className="mr-2 h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : (
                'Save Property'
              )}
            </Button>
          </div>
        </form>

        <section
          aria-label="Units"
          className="space-y-3 border-t border-rule pt-4"
        >
          <h3 className={sectionTitle}>Units</h3>
          {property.units.length === 0 ? (
            <p className="font-sans text-caption text-ink-soft">
              No units recorded.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {property.units.map((unit) => (
                <UnitRow
                  key={unit.id}
                  unit={unit}
                  accounts={accountsForUnit(unit.id)}
                  lesseesKnowledge={unitLesseesKnowledge(unit.id)}
                  onRename={async (name) => {
                    await updateUnit.mutateAsync({
                      id: unit.id,
                      changes: { name },
                    })
                  }}
                  onDelete={() => removeUnit(unit)}
                />
              ))}
            </ul>
          )}
          <form onSubmit={addUnit} className="flex items-end gap-2">
            <div className="flex-1">
              <Label htmlFor="new-unit-name" className={fieldLabel}>
                New unit name
              </Label>
              <Input
                id="new-unit-name"
                value={newUnitName}
                onChange={(event) => setNewUnitName(event.target.value)}
                placeholder="e.g. Unit 1"
                className={fieldInput}
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={createUnit.isPending}
              className="h-9 rounded-[2px]"
            >
              Add Unit
            </Button>
          </form>
          {unitError !== null && (
            <p role="alert" className="font-sans text-caption text-stamp">
              {unitError}
            </p>
          )}
        </section>

        <section
          aria-label="Accounts"
          className="space-y-3 border-t border-rule pt-4"
        >
          <div className="flex items-center justify-between">
            <h3 className={sectionTitle}>Accounts</h3>
            {editor === null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={startAddAccount}
                className="h-8 rounded-[2px]"
              >
                Add Account
              </Button>
            )}
          </div>

          {editor !== null && (
            <form
              onSubmit={saveAccount}
              aria-label={
                editor.mode === 'edit' ? 'Edit account' : 'Add account'
              }
              className="space-y-3 rounded-[2px] border border-rule p-3"
            >
              <PropertyAccountFields
                idPrefix="account-form"
                groupLabel="Account fields"
                draft={editor.draft}
                onChange={updateEditorDraft}
              />
              <div>
                <Label htmlFor="account-scope" className={fieldLabel}>
                  Account scope
                </Label>
                <Select
                  value={editor.unitId ?? PROPERTY_SCOPE}
                  onValueChange={(value) =>
                    setEditor((current) =>
                      current === null
                        ? null
                        : {
                            ...current,
                            unitId: value === PROPERTY_SCOPE ? null : value,
                          },
                    )
                  }
                >
                  <SelectTrigger id="account-scope" aria-label="Account scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={PROPERTY_SCOPE}>
                      Property level
                    </SelectItem>
                    {property.units.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {unit.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {accountError !== null && (
                <p role="alert" className="font-sans text-caption text-stamp">
                  {accountError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditor(null)
                    setAccountError(null)
                  }}
                  className="h-8 rounded-[2px]"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={accountSaving}
                  className="h-8 rounded-[2px]"
                >
                  {editor.mode === 'edit' ? 'Save Account' : 'Add Account'}
                </Button>
              </div>
            </form>
          )}

          <div
            role="group"
            aria-label="Property-level accounts"
            className="space-y-2"
          >
            <h4 className="font-sans text-sm font-semibold text-ink">
              Property-level accounts
            </h4>
            {propertyLevelAccounts.length === 0 ? (
              <p className="font-sans text-caption text-ink-soft">
                No property-level accounts.
              </p>
            ) : (
              <ul className="space-y-2">
                {propertyLevelAccounts.map((account) => (
                  <AccountRow
                    key={account.id}
                    account={account}
                    onEdit={() => startEditAccount(account)}
                    onDelete={() => removeAccount(account)}
                  />
                ))}
              </ul>
            )}
          </div>

          {property.units.map((unit) => {
            const unitAccounts = accountsForUnit(unit.id)

            return (
              <div
                key={unit.id}
                role="group"
                aria-label={`Accounts for ${unit.name}`}
                className="space-y-2"
              >
                <h4 className="font-sans text-sm font-semibold text-ink">
                  {unit.name}
                </h4>
                {unitAccounts.length === 0 ? (
                  <p className="font-sans text-caption text-ink-soft">
                    No accounts for this unit.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {unitAccounts.map((account) => (
                      <AccountRow
                        key={account.id}
                        account={account}
                        onEdit={() => startEditAccount(account)}
                        onDelete={() => removeAccount(account)}
                      />
                    ))}
                  </ul>
                )}
              </div>
            )
          })}
        </section>

        <section
          aria-label="Lessees"
          className="space-y-3 border-t border-rule pt-4"
        >
          <div className="flex items-center justify-between">
            <h3 className={sectionTitle}>Lessees</h3>
            {lesseeEditor === null && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={startAddLessee}
                className="h-8 rounded-[2px]"
              >
                Add Lessee
              </Button>
            )}
          </div>

          {lesseeEditor !== null && (
            <form
              onSubmit={saveLessee}
              aria-label={
                lesseeEditor.mode === 'edit' ? 'Edit lessee' : 'Add lessee'
              }
              className="space-y-3 rounded-[2px] border border-rule p-3"
            >
              <PropertyLesseeFields
                idPrefix="lessee-form"
                groupLabel="Lessee fields"
                draft={lesseeEditor.draft}
                onChange={updateLesseeDraft}
              />
              <div>
                <Label htmlFor="lessee-scope" className={fieldLabel}>
                  Lessee scope
                </Label>
                <Select
                  value={lesseeEditor.unitId ?? PROPERTY_SCOPE}
                  onValueChange={(value) =>
                    setLesseeEditor((current) =>
                      current === null
                        ? null
                        : {
                            ...current,
                            unitId: value === PROPERTY_SCOPE ? null : value,
                          },
                    )
                  }
                >
                  <SelectTrigger id="lessee-scope" aria-label="Lessee scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={PROPERTY_SCOPE}>
                      Property level
                    </SelectItem>
                    {property.units.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {unit.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {lesseeError !== null && (
                <p role="alert" className="font-sans text-caption text-stamp">
                  {lesseeError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setLesseeEditor(null)
                    setLesseeError(null)
                  }}
                  className="h-8 rounded-[2px]"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={lesseeSaving}
                  className="h-8 rounded-[2px]"
                >
                  {lesseeSaving ? (
                    <>
                      <FiLoader className="mr-2 h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : lesseeEditor.mode === 'edit' ? (
                    'Save Lessee'
                  ) : (
                    'Add Lessee'
                  )}
                </Button>
              </div>
            </form>
          )}

          {lesseesError !== null ? (
            <UnreachableState
              surface="lessees"
              onRetry={() => void refetchLessees()}
            />
          ) : lesseesLoading ? (
            <p role="status" className="font-sans text-caption text-ink-soft">
              Loading lessees…
            </p>
          ) : (
            <div className="space-y-4">
              <LesseeGroup
                label="Property-level lessees"
                ariaLabel="Property-level lessees"
                lessees={propertyLevelLessees}
                today={today}
                onEdit={startEditLessee}
                onDelete={removeLessee}
              />
              {property.units.map((unit) => (
                <LesseeGroup
                  key={unit.id}
                  label={unit.name}
                  ariaLabel={`Lessees for ${unit.name}`}
                  lessees={lesseesForUnit(unit.id)}
                  today={today}
                  onEdit={startEditLessee}
                  onDelete={removeLessee}
                />
              ))}
            </div>
          )}
        </section>
      </DialogContent>
    </Dialog>
  )
}
