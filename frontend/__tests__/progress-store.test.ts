import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import type { ProgressSnapshot } from '@/lib/remote-progress'
import type { BookProgress } from '@/types/library'

const remote = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_MEGUMI_TAGS_API_URL = 'https://tags.test'
  return { snapshot: { comics: {}, books: {} } as ProgressSnapshot }
})

vi.mock('@/lib/remote-progress', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/remote-progress')>()),
  fetchRemoteProgress: () => Promise.resolve(remote.snapshot),
  pushRemoteProgress: () => Promise.resolve({ comics: {}, books: {} }),
}))

vi.useFakeTimers()

const { useProgressStore, watchProgress } = await import('@/store/progress')

const ids = ['a', 'b', 'c'] as const
const entryArb = fc.record({
  current: fc.integer({ min: 0, max: 5 }),
  total: fc.constant(10),
  percent: fc.constant(0),
  lastRead: fc.integer({ min: 1, max: 20 }),
})
const sideArb = fc.dictionary(fc.constantFrom(...ids), entryArb)

describe('progress sync: remote positions are applied, or offered while on screen', () => {
  it('never regresses local lastRead, offers only on-screen moves, and settles offers on leaving', async () => {
    await fc.assert(
      fc.asyncProperty(
        sideArb,
        sideArb,
        fc.subarray([...ids]),
        async (local, incoming, watched) => {
          useProgressStore.setState({
            comics: {},
            books: structuredClone(local),
            remote: { comics: {}, books: {} },
          })
          const unwatch = watched.map((id) => watchProgress('books', id))
          remote.snapshot = { comics: {}, books: incoming }
          await useProgressStore.getState().refresh()

          const state = useProgressStore.getState()
          for (const id of ids) {
            const before: BookProgress | undefined = local[id]
            const theirs: BookProgress | undefined = incoming[id]
            const after = state.books[id]
            const offer = state.remote.books[id]
            if (before)
              expect(after.lastRead).toBeGreaterThanOrEqual(before.lastRead)

            const newer =
              theirs && (!before || theirs.lastRead > before.lastRead)
            const onScreenMove =
              newer &&
              watched.includes(id) &&
              before?.current !== theirs.current
            if (!newer) {
              expect(after).toEqual(before)
              expect(offer).toBeUndefined()
            } else if (onScreenMove) {
              // Not yanked away from the page being read: offered instead.
              expect(after).toEqual(before)
              expect(offer).toEqual(theirs)
            } else {
              expect(after).toEqual(theirs)
              expect(offer).toBeUndefined()
            }
          }

          // Leaving the reader takes whichever position is newer.
          for (const stop of unwatch) stop()
          const settled = useProgressStore.getState()
          expect(settled.remote.books).toEqual({})
          for (const id of ids) {
            const candidates = [local[id], incoming[id]].filter(Boolean)
            const newest = Math.max(
              0,
              ...candidates.map((entry) => entry!.lastRead),
            )
            if (candidates.length)
              expect(settled.books[id].lastRead).toBe(newest)
          }
        },
      ),
    )
  })

  it('dismissing an offer keeps the local position and moves it past the offer', async () => {
    await fc.assert(
      fc.asyncProperty(entryArb, entryArb, async (mine, theirs) => {
        fc.pre(
          theirs.lastRead > mine.lastRead && theirs.current !== mine.current,
        )
        useProgressStore.setState({
          comics: {},
          books: { a: { ...mine } },
          remote: { comics: {}, books: {} },
        })
        const stop = watchProgress('books', 'a')
        remote.snapshot = { comics: {}, books: { a: theirs } }
        await useProgressStore.getState().refresh()
        expect(useProgressStore.getState().remote.books.a).toEqual(theirs)

        useProgressStore.getState().dismissRemote('books', 'a')
        const kept = useProgressStore.getState().books.a
        expect(kept.current).toBe(mine.current)
        expect(kept.lastRead).toBeGreaterThan(theirs.lastRead)
        stop()
        // The dismissed offer never comes back on leaving.
        expect(useProgressStore.getState().books.a.current).toBe(mine.current)
      }),
    )
  })
})
