import { usePropertiesWithStates } from './useProperties'
import { usePropertySummaries } from './usePropertySummaries'
import { useTransactions } from './useTransactions'

export function usePropertySidebar() {
  const { properties, isLoading, error } = usePropertiesWithStates()
  const { transactions } = useTransactions()
  const propertySummaries = usePropertySummaries(properties, transactions)

  return {
    properties,
    propertySummaries,
    isLoading,
    error,
  }
}
