/**
 * Offline outbox for complaint reports (IndexedDB, no dependencies).
 *
 * A report that cannot reach the server (offline, network error, timeout) is stored with its fields and photo
 * blobs under its idempotency key (`client_request_id`). `flushOutbox()` re-sends every stored report of the
 * signed-in user with the same `Idempotency-Key`, so a report that actually arrived before the connection
 * dropped is never filed twice (the server replays it). Validation errors (HTTP 4xx) are kept and marked
 * `needsAttention` instead of retried forever.
 *
 * Triggers: the `online` event, app start, and the service worker's Background Sync (`civicai-outbox` tag),
 * which wakes an open tab. Browsers without Background Sync (Safari, Firefox) rely on the first two.
 */
const DB_NAME = 'civicai-outbox'
const STORE = 'reports'
export const OUTBOX_EVENT = 'civicai:outbox-changed'

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore(mode, action) {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const result = action(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(result?.result ?? result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

function changed() {
  window.dispatchEvent(new Event(OUTBOX_EVENT))
}

/** Store a FormData under `id` for `userId`. Files keep their name and type. */
export async function saveToOutbox({ id, userId, formData, label }) {
  const fields = []
  const files = []
  for (const [key, value] of formData.entries()) {
    if (typeof value === 'string') fields.push([key, value])
    else files.push({ key, name: value.name || 'photo.jpg', type: value.type || 'image/jpeg', blob: value })
  }
  const item = { id, userId, label: label || '', createdAt: Date.now(), fields, files, attempts: 0, lastError: '', needsAttention: false }
  await withStore('readwrite', (store) => store.put(item))
  changed()
  requestBackgroundSync()
  return item
}

export async function listOutbox(userId) {
  const all = await withStore('readonly', (store) => store.getAll())
  return (all ?? []).filter((item) => userId == null || item.userId === userId).sort((a, b) => a.createdAt - b.createdAt)
}

export async function removeFromOutbox(id) {
  await withStore('readwrite', (store) => store.delete(id))
  changed()
}

async function update(item) {
  await withStore('readwrite', (store) => store.put(item))
}

export function rebuildFormData(item) {
  const data = new FormData()
  item.fields.forEach(([key, value]) => data.append(key, value))
  item.files.forEach((file) => data.append(file.key, new File([file.blob], file.name, { type: file.type })))
  return data
}

let flushing = null

/**
 * Send every stored report of `userId` with `send(formData, id)`. Returns `{sent, failed, pending}`.
 * Stops at the first network failure (the rest would fail the same way).
 */
export function flushOutbox(userId, send) {
  if (flushing) return flushing
  flushing = (async () => {
    let sent = 0
    let failed = 0
    try {
      const items = await listOutbox(userId)
      for (const item of items) {
        if (item.needsAttention) continue
        try {
          await send(rebuildFormData(item), item.id)
          await removeFromOutbox(item.id)
          sent += 1
        } catch (error) {
          const status = error?.response?.status
          item.attempts += 1
          item.lastError = String(error?.response?.data?.detail || error?.message || 'Failed')
          if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) item.needsAttention = true
          await update(item)
          failed += 1
          if (!status) break
        }
      }
      return { sent, failed, pending: (await listOutbox(userId)).length }
    } finally {
      flushing = null
      changed()
    }
  })()
  return flushing
}

/** Ask the service worker to wake us when connectivity returns (Chromium Background Sync). */
export async function requestBackgroundSync() {
  try {
    const registration = await navigator.serviceWorker?.ready
    await registration?.sync?.register('civicai-outbox')
  } catch {
    // unsupported or denied: the `online` event and app start still flush the outbox
  }
}
