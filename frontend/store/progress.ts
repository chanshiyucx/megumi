import { create } from 'zustand'
import {
  persist,
  type PersistStorage,
  type StorageValue,
} from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import {
  emptyProgressSnapshot,
  fetchRemoteProgress,
  isProgressSyncEnabled,
  PROGRESS_COLLECTIONS,
  pushRemoteProgress,
  type ProgressCollection,
  type ProgressSnapshot,
} from '@/lib/remote-progress'
import type { BookProgress, ComicProgress } from '@/types/library'

export type { ProgressCollection } from '@/lib/remote-progress'

interface ProgressState {
  comics: Record<string, ComicProgress>
  books: Record<string, BookProgress>
  // Newer remote positions for items on screen, offered rather than applied.
  remote: ProgressSnapshot
  updateComicProgress: (comicId: string, progress: ComicProgress) => void
  updateBookProgress: (bookId: string, progress: BookProgress) => void
  refresh: () => Promise<void>
  // Adopts the remote position (with lastRead); the reader then moves there.
  acceptRemote: (collection: ProgressCollection, id: string) => void
  // Drops the remote position and marks the local one latest everywhere.
  dismissRemote: (collection: ProgressCollection, id: string) => void
}

interface PersistedProgressState {
  comics: Record<string, ComicProgress>
  books: Record<string, BookProgress>
}

// Positions change on every line scrolled, so localStorage writes and Worker
// pushes are batched.
const PERSIST_DELAY_MS = 1000
const PUSH_DELAY_MS = 5000
const PUSH_CHUNK_ENTRIES = 1000
// keepalive requests share a 64 KB body budget per page.
const KEEPALIVE_CHUNK_BYTES = 60 * 1024

const utf8 = new TextEncoder()

const dirty: Record<ProgressCollection, Set<string>> = {
  comics: new Set(),
  books: new Set(),
}
const viewing = new Map<string, number>()
let pushTimer: ReturnType<typeof setTimeout> | null = null
let refreshLoad: Promise<void> | null = null

function progressKey(collection: ProgressCollection, id: string) {
  return `${collection}:${id}`
}

/**
 * Marks an item as on screen until cleanup. Meanwhile newer remote positions
 * wait in `remote`; items off screen take them directly.
 */
export function watchProgress(collection: ProgressCollection, id: string) {
  const key = progressKey(collection, id)
  viewing.set(key, (viewing.get(key) ?? 0) + 1)
  return () => {
    const count = (viewing.get(key) ?? 1) - 1
    if (count > 0) {
      viewing.set(key, count)
      return
    }
    viewing.delete(key)
    settleOffered(collection, id)
  }
}

// Once off screen, an unanswered offer is taken unless this device read on
// after it arrived.
function settleOffered(collection: ProgressCollection, id: string) {
  const state = useProgressStore.getState()
  const offered = state.remote[collection][id]
  if (!offered) return
  const local = state[collection][id]
  const apply = !local || offered.lastRead > local.lastRead
  useProgressStore.setState((draft) => {
    delete draft.remote[collection][id]
    if (apply) draft[collection][id] = offered
  })
}

/**
 * localStorage written PERSIST_DELAY_MS after the first change, or at once
 * when the page hides.
 */
function createDeferredStorage<S>(): PersistStorage<S> | undefined {
  if (typeof window === 'undefined') return undefined

  const pending = new Map<string, StorageValue<S>>()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    for (const [name, value] of pending) {
      try {
        localStorage.setItem(name, JSON.stringify(value))
      } catch (error) {
        console.error('Failed to save progress:', error)
      }
    }
    pending.clear()
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush()
  })

  return {
    getItem: (name) => {
      const value = pending.get(name)
      if (value) return value
      const stored = localStorage.getItem(name)
      return stored ? (JSON.parse(stored) as StorageValue<S>) : null
    },
    setItem: (name, value) => {
      pending.set(name, value)
      timer ??= setTimeout(flush, PERSIST_DELAY_MS)
    },
    removeItem: (name) => {
      pending.delete(name)
      localStorage.removeItem(name)
    },
  }
}

function isProgressRecord(value: unknown) {
  return value && typeof value === 'object' ? value : {}
}

