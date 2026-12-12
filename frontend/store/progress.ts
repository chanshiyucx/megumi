import { create } from 'zustand'
import {
  persist,
  type PersistStorage,
  type StorageValue,
} from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import { isApiConfigured } from '@/lib/api'
import { getOwn, setOwn } from '@/lib/guards'
import {
  emptyProgressSnapshot,
  fetchRemoteProgress,
  normalizeProgressSnapshot,
  PROGRESS_COLLECTIONS,
  pushRemoteProgress,
  type ProgressCollection,
  type ProgressSnapshot,
} from '@/lib/remote-progress'
import type { BookProgress, ComicProgress } from '@/types/library'

interface ProgressState {
  comics: Record<string, ComicProgress>
  books: Record<string, BookProgress>
  remote: ProgressSnapshot
  updateComicProgress: (comicId: string, progress: ComicProgress) => void
  updateBookProgress: (bookId: string, progress: BookProgress) => void
  refresh: () => Promise<void>
  acceptRemote: (collection: ProgressCollection, id: string) => void
  dismissRemote: (collection: ProgressCollection, id: string) => void
}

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
// A first-open dismissal is local for this session and creates no progress entry.
const dismissedWithoutLocal = new Map<string, number>()
let pushTimer: ReturnType<typeof setTimeout> | null = null
let refreshLoad: Promise<void> | null = null

function progressKey(collection: ProgressCollection, id: string) {
  return `${collection}:${id}`
}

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

function settleOffered(collection: ProgressCollection, id: string) {
  const state = useProgressStore.getState()
  const offered = getOwn(state.remote[collection], id)
  if (!offered) return
  const local = getOwn(state[collection], id)
  const apply = !local || offered.lastRead > local.lastRead
  if (apply) dismissedWithoutLocal.delete(progressKey(collection, id))
  useProgressStore.setState((draft) => {
    delete draft.remote[collection][id]
    if (apply) draft[collection][id] = offered
  })
}

const NOOP_STORAGE: PersistStorage<ProgressSnapshot> = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
}

function createDeferredStorage(): PersistStorage<ProgressSnapshot> {
  if (typeof window === 'undefined') return NOOP_STORAGE

  const pending = new Map<string, StorageValue<ProgressSnapshot>>()
  const lastWritten = new Map<
    string,
    { comics: ProgressSnapshot['comics']; books: ProgressSnapshot['books'] }
  >()
  let timer: ReturnType<typeof setTimeout> | null = null
  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    for (const [name, value] of pending) {
      try {
        localStorage.setItem(name, JSON.stringify(value))
        lastWritten.set(name, {
          comics: value.state.comics,
          books: value.state.books,
        })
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
      try {
        const stored = localStorage.getItem(name)
        return stored
          ? (JSON.parse(stored) as StorageValue<ProgressSnapshot>)
          : null
      } catch (error) {
        console.error('Failed to read progress:', error)
        return null
      }
    },
    setItem: (name, value) => {
      // Skip scheduling full-history serialization when only non-persisted
      // fields (like `remote`) changed in the store.
      const latest = pending.get(name)?.state ?? lastWritten.get(name)
      if (
        latest &&
        latest.comics === value.state.comics &&
        latest.books === value.state.books
      ) {
        return
      }
      pending.set(name, value)
      timer ??= setTimeout(flush, PERSIST_DELAY_MS)
    },
    removeItem: (name) => {
      pending.delete(name)
      lastWritten.delete(name)
      try {
        localStorage.removeItem(name)
      } catch {
        // ignore restricted storage contexts
      }
    },
  }
}

export function mergePersistedProgress(
  persisted: unknown,
  current: ProgressState,
): ProgressState {
  if (!persisted || typeof persisted !== 'object') return current
  const snapshot = normalizeProgressSnapshot(persisted)
  return {
    ...current,
    comics: snapshot.comics,
    books: snapshot.books,
  }
}

export function samePosition(a: BookProgress | undefined, b: BookProgress) {
  return (
    a?.current === b.current &&
    a.total === b.total &&
    a.currentChapterTitle === b.currentChapterTitle
  )
}

export function withNextLastRead<T extends BookProgress>(
  previous: BookProgress | undefined,
  progress: T,
  floor = 0,
): T {
  const minLastRead = Math.max(previous?.lastRead ?? 0, floor)
  return progress.lastRead <= minLastRead
    ? { ...progress, lastRead: minLastRead + 1 }
    : progress
}

function schedulePush() {
  if (!isApiConfigured() || pushTimer !== null) return
  pushTimer = setTimeout(() => {
    void pushProgress()
  }, PUSH_DELAY_MS)
}

function markDirty(collection: ProgressCollection, id: string) {
  if (!isApiConfigured()) return
  dirty[collection].add(id)
  schedulePush()
}

export function chunkSnapshot(
  snapshot: ProgressSnapshot,
  maxEntries: number,
  maxBytes: number,
) {
  const baseBytes = 24
  const checkBytes = Number.isFinite(maxBytes)
  const chunks: ProgressSnapshot[] = []
  let chunk = emptyProgressSnapshot()
  let count = 0
  let bytes = baseBytes
  for (const collection of PROGRESS_COLLECTIONS) {
    for (const [id, entry] of Object.entries(snapshot[collection])) {
      const entryBytes = checkBytes
        ? utf8.encode(JSON.stringify(id)).length +
          utf8.encode(JSON.stringify(entry)).length +
          2
        : 0
      if (count && (count === maxEntries || bytes + entryBytes > maxBytes)) {
        chunks.push(chunk)
        chunk = emptyProgressSnapshot()
        count = 0
        bytes = baseBytes
      }
      setOwn(chunk[collection], id, entry)
      count += 1
      bytes += entryBytes
    }
  }
  if (count) chunks.push(chunk)
  return chunks
}

