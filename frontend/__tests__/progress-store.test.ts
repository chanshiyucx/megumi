import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { getOwn } from '@/lib/guards'
import type { ProgressSnapshot } from '@/lib/remote-progress'
import type { BookProgress } from '@/types/library'

const remote = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_MEGUMI_TAGS_API_URL = 'https://tags.test'
  return {
    snapshot: { comics: {}, books: {} } as ProgressSnapshot,
    push: vi.fn(() => Promise.resolve({ comics: {}, books: {} })),
  }
})

vi.mock('@/lib/remote-progress', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/remote-progress')>()),
  fetchRemoteProgress: () => Promise.resolve(remote.snapshot),
  pushRemoteProgress: remote.push,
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

  it('dismissing an offer on first open only syncs after the reader moves', async () => {
    await vi.runOnlyPendingTimersAsync()
    remote.push.mockClear()
    useProgressStore.setState({
      comics: {},
      books: {},
      remote: { comics: {}, books: {} },
    })
    const theirs = {
      current: 4,
      total: 10,
      percent: 44,
      lastRead: Date.now() + 60_000,
    }
    const stop = watchProgress('comics', 'c1')
    const store = useProgressStore.getState()
    try {
      remote.snapshot = { comics: { c1: theirs }, books: {} }
      await store.refresh()
      expect(useProgressStore.getState().remote.comics.c1).toEqual(theirs)

      store.dismissRemote('comics', 'c1')
      store.updateComicProgress('c1', {
        current: 0,
        total: 10,
        percent: 0,
        lastRead: Date.now(),
      })
      await store.refresh()
      await vi.runOnlyPendingTimersAsync()
      expect(useProgressStore.getState().remote.comics.c1).toBeUndefined()
      expect(useProgressStore.getState().comics.c1).toBeUndefined()
      expect(remote.push).not.toHaveBeenCalled()

      const newer = { ...theirs, current: 5, lastRead: theirs.lastRead + 1 }
      remote.snapshot = { comics: { c1: newer }, books: {} }
      await store.refresh()
      expect(useProgressStore.getState().remote.comics.c1).toEqual(newer)

      store.updateComicProgress('c1', {
        current: 1,
        total: 10,
        percent: 11,
        lastRead: Date.now(),
      })
      await vi.runOnlyPendingTimersAsync()
      expect(useProgressStore.getState().remote.comics.c1).toBeUndefined()
      expect(remote.push).toHaveBeenCalledExactlyOnceWith(
        {
          comics: {
            c1: {
              current: 1,
              total: 10,
              percent: 11,
              lastRead: newer.lastRead + 1,
            },
          },
          books: {},
        },
        { keepalive: false },
      )
    } finally {
      stop()
    }
  })

  it('treats prototype keys (toString, constructor, __proto__) safely without leaking Object.prototype', async () => {
    useProgressStore.setState({
      comics: {},
      books: {},
      remote: { comics: {}, books: {} },
    })
    const stop = watchProgress('books', 'toString')
    remote.snapshot = {
      comics: {},
      books: {
        toString: { current: 3, total: 10, percent: 33, lastRead: 100 },
      },
    }
    await useProgressStore.getState().refresh()
    expect(useProgressStore.getState().remote.books.toString).toEqual({
      current: 3,
      total: 10,
      percent: 33,
      lastRead: 100,
    })
    useProgressStore.getState().acceptRemote('books', 'toString')
    expect(getOwn(useProgressStore.getState().books, 'toString')?.current).toBe(
      3,
    )
    // '__proto__' is rejected by updateBookProgress just like normalizeProgressSnapshot.
    useProgressStore.getState().updateBookProgress('__proto__', {
      current: 1,
      total: 5,
      percent: 25,
      lastRead: 10,
    })
    expect(Object.hasOwn(useProgressStore.getState().books, '__proto__')).toBe(
      false,
    )
    stop()
  })
})