function mergePersistedProgress(
  persisted: unknown,
  current: ProgressState,
): ProgressState {
  if (!persisted || typeof persisted !== 'object') return current

  const state = persisted as Partial<PersistedProgressState>
  const books = isProgressRecord(state.books) as Record<string, BookProgress>
  // Older saves wrote '' before the first chapter, which the Worker refuses.
  for (const entry of Object.values(books)) {
    if (entry?.currentChapterTitle === '') delete entry.currentChapterTitle
  }
  return {
    ...current,
    comics: isProgressRecord(state.comics) as Record<string, ComicProgress>,
    books,
  }
}

// Re-saving an unchanged position (on open/restore) must not refresh lastRead,
// or merely opening a device would override another device's progress.
function samePosition(a: BookProgress | undefined, b: BookProgress) {
  return (
    a?.current === b.current &&
    a.total === b.total &&
    a.currentChapterTitle === b.currentChapterTitle
  )
}

// lastRead only moves forward per entry, even against a clock running ahead,
// so the Worker never refuses a local write as older.
function withNextLastRead<T extends BookProgress>(
  previous: BookProgress | undefined,
  progress: T,
): T {
  return previous && progress.lastRead <= previous.lastRead
    ? { ...progress, lastRead: previous.lastRead + 1 }
    : progress
}

function markDirty(collection: ProgressCollection, id: string) {
  if (!isProgressSyncEnabled()) return
  dirty[collection].add(id)
  if (pushTimer === null) {
    pushTimer = setTimeout(() => {
      void pushProgress()
    }, PUSH_DELAY_MS)
  }
}

// Splits a patch by entry count and UTF-8 JSON size.
function chunkSnapshot(
  snapshot: ProgressSnapshot,
  maxEntries: number,
  maxBytes: number,
) {
  // {"comics":{},"books":{}}
  const baseBytes = 24
  const chunks: ProgressSnapshot[] = []
  let chunk = emptyProgressSnapshot()
  let count = 0
  let bytes = baseBytes
  for (const collection of PROGRESS_COLLECTIONS) {
    for (const [id, entry] of Object.entries(snapshot[collection])) {
      // "id":{...},
      const entryBytes =
        utf8.encode(JSON.stringify(id)).length +
        utf8.encode(JSON.stringify(entry)).length +
        2
      if (count && (count === maxEntries || bytes + entryBytes > maxBytes)) {
        chunks.push(chunk)
        chunk = emptyProgressSnapshot()
        count = 0
        bytes = baseBytes
      }
      chunk[collection][id] = entry
      count += 1
      bytes += entryBytes
    }
  }
  if (count) chunks.push(chunk)
  return chunks
}

function markChunksDirty(chunks: ProgressSnapshot[]) {
  for (const chunk of chunks) {
    for (const collection of PROGRESS_COLLECTIONS) {
      for (const id of Object.keys(chunk[collection])) dirty[collection].add(id)
    }
  }
}

/**
 * Merges Worker positions: newer entries replace local ones, unless the item is
 * on screen elsewhere, where they wait in `remote`.
 */
function mergeRemote(snapshot: ProgressSnapshot) {
  const state = useProgressStore.getState()
  const applied: [ProgressCollection, string, BookProgress][] = []
  const offered: [ProgressCollection, string, BookProgress][] = []
  for (const collection of PROGRESS_COLLECTIONS) {
    for (const [id, entry] of Object.entries(snapshot[collection])) {
      const local = state[collection][id]
      if (local && local.lastRead >= entry.lastRead) continue
      const pending = state.remote[collection][id]
      if (pending && pending.lastRead >= entry.lastRead) continue
      if (
        local?.current !== entry.current &&
        viewing.has(progressKey(collection, id))
      ) {
        offered.push([collection, id, entry])
      } else {
        applied.push([collection, id, entry])
      }
    }
  }
  if (!applied.length && !offered.length) return

  useProgressStore.setState((draft) => {
    for (const [collection, id, entry] of applied) {
      draft[collection][id] = entry
      delete draft.remote[collection][id]
    }
    for (const [collection, id, entry] of offered) {
      draft.remote[collection][id] = entry
    }
  })
}

/**
 * Sends changed entries; failures are retried later. A closing page sends one
 * keepalive request; anything left over goes out on the next refresh.
 */
