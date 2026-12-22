/**
 * useUrlFilters(): `[filters, setFilters]` kept in the page's query string (urlState.js), so a reload, the back
 * button and shared links keep them. The explorer sends them to /complaints/geo/ (filtersToApi).
 * activeFilterCount(filters): how many filters are on (for the button label).
 */
import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { decodeFilters, encodeFilters } from '../urlState'

export function useUrlFilters() {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => decodeFilters(params), [params])
  const setFilters = useCallback(
    (update) => {
      setParams(
        (current) => {
          const next = typeof update === 'function' ? update(decodeFilters(current)) : update
          return encodeFilters(next, new URLSearchParams(current))
        },
        { replace: true, preventScrollReset: true },
      )
    },
    [setParams],
  )
  return [filters, setFilters]
}

export function activeFilterCount(filters) {
  return Object.values(filters ?? {}).filter((value) => (Array.isArray(value) ? value.length : Boolean(value))).length
}

