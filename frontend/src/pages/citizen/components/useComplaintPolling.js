import { useEffect, useRef } from 'react'

/** How often an open complaint page re-reads the complaint while the tab is visible (a safety net under realtime). */
export const REFRESH_MS = 30_000

/**
 * Re-runs `refetch` every 30 seconds while the tab is visible, and at once when the tab becomes visible again
 * after more than 30 seconds (moved here from the old tracking page when it merged into the details page).
 */
export function useComplaintPolling(id, refetch) {
  const lastRunRef = useRef(0)
  useEffect(() => {
    lastRunRef.current = Date.now()
    const tick = () => {
      lastRunRef.current = Date.now()
      refetch()
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') tick()
    }, REFRESH_MS)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRunRef.current >= REFRESH_MS) tick()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [id, refetch])
}
