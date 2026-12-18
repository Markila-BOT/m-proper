import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  propertiesApi,
  propertyAccountsApi,
  propertyLesseesApi,
  propertyUnitsApi,
  queryKeys,
} from '#/lib/api-client'
import type {
  CreatePropertyAccountRequest,
  CreatePropertyLesseeRequest,
  CreatePropertyRequest,
  CreatePropertyUnitRequest,
  UpdatePropertyAccountRequest,
  UpdatePropertyLesseeRequest,
  UpdatePropertyRequest,
  UpdatePropertyUnitRequest,
} from '#/lib/domain'
import {
  invalidatePropertiesQueries,
  invalidatePropertyDeletionQueries,
  invalidatePropertyLesseesQueries,
} from '#/lib/propertyQueries'
import { usePropertyStore } from '../stores/propertyStore'

// Hook to get all properties
export const useProperties = () => {
  return useQuery({
    queryKey: queryKeys.properties.all,
    queryFn: propertiesApi.getAll,
    // One quick retry covers a dev-server restart blip; the unreachable
    // state lands within ~1s instead of the default three-attempt window,
    // so the page says what happened instead of sitting on the silent
    // zero. This query only — no retry-policy redesign.
    retry: 1,
  })
}

// Hook to create a new property
export const useCreateProperty = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (property: CreatePropertyRequest) =>
      propertiesApi.create(property),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
    onError: (error: Error) => {
      console.error('Failed to create property:', error)
    },
  })
}

// Hook to update an existing property's fields
export const useUpdateProperty = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePropertyRequest
    }) => propertiesApi.update(id, changes),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
  })
}

// Hook to delete a property by ID
export const useDeleteProperty = () => {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => propertiesApi.delete(id),
    onSuccess: () => invalidatePropertyDeletionQueries(queryClient),
    onError: (error: Error) => {
      console.error('Failed to delete property:', error)
    },
  })
}

export const useCreatePropertyUnit = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (unit: CreatePropertyUnitRequest) =>
      propertyUnitsApi.create(unit),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
  })
}

export const useUpdatePropertyUnit = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePropertyUnitRequest
    }) => propertyUnitsApi.update(id, changes),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
  })
}

export const useDeletePropertyUnit = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => propertyUnitsApi.remove(id),
    // Deleting a unit cascades only its own lessees, so both queries refresh.
    onSuccess: () =>
      Promise.all([
        invalidatePropertiesQueries(queryClient),
        invalidatePropertyLesseesQueries(queryClient),
      ]),
  })
}

export const useCreatePropertyAccount = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (account: CreatePropertyAccountRequest) =>
      propertyAccountsApi.create(account),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
  })
}

export const useUpdatePropertyAccount = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePropertyAccountRequest
    }) => propertyAccountsApi.update(id, changes),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
  })
}

export const useDeletePropertyAccount = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => propertyAccountsApi.remove(id),
    onSuccess: () => invalidatePropertiesQueries(queryClient),
  })
}

export const usePropertyLessees = () =>
  useQuery({
    queryKey: queryKeys.propertyLessees.list(),
    queryFn: propertyLesseesApi.getAll,
    retry: 1,
  })

export const useCreatePropertyLessee = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (lessee: CreatePropertyLesseeRequest) =>
      propertyLesseesApi.create(lessee),
    onSuccess: () => invalidatePropertyLesseesQueries(queryClient),
  })
}

export const useUpdatePropertyLessee = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePropertyLesseeRequest
    }) => propertyLesseesApi.update(id, changes),
    onSuccess: () => invalidatePropertyLesseesQueries(queryClient),
  })
}

export const useDeletePropertyLessee = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => propertyLesseesApi.remove(id),
    onSuccess: () => invalidatePropertyLesseesQueries(queryClient),
  })
}

// Hook to get properties with loading and error states
export const usePropertiesWithStates = () => {
  const { data: properties, isLoading, error, refetch } = useProperties()

  return {
    properties: properties || [],
    isLoading,
    error,
    refetch,
    isEmpty: !isLoading && (!properties || properties.length === 0),
  }
}

// Hook to get selected property from Zustand store
export const useSelectedProperty = () => {
  const { selectedProperty, setSelectedProperty } = usePropertyStore()

  return {
    selectedProperty,
    setSelectedProperty,
  }
}
