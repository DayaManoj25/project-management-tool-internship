import { formatBytes } from './format'

// Same rules as the server (it checks again, and also checks the file's
// CONTENT). Checking here too just saves uploading 10 MB to be told "no".
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const ALLOWED_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'zip', 'docx', 'xlsx', 'pptx', 'txt', 'log', 'csv', 'md']

export function checkFile(file: File): string | null {
  const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : ''
  if (!ALLOWED_EXTENSIONS.includes(extension)) return `“${file.name}” can't be attached. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}.`
  if (file.size > MAX_FILE_BYTES) return `“${file.name}” is ${formatBytes(file.size)}; the limit is 10 MB.`
  if (file.size === 0) return `“${file.name}” is empty.`
  return null
}
