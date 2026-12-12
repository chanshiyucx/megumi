import { create } from 'zustand'
import { getOwn, setOwn } from '@/lib/guards'
import {
  fetchRemoteParagraphs,
  queueRemoteParagraphMutations,
  type ParagraphFavorite,
  type RemoteParagraphMutation,
} from '@/lib/remote-paragraphs'
import type { LoadStatus } from '@/types/library'

interface ParagraphSnapshot {
  paragraphs: Record<string, ParagraphFavorite>
  missing: Record<string, true>
}

interface ParagraphsState extends ParagraphSnapshot {
  status: LoadStatus
  refreshFailed: boolean
  ensureLoaded: () => Promise<void>
  refresh: () => Promise<void>
  addParagraphs: (entries: ParagraphFavorite[]) => Promise<void>
  removeParagraphs: (ids: string[]) => Promise<void>
  updateParagraphs: (entries: ParagraphFavorite[]) => Promise<void>
  setMissing: (changes: Record<string, boolean>) => void
}

interface PendingBatch {
  mutations: RemoteParagraphMutation[]
  missingChanges: Map<string, { isMissing: boolean; hasParagraph: boolean }>
}

const MAX_REFRESH_RETRIES = 3

function copySnapshot({ paragraphs, missing }: ParagraphSnapshot) {
  return { paragraphs: { ...paragraphs }, missing: { ...missing } }
}

/** Keep adds idempotent and preserve creation time on updates. */
function applyMutation(
  paragraphs: Record<string, ParagraphFavorite>,
  missing: Record<string, true>,
  mutation: RemoteParagraphMutation,
) {
  if (mutation.operation === 'remove') {
    delete paragraphs[mutation.id]
    delete missing[mutation.id]
    return
  }
  const existing = getOwn(paragraphs, mutation.paragraph.id)
  if (mutation.operation === 'add') {
    if (!existing) setOwn(paragraphs, mutation.paragraph.id, mutation.paragraph)
    return
  }
  if (existing) {
    setOwn(paragraphs, existing.id, {
      ...mutation.paragraph,
      createdAt: existing.createdAt,
    })
  }
}

function applyBatch(
  { paragraphs, missing }: ParagraphSnapshot,
  batch: PendingBatch,
  applyMutations = true,
) {
  if (applyMutations) {
    for (const mutation of batch.mutations) {
      applyMutation(paragraphs, missing, mutation)
    }
  }
  for (const [id, { isMissing, hasParagraph }] of batch.missingChanges) {
    if (Object.hasOwn(paragraphs, id) !== hasParagraph) continue
    if (isMissing) setOwn(missing, id, true)
    else delete missing[id]
  }
}

