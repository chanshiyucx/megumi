import { apiReadOptional, apiRequest, apiWrite, isPlainObject } from '@/lib/api'
import type { BookProgress, ComicProgress } from '@/types/library'

export interface ProgressSnapshot {
  comics: Record<string, ComicProgress>
  books: Record<string, BookProgress>
}

export type ProgressCollection = keyof ProgressSnapshot

export const PROGRESS_COLLECTIONS: readonly ProgressCollection[] = [
  'comics',
  'books',
]

// Matches worker/src/index.ts limits so persisted entries never cause HTTP 400.
const MAX_PROGRESS_KEY_LENGTH = 1024
const MAX_CHAPTER_TITLE_LENGTH = 1024

export function emptyProgressSnapshot(): ProgressSnapshot {
  return { comics: {}, books: {} }
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function normalizeEntry(
  value: unknown,
  allowChapterTitle: boolean,
): BookProgress | null {
  if (!isPlainObject(value)) return null
  if (
    !isNonNegativeInt(value.current) ||
    !isNonNegativeInt(value.total) ||
    typeof value.percent !== 'number' ||
    !Number.isFinite(value.percent) ||
    value.percent < 0 ||
    !isPositiveFinite(value.lastRead)
  ) {
    return null
  }

  const entry: BookProgress = {
    current: value.current,
    total: value.total,
    percent: Math.min(100, value.percent),
    lastRead: value.lastRead,
  }
  if (
    allowChapterTitle &&
    typeof value.currentChapterTitle === 'string' &&
    value.currentChapterTitle.length > 0 &&
    value.currentChapterTitle.length <= MAX_CHAPTER_TITLE_LENGTH
  ) {
    entry.currentChapterTitle = value.currentChapterTitle
  }
  return entry
}

export function normalizeProgressSnapshot(value: unknown): ProgressSnapshot {
  const snapshot = emptyProgressSnapshot()
  if (!isPlainObject(value)) return snapshot
  for (const collection of PROGRESS_COLLECTIONS) {
    const source = value[collection]
    if (!isPlainObject(source)) continue
    const allowChapterTitle = collection === 'books'
    for (const [id, entry] of Object.entries(source)) {
      if (!id || id === '__proto__' || id.length > MAX_PROGRESS_KEY_LENGTH) {
        continue
      }
      const normalized = normalizeEntry(entry, allowChapterTitle)
      if (normalized) snapshot[collection][id] = normalized
    }
  }
  return snapshot
}

export async function fetchRemoteProgress() {
  return normalizeProgressSnapshot(await apiReadOptional('/progress'))
}

export async function pushRemoteProgress(
  patch: ProgressSnapshot,
  { keepalive = false }: { keepalive?: boolean } = {},
) {
  const response = keepalive
    ? await apiRequest('/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(patch),
        keepalive: true,
      })
    : await apiWrite('/progress', 'PATCH', patch)
  return normalizeProgressSnapshot(response)
}
