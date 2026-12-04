import { apiReadOptional, apiRequest, apiWrite } from '@/lib/api'
import type { BookProgress, ComicProgress } from '@/types/library'

export interface ProgressSnapshot {
  comics: Record<string, ComicProgress>
  books: Record<string, BookProgress>
}

export type ProgressCollection = keyof ProgressSnapshot

export const PROGRESS_COLLECTIONS: ProgressCollection[] = ['comics', 'books']

export function emptyProgressSnapshot(): ProgressSnapshot {
  return { comics: {}, books: {} }
}

function normalizeEntry(value: unknown): BookProgress | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Partial<BookProgress>
  if (
    typeof source.current !== 'number' ||
    typeof source.total !== 'number' ||
    typeof source.percent !== 'number' ||
    typeof source.lastRead !== 'number'
  ) {
    return null
  }

  const entry: BookProgress = {
    current: source.current,
    total: source.total,
    percent: source.percent,
    lastRead: source.lastRead,
  }
  if (typeof source.currentChapterTitle === 'string') {
    entry.currentChapterTitle = source.currentChapterTitle
  }
  return entry
}

function normalizeSnapshot(value: unknown): ProgressSnapshot {
  const snapshot = emptyProgressSnapshot()
  if (!value || typeof value !== 'object') return snapshot
  for (const collection of PROGRESS_COLLECTIONS) {
    const source = (value as Partial<Record<ProgressCollection, unknown>>)[
      collection
    ]
    if (!source || typeof source !== 'object') continue
    for (const [id, entry] of Object.entries(source)) {
      const normalized = normalizeEntry(entry)
      if (normalized) snapshot[collection][id] = normalized
    }
  }
  return snapshot
}

export async function fetchRemoteProgress() {
  return normalizeSnapshot(await apiReadOptional('/progress'))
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
  return normalizeSnapshot(response)
}
