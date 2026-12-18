import { useRef, useState } from 'react'
import { useCreateProperty } from '../hooks/useProperties'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog'
import { FiLoader } from 'react-icons/fi'
import { PROPERTY_TYPE, PROPERTY_TYPE_LABELS } from '#/lib/domain'
import type { PropertyType } from '#/lib/domain'
import PropertyAccountFields from './PropertyAccountFields'
import {
  buildCreatePropertyPayload,
  emptyCreatePropertyForm,
  newAccountDraft,
  newUnitDraft,
} from '../properties/propertyForm'
import type {
  AccountDraft,
  CreatePropertyFormState,
} from '../properties/propertyForm'

const fieldLabel =
  'mb-1.5 block font-sans text-caption font-semibold uppercase tracking-[0.14em] text-ink-soft'
const fieldInput =
  'h-9 w-full rounded-[2px] border border-rule bg-paper px-3 text-base text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-1 focus:ring-offset-paper sm:text-sm'

type PropertyModalProps = {
  children: React.ReactNode
}

export default function PropertyModal({ children }: PropertyModalProps) {
  const createPropertyMutation = useCreateProperty()
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [formState, setFormState] = useState<CreatePropertyFormState>(
    emptyCreatePropertyForm,
  )
  const [failure, setFailure] = useState<string | null>(null)
  const keyCounter = useRef(0)

  const nextKey = (prefix: string) => `${prefix}-${++keyCounter.current}`

  const resetForm = () => {
    setFormState(emptyCreatePropertyForm())
    setFailure(null)
  }

  const closeDialog = () => {
    setIsDialogOpen(false)
    resetForm()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setFailure(null)

    const built = buildCreatePropertyPayload(formState)

    if (!built.ok) {
      setFailure(built.message)
      return
    }

    try {
      await createPropertyMutation.mutateAsync(built.value)
      closeDialog()
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : 'Failed to create property.',
      )
    }
  }

  const updateField = <K extends keyof CreatePropertyFormState>(
    field: K,
    value: CreatePropertyFormState[K],
  ) => {
    setFormState((prev) => ({ ...prev, [field]: value }))
  }

  const addUnit = () => {
    setFormState((prev) => ({
      ...prev,
      units: [...prev.units, newUnitDraft(nextKey('unit'))],
    }))
  }

  const removeUnit = (unitKey: string) => {
    setFormState((prev) => ({
      ...prev,
      units: prev.units.filter((unit) => unit.key !== unitKey),
    }))
  }

  const renameUnit = (unitKey: string, name: string) => {
    setFormState((prev) => ({
      ...prev,
      units: prev.units.map((unit) =>
        unit.key === unitKey ? { ...unit, name } : unit,
      ),
    }))
  }

  const addUnitAccount = (unitKey: string) => {
    setFormState((prev) => ({
      ...prev,
      units: prev.units.map((unit) =>
        unit.key === unitKey
          ? {
              ...unit,
              accounts: [
                ...unit.accounts,
                newAccountDraft(nextKey('unit-account')),
              ],
            }
          : unit,
      ),
    }))
  }

  const updateUnitAccount = (
    unitKey: string,
    accountKey: string,
    next: AccountDraft,
  ) => {
    setFormState((prev) => ({
      ...prev,
      units: prev.units.map((unit) =>
        unit.key === unitKey
          ? {
              ...unit,
              accounts: unit.accounts.map((account) =>
                account.key === accountKey ? next : account,
              ),
            }
          : unit,
      ),
    }))
  }

  const removeUnitAccount = (unitKey: string, accountKey: string) => {
    setFormState((prev) => ({
      ...prev,
      units: prev.units.map((unit) =>
        unit.key === unitKey
          ? {
              ...unit,
              accounts: unit.accounts.filter(
                (account) => account.key !== accountKey,
              ),
            }
          : unit,
      ),
    }))
  }

  const addPropertyAccount = () => {
    setFormState((prev) => ({
      ...prev,
      accounts: [
        ...prev.accounts,
        newAccountDraft(nextKey('property-account')),
      ],
    }))
  }

  const updatePropertyAccount = (accountKey: string, next: AccountDraft) => {
    setFormState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((account) =>
        account.key === accountKey ? next : account,
      ),
    }))
  }

  const removePropertyAccount = (accountKey: string) => {
    setFormState((prev) => ({
      ...prev,
      accounts: prev.accounts.filter((account) => account.key !== accountKey),
    }))
  }

  return (
    <Dialog
      open={isDialogOpen}
      onOpenChange={(open) => {
        setIsDialogOpen(open)
        if (!open) resetForm()
      }}
    >
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="max-h-[calc(100vh-2.5rem)] overflow-y-auto sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>Add New Property</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="name">Property Name</Label>
            <Input
              id="name"
              value={formState.name}
              onChange={(e) => updateField('name', e.target.value)}
              placeholder="Enter property name"
              required
            />
          </div>

          <div>
            <Label htmlFor="address">Address</Label>
            <Input
              id="address"
              value={formState.address}
              onChange={(e) => updateField('address', e.target.value)}
              placeholder="Enter property address"
              required
            />
          </div>

          <div>
            <Label htmlFor="type">Property Type</Label>
            <Select
              value={formState.type}
              onValueChange={(value) =>
                updateField('type', value as PropertyType)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={PROPERTY_TYPE.RESIDENTIAL}>
                  {PROPERTY_TYPE_LABELS[PROPERTY_TYPE.RESIDENTIAL]}
                </SelectItem>
                <SelectItem value={PROPERTY_TYPE.COMMERCIAL}>
                  {PROPERTY_TYPE_LABELS[PROPERTY_TYPE.COMMERCIAL]}
                </SelectItem>
                <SelectItem value={PROPERTY_TYPE.LOT}>
                  {PROPERTY_TYPE_LABELS[PROPERTY_TYPE.LOT]}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center space-x-2">
            <input
              id="isActive"
              type="checkbox"
              checked={formState.isActive}
              onChange={(e) => updateField('isActive', e.target.checked)}
              className="rounded border-gray-300"
            />
            {/* The Label is a sibling of its checkbox, so the base rule's
                label:has(> input) cannot reach it from here; this one Label
                carries the pointer itself. */}
            <Label htmlFor="isActive" className="cursor-pointer">
              Active Property
            </Label>
          </div>

          <section
            aria-label="Units"
            className="space-y-3 border-t border-rule pt-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft">
                Units
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addUnit}
                className="h-8 rounded-[2px]"
              >
                Add Unit
              </Button>
            </div>
            {formState.units.length === 0 ? (
              <p className="font-sans text-caption text-ink-soft">
                No units added.
              </p>
            ) : (
              <div className="space-y-3">
                {formState.units.map((unit, unitIndex) => (
                  <div
                    key={unit.key}
                    role="group"
                    aria-label={`Unit ${unitIndex + 1}`}
                    className="space-y-2.5 rounded-[2px] border border-rule p-3"
                  >
                    <div className="flex items-end gap-2">
                      <div className="flex-1">
                        <Label
                          htmlFor={`create-unit-${unitIndex}-name`}
                          className={fieldLabel}
                        >
                          Unit name
                        </Label>
                        <Input
                          id={`create-unit-${unitIndex}-name`}
                          value={unit.name}
                          onChange={(e) => renameUnit(unit.key, e.target.value)}
                          placeholder="e.g. Unit 1"
                          className={fieldInput}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeUnit(unit.key)}
                        aria-label={`Remove unit ${unitIndex + 1}`}
                        className="h-9 rounded-[2px] px-2 text-stamp hover:text-stamp"
                      >
                        Remove unit
                      </Button>
                    </div>

                    <div className="space-y-2">
                      {unit.accounts.map((account, accountIndex) => (
                        <PropertyAccountFields
                          key={account.key}
                          idPrefix={`create-unit-${unitIndex}-account-${accountIndex}`}
                          groupLabel={`Unit ${unitIndex + 1} account ${accountIndex + 1}`}
                          draft={account}
                          onChange={(next) =>
                            updateUnitAccount(unit.key, account.key, next)
                          }
                          onRemove={() =>
                            removeUnitAccount(unit.key, account.key)
                          }
                          removeLabel={`Remove account ${accountIndex + 1} from unit ${unitIndex + 1}`}
                        />
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => addUnitAccount(unit.key)}
                        aria-label={`Add account to unit ${unitIndex + 1}`}
                        className="h-8 rounded-[2px]"
                      >
                        Add account
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section
            aria-label="Property-level accounts"
            className="space-y-3 border-t border-rule pt-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-sans text-caption font-semibold uppercase tracking-[0.16em] text-ink-soft">
                Property Accounts
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addPropertyAccount}
                className="h-8 rounded-[2px]"
              >
                Add property account
              </Button>
            </div>
            {formState.accounts.length === 0 ? (
              <p className="font-sans text-caption text-ink-soft">
                No property-level accounts added.
              </p>
            ) : (
              <div className="space-y-2.5">
                {formState.accounts.map((account, index) => (
                  <PropertyAccountFields
                    key={account.key}
                    idPrefix={`create-property-account-${index}`}
                    groupLabel={`Property-level account ${index + 1}`}
                    draft={account}
                    onChange={(next) =>
                      updatePropertyAccount(account.key, next)
                    }
                    onRemove={() => removePropertyAccount(account.key)}
                    removeLabel={`Remove property account ${index + 1}`}
                  />
                ))}
              </div>
            )}
          </section>

          {failure !== null && (
            <p
              role="alert"
              className="rounded-[2px] border border-stamp px-3 py-2 font-sans text-caption text-stamp"
            >
              {failure}
            </p>
          )}

          <div className="flex justify-end space-x-2 pt-4">
            <Button
              type="button"
              variant="outline"
              className="h-9 rounded-[2px]"
              onClick={closeDialog}
              disabled={createPropertyMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              className="h-9 rounded-[2px]"
              disabled={createPropertyMutation.isPending}
            >
              {createPropertyMutation.isPending ? (
                <>
                  <FiLoader className="mr-2 h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                'Create Property'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