function markChunksDirty(chunks: ProgressSnapshot[], reschedule = false) {
  let added = false
  for (const chunk of chunks) {
    for (const collection of PROGRESS_COLLECTIONS) {
      for (const id of Object.keys(chunk[collection])) {
        dirty[collection].add(id)
        added = true
      }
    }
  }
  if (added && reschedule) schedulePush()
}

function mergeRemote(snapshot: ProgressSnapshot) {
  const state = useProgressStore.getState()
  const applied: [ProgressCollection, string, BookProgress][] = []
  const offered: [ProgressCollection, string, BookProgress][] = []
  for (const collection of PROGRESS_COLLECTIONS) {
    for (const [id, entry] of Object.entries(snapshot[collection])) {
      const local = getOwn(state[collection], id)
      if (local && local.lastRead >= entry.lastRead) continue
      const pending = getOwn(state.remote[collection], id)
      if (pending && pending.lastRead >= entry.lastRead) continue
      const key = progressKey(collection, id)
      const dismissed = dismissedWithoutLocal.get(key)
      if (dismissed !== undefined && dismissed >= entry.lastRead) continue
      if (local?.current !== entry.current && viewing.has(key)) {
        offered.push([collection, id, entry])
      } else {
        dismissedWithoutLocal.delete(key)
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

async function pushProgress({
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
      const entry = getOwn(state[collection], id)
      if (entry) setOwn(patch[collection], id, entry)
    }
    dirty[collection].clear()
  }

  const allChunks = chunkSnapshot(
    patch,
    PUSH_CHUNK_ENTRIES,
    keepalive ? KEEPALIVE_CHUNK_BYTES : Infinity,
  )
  // Keepalive sends at most one chunk; retain any remaining chunks as dirty
  // and reschedule a normal push in case the tab stays open. Failed requests
  // re-mark dirty without rescheduling so permanent errors never spin forever.
  const chunks = keepalive ? allChunks.slice(0, 1) : allChunks
  if (keepalive && allChunks.length > 1) {
    markChunksDirty(allChunks.slice(1), true)
  }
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
    immer((set, get) => {
      const updateProgress = (
        collection: ProgressCollection,
        id: string,
        progress: BookProgress,
      ) => {
        if (!id || id === '__proto__') return
        const state = get()
        const previous = getOwn(state[collection], id)
        if (samePosition(previous, progress)) return
        const key = progressKey(collection, id)
        const dismissed = dismissedWithoutLocal.get(key)
        // Mounting the reader can report page zero without any navigation.
        if (!previous && dismissed !== undefined && progress.current === 0)
          return
        const offered = getOwn(state.remote[collection], id)
        // Only override a pending remote offer when the user actively moves
        // from a saved position or from page zero after a first-open dismissal.
        const userNavigated = previous
          ? previous.current !== progress.current
          : dismissed !== undefined
        const next = withNextLastRead(
          previous,
          progress,
          userNavigated ? Math.max(dismissed ?? 0, offered?.lastRead ?? 0) : 0,
        )
        dismissedWithoutLocal.delete(key)
        set((draft) => {
          draft[collection][id] = next
          if (userNavigated && offered) delete draft.remote[collection][id]
        })
        markDirty(collection, id)
      }

      return {
        comics: {},
        books: {},
        remote: emptyProgressSnapshot(),
        updateComicProgress: (comicId, progress) =>
          updateProgress('comics', comicId, progress),
        updateBookProgress: (bookId, progress) =>
          updateProgress('books', bookId, progress),

        refresh: async () => {
          if (!isApiConfigured()) return
          if (refreshLoad) return refreshLoad
          refreshLoad = (async () => {
            try {
              const snapshot = await fetchRemoteProgress()
              mergeRemote(snapshot)
              // Push local entries the Worker lacks or holds older.
              const state = get()
              for (const collection of PROGRESS_COLLECTIONS) {
                for (const [id, entry] of Object.entries(state[collection])) {
                  const stored = getOwn(snapshot[collection], id)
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
          const accepted = getOwn(get().remote[collection], id)
          if (!accepted) return
          dismissedWithoutLocal.delete(progressKey(collection, id))
          // Its lastRead becomes the floor for following writes.
          set((draft) => {
            delete draft.remote[collection][id]
            draft[collection][id] = accepted
          })
        },

        dismissRemote: (collection, id) => {
          const state = get()
          const dismissed = getOwn(state.remote[collection], id)
          if (!dismissed) return
          const local = getOwn(state[collection], id)
          if (!local) {
            dismissedWithoutLocal.set(
              progressKey(collection, id),
              dismissed.lastRead,
            )
          }
          set((draft) => {
            delete draft.remote[collection][id]
            // Keep the existing local position newer despite clock skew.
            if (local) {
              draft[collection][id].lastRead = Math.max(
                Date.now(),
                dismissed.lastRead + 1,
              )
            }
          })
          if (local) markDirty(collection, id)
        },
      }
    }),
    {
      name: 'megumi-progress',
      storage: createDeferredStorage(),
      partialize: (state): ProgressSnapshot => ({
        comics: state.comics,
        books: state.books,
      }),
      merge: mergePersistedProgress,
    },
  ),
)
