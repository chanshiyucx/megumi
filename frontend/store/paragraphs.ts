import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { getOwn } from '@/lib/guards'
import {
  fetchRemoteParagraphs,
  queueRemoteParagraphMutations,
  type ParagraphFavorite,
  type RemoteParagraphMutation,
} from '@/lib/remote-paragraphs'
import type { LoadStatus } from '@/types/library'

interface ParagraphsState {
  paragraphs: Record<string, ParagraphFavorite>
  status: LoadStatus
  refreshFailed: boolean
  missing: Record<string, true>
  ensureLoaded: () => Promise<void>
  refresh: () => Promise<void>
  addParagraphs: (entries: ParagraphFavorite[]) => Promise<void>
  removeParagraphs: (ids: string[]) => Promise<void>
  updateParagraphs: (entries: ParagraphFavorite[]) => Promise<void>
  setMissing: (changes: Record<string, boolean>) => void
}

const MAX_REFRESH_RETRIES = 3
let refreshLoad: Promise<void> | null = null
let localWriteSeq = 0

export const useParagraphsStore = create<ParagraphsState>()(
  immer((set, get) => {
    const commit = async (
      mutations: RemoteParagraphMutation[],
      apply: (state: ParagraphsState) => void,
      rollback: (state: ParagraphsState) => void,
      errorMessage: string,
    ) => {
      if (!mutations.length) return
      localWriteSeq += 1
      set(apply)
      try {
        await queueRemoteParagraphMutations(mutations)
      } catch (error) {
        console.error(errorMessage, error)
        set(rollback)
      }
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
              set((state) => {
                state.paragraphs = paragraphs
                state.status = 'ready'
                for (const id of Object.keys(state.missing)) {
                  if (!Object.hasOwn(paragraphs, id)) delete state.missing[id]
                }
              })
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
        // Like the Worker, adding an id that exists keeps the existing entry,
        // so a failed write only rolls back what it actually added.
        const current = get().paragraphs
        const added = entries.filter((entry) => !getOwn(current, entry.id))
        return commit(
          added.map((paragraph) => ({ operation: 'add', paragraph })),
          (state) => {
            for (const entry of added) state.paragraphs[entry.id] = entry
          },
          (state) => {
            for (const entry of added) delete state.paragraphs[entry.id]
          },
          'Failed to add paragraphs:',
        )
      },

      removeParagraphs: (ids) => {
        const current = get().paragraphs
        const currentMissing = get().missing
        const removed: { entry: ParagraphFavorite; wasMissing: boolean }[] = []
        for (const id of ids) {
          const entry = getOwn(current, id)
          if (entry) {
            removed.push({ entry, wasMissing: Boolean(currentMissing[id]) })
          }
        }
        return commit(
          removed.map(({ entry }) => ({ operation: 'remove', id: entry.id })),
          (state) => {
            for (const { entry } of removed) {
              delete state.paragraphs[entry.id]
              delete state.missing[entry.id]
            }
          },
          (state) => {
            for (const { entry, wasMissing } of removed) {
              state.paragraphs[entry.id] = entry
              if (wasMissing) state.missing[entry.id] = true
            }
          },
          'Failed to remove paragraphs:',
        )
      },

      updateParagraphs: (entries) => {
        const current = get().paragraphs
        const pairs: { prev: ParagraphFavorite; next: ParagraphFavorite }[] = []
        for (const next of entries) {
          const prev = getOwn(current, next.id)
          if (prev) pairs.push({ prev, next })
        }
        return commit(
          pairs.map(({ next }) => ({ operation: 'update', paragraph: next })),
          (state) => {
            for (const { next } of pairs) state.paragraphs[next.id] = next
          },
          (state) => {
            for (const { prev } of pairs) state.paragraphs[prev.id] = prev
          },
          'Failed to update paragraphs:',
        )
      },

      setMissing: (changes) => {
        const missing = get().missing
        const entries = Object.entries(changes)
        const differs = entries.some(
          ([id, isMissing]) => Boolean(missing[id]) !== isMissing,
        )
        if (!differs) return
        set((state) => {
          for (const [id, isMissing] of entries) {
            if (isMissing) state.missing[id] = true
            else delete state.missing[id]
          }
        })
      },
    }
  }),
)
