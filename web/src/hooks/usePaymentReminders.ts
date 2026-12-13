// web/src/hooks/usePaymentReminders.ts
// The reminders domain's data layer: labels, reminders, and the occurrence
// edit. Reads ask with the browser's local date (`today`), which bounds an
// open-ended generation horizon; every mutation invalidates the keys the
// change reaches, so a list's next pending due date refreshes with the row.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'

import {
  paymentLabelsApi,
  paymentOccurrencesApi,
  paymentRemindersApi,
  queryKeys,
} from '#/lib/api-client'
import type {
  CreatePaymentLabelRequest,
  CreatePaymentReminderRequest,
  UpdatePaymentLabelRequest,
  UpdatePaymentOccurrenceRequest,
  UpdatePaymentReminderRequest,
} from '#/lib/domain'
import { localDateString } from '#/lib/format'

function invalidateLabels(queryClient: QueryClient): Promise<void[]> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.paymentLabels.all }),
    // A label's name travels on every reminder summary and detail.
    queryClient.invalidateQueries({ queryKey: queryKeys.paymentReminders.all }),
  ])
}

function invalidateReminders(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({
    queryKey: queryKeys.paymentReminders.all,
  })
}

// --- labels ---

export const usePaymentLabels = () =>
  useQuery({
    queryKey: queryKeys.paymentLabels.list(),
    queryFn: paymentLabelsApi.getAll,
    retry: 1,
  })

export const useCreatePaymentLabel = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (label: CreatePaymentLabelRequest) =>
      paymentLabelsApi.create(label),
    onSuccess: () => invalidateLabels(queryClient),
  })
}

export const useUpdatePaymentLabel = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePaymentLabelRequest
    }) => paymentLabelsApi.update(id, changes),
    onSuccess: () => invalidateLabels(queryClient),
  })
}

export const useDeletePaymentLabel = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => paymentLabelsApi.remove(id),
    onSuccess: () => invalidateLabels(queryClient),
  })
}

// --- reminders ---

export const usePaymentReminders = () =>
  useQuery({
    queryKey: queryKeys.paymentReminders.list(),
    queryFn: () => paymentRemindersApi.getAll(localDateString()),
    retry: 1,
  })

export const usePaymentReminder = (id: string) =>
  useQuery({
    queryKey: queryKeys.paymentReminders.detail(id),
    queryFn: () => paymentRemindersApi.getById(id, localDateString()),
    enabled: id !== '',
    retry: 1,
  })

export const useCreatePaymentReminder = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (reminder: CreatePaymentReminderRequest) =>
      paymentRemindersApi.create({
        ...reminder,
        today: reminder.today ?? localDateString(),
      }),
    onSuccess: () => invalidateReminders(queryClient),
  })
}

export const useUpdatePaymentReminder = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePaymentReminderRequest
    }) =>
      paymentRemindersApi.update(id, {
        ...changes,
        today: changes.today ?? localDateString(),
      }),
    onSuccess: () => invalidateReminders(queryClient),
  })
}

export const useDeletePaymentReminder = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (id: string) => paymentRemindersApi.remove(id),
    onSuccess: () => invalidateReminders(queryClient),
  })
}

// --- occurrences ---

export const useUpdatePaymentOccurrence = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({
      id,
      changes,
    }: {
      id: string
      changes: UpdatePaymentOccurrenceRequest
    }) => paymentOccurrencesApi.update(id, changes),
    // The detail carries the occurrences and the list carries nextDueDate.
    onSuccess: () => invalidateReminders(queryClient),
  })
}