export async function pushProgress({
  keepalive = false,
}: { keepalive?: boolean } = {}) {
  if (pushTimer !== null) {
    clearTimeout(pushTimer)
    pushTimer = null
  }
  const state = useProgressStore.getState()
  const patch = emptyProgressSnapshot()
  for (const collection of PROGRESS_COLLECTIONS) {
    for (const id of dirty[collection]) {
      const entry = state[collection][id]
      if (entry) patch[collection][id] = entry
    }
    dirty[collection].clear()
  }

  let chunks = chunkSnapshot(
    patch,
    PUSH_CHUNK_ENTRIES,
    keepalive ? KEEPALIVE_CHUNK_BYTES : Infinity,
  )
  if (keepalive) chunks = chunks.slice(0, 1)
  for (const [index, chunk] of chunks.entries()) {
    try {
      mergeRemote(await pushRemoteProgress(chunk, { keepalive }))
    } catch (error) {
      console.error('Failed to sync progress:', error)
      markChunksDirty(chunks.slice(index))
      return
    }
  }
}

/**
 * Pulls remote positions now and whenever the page becomes visible, and flushes
 * pending ones when it hides. Not rate-limited: unchanged GETs are 304s.
 * Returns the cleanup.
 */
export function initializeProgressSync() {
  const refresh = () => {
    void useProgressStore.getState().refresh()
  }
  const pushNow = () => {
    void pushProgress({ keepalive: true })
  }
  const syncOnVisibility = () => {
    if (document.visibilityState === 'hidden') pushNow()
    else refresh()
  }

  refresh()
  document.addEventListener('visibilitychange', syncOnVisibility)
  window.addEventListener('focus', refresh)
  window.addEventListener('pageshow', refresh)
  window.addEventListener('pagehide', pushNow)
  return () => {
    document.removeEventListener('visibilitychange', syncOnVisibility)
    window.removeEventListener('focus', refresh)
    window.removeEventListener('pageshow', refresh)
    window.removeEventListener('pagehide', pushNow)
  }
}

export const useProgressStore = create<ProgressState>()(
  persist(
    immer((set, get) => ({
      comics: {},
      books: {},
      remote: emptyProgressSnapshot(),
      updateComicProgress: (comicId, progress) => {
        const previous = get().comics[comicId]
        if (samePosition(previous, progress)) return
        set((state) => {
          state.comics[comicId] = withNextLastRead(previous, progress)
        })
        markDirty('comics', comicId)
      },
      updateBookProgress: (bookId, progress) => {
        const previous = get().books[bookId]
        if (samePosition(previous, progress)) return
        set((state) => {
          state.books[bookId] = withNextLastRead(previous, progress)
        })
        markDirty('books', bookId)
      },

      refresh: async () => {
        if (!isProgressSyncEnabled()) return
        if (refreshLoad) return refreshLoad
        refreshLoad = (async () => {
          try {
            const snapshot = await fetchRemoteProgress()
            mergeRemote(snapshot)
            // Push local entries the Worker lacks or holds older.
            const state = get()
            for (const collection of PROGRESS_COLLECTIONS) {
              for (const [id, entry] of Object.entries(state[collection])) {
                const stored = snapshot[collection][id]
                if (!stored || stored.lastRead < entry.lastRead) {
                  markDirty(collection, id)
                }
              }
            }
          } catch (error) {
            console.error('Failed to fetch progress:', error)
          } finally {
            refreshLoad = null
          }
        })()
        return refreshLoad
      },

      acceptRemote: (collection, id) => {
        const accepted = get().remote[collection][id]
        if (!accepted) return
        // Its lastRead becomes the floor for following writes.
        set((state) => {
          delete state.remote[collection][id]
          state[collection][id] = accepted
        })
      },

      dismissRemote: (collection, id) => {
        const dismissed = get().remote[collection][id]
        if (!dismissed) return
        set((state) => {
          delete state.remote[collection][id]
          const local = state[collection][id]
          // Stay newer than the dismissed position despite clock skew.
          if (local) {
            local.lastRead = Math.max(Date.now(), dismissed.lastRead + 1)
          }
        })
        if (get()[collection][id]) markDirty(collection, id)
      },
    })),
    {
      name: 'megumi-progress',
      storage: createDeferredStorage<PersistedProgressState>(),
      partialize: (state): PersistedProgressState => ({
        comics: state.comics,
        books: state.books,
      }),
      merge: mergePersistedProgress,
    },
  ),
)
