import { Suspense, lazy, useCallback, useRef, useState } from 'react'
import { ConfirmContext } from '@/context/contexts'

// The dialog (and the Modal under it) is fetched the first time a confirmation is asked for, not at start-up;
// once shown it stays mounted, so closing it animates as before.
const ConfirmDialog = lazy(() => import('./ConfirmDialog').then((module) => ({ default: module.ConfirmDialog })))

/**
 * Provides the promise-based `confirm()` used by `useConfirm()`. One dialog instance serves the whole app;
 * if a new confirmation is requested while one is open, the previous one resolves to false.
 */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null)
  const resolverRef = useRef(null)

  const settle = useCallback((result) => {
    resolverRef.current?.(result)
    resolverRef.current = null
    setRequest((current) => (current ? { ...current, open: false } : current))
  }, [])

  const confirm = useCallback((options = {}) => {
    const normalized = typeof options === 'string' ? { message: options } : options
    resolverRef.current?.(false)
    return new Promise((resolve) => {
      resolverRef.current = resolve
      setRequest({
        open: true,
        title: normalized.title ?? 'Are you sure?',
        message: normalized.message ?? normalized.description ?? '',
        confirmLabel: normalized.confirmLabel ?? 'Confirm',
        cancelLabel: normalized.cancelLabel ?? 'Cancel',
        tone: normalized.tone ?? 'primary',
      })
    })
  }, [])

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request ? (
        <Suspense fallback={null}>
          <ConfirmDialog
            open={Boolean(request.open)}
            title={request.title}
            message={request.message}
            confirmLabel={request.confirmLabel}
            cancelLabel={request.cancelLabel}
            tone={request.tone}
            onConfirm={() => settle(true)}
            onCancel={() => settle(false)}
          />
        </Suspense>
      ) : null}
    </ConfirmContext.Provider>
  )
}

export default ConfirmProvider