export const useParagraphsStore = create<ParagraphsState>()((set, get) => {
  let refreshLoad: Promise<void> | null = null
  let localWriteSeq = 0
  // Replay pending writes over the confirmed state after each response.
  let confirmed: ParagraphSnapshot | null = null
  let pending: PendingBatch[] = []

  /** Publishes the confirmed state with every pending write replayed on top. */
  const publish = (baseline: ParagraphSnapshot, status = get().status) => {
    confirmed = pending.length ? baseline : null
    const snapshot = confirmed ? copySnapshot(confirmed) : baseline
    for (const batch of pending) applyBatch(snapshot, batch)
    set({ ...snapshot, status })
  }

  const settleBatch = (batch: PendingBatch, accepted: boolean) => {
    pending = pending.filter((item) => item !== batch)
    if (!confirmed) return
    applyBatch(confirmed, batch, accepted)
    publish(confirmed)
  }

  const commit = async (
    mutations: RemoteParagraphMutation[],
    errorMessage: string,
  ) => {
    if (!mutations.length) return
    localWriteSeq += 1
    confirmed ??= copySnapshot(get())
    const batch: PendingBatch = {
      mutations,
      missingChanges: new Map(),
    }
    pending.push(batch)
    // Reserve the FIFO position before publishing to synchronous subscribers.
    const write = queueRemoteParagraphMutations(mutations)
    set((state) => {
      const snapshot = copySnapshot(state)
      applyBatch(snapshot, batch)
      return snapshot
    })

    try {
      await write
    } catch (error) {
      console.error(errorMessage, error)
      settleBatch(batch, false)
      return
    }
    settleBatch(batch, true)
  }

  return {
    paragraphs: {},
    status: 'idle',
    refreshFailed: false,
    missing: {},

    ensureLoaded: async () => {
      if (get().status === 'idle' || get().status === 'failed') {
        await get().refresh()
      }
    },

    refresh: async () => {
      if (refreshLoad) return refreshLoad

      refreshLoad = (async () => {
        set({
          status: get().status === 'ready' ? 'ready' : 'loading',
          refreshFailed: false,
        })
        try {
          // Loop inside the single deduplicated promise if a local write
          // landed mid-fetch, so concurrent callers never resolve early.
          for (let attempt = 0; attempt < MAX_REFRESH_RETRIES; attempt += 1) {
            const seq = localWriteSeq
            const paragraphs = await fetchRemoteParagraphs()
            if (seq !== localWriteSeq) continue
            // Writes still in flight are replayed over the fetched state.
            const missing: Record<string, true> = {}
            for (const id of Object.keys((confirmed ?? get()).missing)) {
              if (Object.hasOwn(paragraphs, id)) setOwn(missing, id, true)
            }
            publish({ paragraphs, missing }, 'ready')
            return
          }
          if (get().status === 'loading') set({ status: 'idle' })
        } catch (error) {
          console.error('Failed to fetch paragraphs:', error)
          set({
            status: get().status === 'ready' ? 'ready' : 'failed',
            refreshFailed: true,
          })
        } finally {
          refreshLoad = null
        }
      })()

      return refreshLoad
    },

    addParagraphs: (entries) => {
      // Like the Worker, adding an id that exists keeps the first entry.
      const current = get().paragraphs
      const seen = new Set<string>()
      const mutations: RemoteParagraphMutation[] = []
      for (const entry of entries) {
        if (getOwn(current, entry.id) || seen.has(entry.id)) continue
        seen.add(entry.id)
        mutations.push({ operation: 'add', paragraph: entry })
      }
      return commit(mutations, 'Failed to add paragraphs:')
    },

    removeParagraphs: (ids) => {
      const current = get().paragraphs
      const seen = new Set<string>()
      const mutations: RemoteParagraphMutation[] = []
      for (const id of ids) {
        if (!getOwn(current, id) || seen.has(id)) continue
        seen.add(id)
        mutations.push({ operation: 'remove', id })
      }
      return commit(mutations, 'Failed to remove paragraphs:')
    },

    updateParagraphs: (entries) => {
      const current = get().paragraphs
      const byId = new Map<string, ParagraphFavorite>()
      for (const entry of entries) {
        if (getOwn(current, entry.id)) byId.set(entry.id, entry)
      }
      const mutations: RemoteParagraphMutation[] = [...byId.values()].map(
        (paragraph) => ({ operation: 'update', paragraph }),
      )
      return commit(mutations, 'Failed to update paragraphs:')
    },

    setMissing: (changes) => {
      const entries = Object.entries(changes)
      const current = get()
      // Reapply matches after the writes they observed. An earlier remove
      // must not erase a result computed for a later optimistic restore.
      const batch = pending.at(-1)
      if (batch) {
        for (const [id, isMissing] of entries) {
          batch.missingChanges.set(id, {
            isMissing,
            hasParagraph: Object.hasOwn(current.paragraphs, id),
          })
        }
      }
      const differs = entries.some(
        ([id, isMissing]) => Boolean(getOwn(current.missing, id)) !== isMissing,
      )
      if (!differs) return
      set((state) => {
        const nextMissing = { ...state.missing }
        for (const [id, isMissing] of entries) {
          if (isMissing) setOwn(nextMissing, id, true)
          else delete nextMissing[id]
        }
        return { missing: nextMissing }
      })
    },
  }
})
