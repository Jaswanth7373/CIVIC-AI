/**
 * Shrink a photo before upload only when it is worth it:
 * - larger than the server's upload limit (it would be rejected otherwise), or
 * - larger than 2.5 MB on a slow or data-saving connection (2g / 3g / Save-Data).
 *
 * Re-encoding drops EXIF (capture time / GPS), which the server uses as fraud signals, so ordinary photos on
 * normal connections are sent untouched. Output: JPEG, longest side at most 2048 px, quality 0.85; the original
 * is kept when re-encoding does not make it smaller or the browser cannot decode it.
 */
const MAX_SIDE = 2048
const SLOW_LIMIT = 2.5 * 1024 * 1024

function slowConnection() {
  const connection = typeof navigator !== 'undefined' ? navigator.connection : null
  return Boolean(connection && (connection.saveData || /(^|-)(2g|3g)$/.test(connection.effectiveType || '')))
}

export function shouldCompress(file, maxSizeMB) {
  if (!file || !String(file.type).startsWith('image/') || file.type === 'image/gif') return false
  if (maxSizeMB && file.size > maxSizeMB * 1024 * 1024) return true
  return file.size > SLOW_LIMIT && slowConnection()
}

export async function compressImage(file, { maxSide = MAX_SIDE, quality = 0.85 } = {}) {
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const width = Math.round(bitmap.width * scale)
  const height = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height)
  bitmap.close?.()
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
  if (!blob || blob.size >= file.size) return file
  const name = String(file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg'
  return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified })
}

export async function prepareUpload(file, maxSizeMB) {
  return shouldCompress(file, maxSizeMB) ? compressImage(file) : file
}
