import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { createWriteQueue } from '@/lib/api'
import {
  createBookProgress,
  createComicProgress,
  findChapterAt,
} from '@/lib/progress'
import { normalizeRemoteParagraphs } from '@/lib/remote-paragraphs'
import {
  normalizeProgressSnapshot,
  type ProgressSnapshot,
} from '@/lib/remote-progress'
import { normalizeRemoteTabs } from '@/lib/remote-tabs'
import { emptyTags, normalizeTags } from '@/lib/remote-tags'
import { commitTagUpdate, snapshotPatchedTags } from '@/lib/tag-actions'
import {
  chunkSnapshot,
  mergePersistedProgress,
  samePosition,
  withNextLastRead,
} from '@/store/progress'
import { mergePersistedUI, useUIStore } from '@/store/ui'
import type { Chapter } from '@/types/library'

const utf8 = new TextEncoder()

describe('progress & chapter binary search properties (regression ca2eb31)', () => {
  it('bounds percent in [0, 100] and never emits empty chapter title', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 500 }),
        fc.integer({ min: 0, max: 500 }),
        fc.array(
          fc.record({
            title: fc.constantFrom('', '第一章', '第二章'),
            lineIndex: fc.integer({ min: 0, max: 500 }),
            starred: fc.boolean(),
          }),
          { maxLength: 20 },
        ),
        (current, total, rawChapters) => {
          const chapters: Chapter[] = rawChapters.toSorted(
            (a, b) => a.lineIndex - b.lineIndex,
          )
          const comic = createComicProgress(current, total)
          expect(comic.percent).toBeGreaterThanOrEqual(0)
          expect(comic.percent).toBeLessThanOrEqual(100)

          const book = createBookProgress(current, total, chapters)
          expect(book.percent).toBeGreaterThanOrEqual(0)
          expect(book.percent).toBeLessThanOrEqual(100)
          expect(book.currentChapterTitle).not.toBe('')

          expect(findChapterAt(chapters, current)).toEqual(
            chapters.findLast((c) => c.lineIndex <= current),
          )
        },
      ),
    )
  })

  it('enforces strict lastRead monotonicity above previous and remote floor', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        (prevTs, nextTs, floorTs) => {
          const prev = { current: 1, total: 10, percent: 11, lastRead: prevTs }
          const next = { current: 2, total: 10, percent: 22, lastRead: nextTs }
          const result = withNextLastRead(prev, next, floorTs)
          expect(result.lastRead).toBeGreaterThan(Math.max(prevTs, floorTs))
          expect(samePosition(prev, prev)).toBe(true)
          expect(samePosition(prev, next)).toBe(false)
        },
      ),
    )
  })

  it('chunkSnapshot losslessly partitions ASCII, CJK & __proto__ keys within byte limits', () => {
    const keyArb = fc.oneof(
      fc.string({ minLength: 1, maxLength: 12 }),
      fc.constantFrom(
        '漫画/第一卷',
        '图书/作者/小说A',
        '书架/🚀测试',
        '__proto__',
      ),
    )
    const entryArb = fc.record({
      current: fc.integer({ min: 0, max: 1000 }),
      total: fc.integer({ min: 1, max: 1000 }),
      percent: fc.integer({ min: 0, max: 100 }),
      lastRead: fc.integer({ min: 1, max: 1_000_000 }),
    })

    const defineAll = (
      target: Record<string, unknown>,
      source: Record<string, unknown>,
    ) => {
      for (const [k, v] of Object.entries(source)) {
        Object.defineProperty(target, k, {
          value: v,
          enumerable: true,
          configurable: true,
          writable: true,
        })
      }
    }

    fc.assert(
      fc.property(
        fc.dictionary(keyArb, entryArb, { maxKeys: 20 }),
        fc.dictionary(keyArb, entryArb, { maxKeys: 20 }),
        fc.integer({ min: 1, max: 10 }),
        fc.oneof(fc.constant(Infinity), fc.integer({ min: 300, max: 2000 })),
        (comics, books, maxEntries, maxBytes) => {
          const snapshot: ProgressSnapshot = { comics, books }
          const chunks = chunkSnapshot(snapshot, maxEntries, maxBytes)

          const mergedComics: Record<string, unknown> = {}
          const mergedBooks: Record<string, unknown> = {}
          for (const chunk of chunks) {
            const count =
              Object.keys(chunk.comics).length + Object.keys(chunk.books).length
            expect(count).toBeGreaterThan(0)
            expect(count).toBeLessThanOrEqual(maxEntries)
            if (Number.isFinite(maxBytes) && count > 1) {
              expect(
                utf8.encode(JSON.stringify(chunk)).length,
              ).toBeLessThanOrEqual(maxBytes)
            }
            defineAll(mergedComics, chunk.comics)
            defineAll(mergedBooks, chunk.books)
          }

          expect(Object.entries(mergedComics)).toEqual(Object.entries(comics))
          expect(Object.entries(mergedBooks)).toEqual(Object.entries(books))
        },
      ),
      { numRuns: 300 },
    )
  })

  it('mergePersistedProgress enforces Worker schema without mutating input', () => {
    const persisted = {
      comics: {
        c1: {
          current: 1,
          total: 5,
          percent: 25,
          lastRead: 10,
          currentChapterTitle: 'should-strip-from-comics',
        },
        badFloat: { current: 1.5, total: 5, percent: 25, lastRead: 10 },
        badZeroTs: { current: 1, total: 5, percent: 25, lastRead: 0 },
      },
      books: {
        b1: {
          current: 0,
          total: 5,
          percent: 0,
          lastRead: 10,
          currentChapterTitle: '',
        },
      },
    }
    const base = {
      comics: {},
      books: {},
      remote: { comics: {}, books: {} },
      updateComicProgress: () => {},
      updateBookProgress: () => {},
      refresh: async () => {},
      acceptRemote: () => {},
      dismissRemote: () => {},
    }
    const merged = mergePersistedProgress(persisted, base)
    expect(merged.books.b1.currentChapterTitle).toBeUndefined()
    expect('currentChapterTitle' in merged.comics.c1).toBe(false)
    expect(merged.comics.badFloat).toBeUndefined()
    expect(merged.comics.badZeroTs).toBeUndefined()
    expect(persisted.books.b1.currentChapterTitle).toBe('')
  })
})

describe('normalizers, sanitizers & tag rollback safety', () => {
  it('never throw on fuzz/partial structured inputs and are idempotent', () => {
    const baseUI = useUIStore.getState()
    const structuredOrFuzz = fc.oneof(
      fc.anything(),
      fc.record({
        theme: fc.oneof(
          fc.constant('dark'),
          fc.constant('invalid'),
          fc.integer(),
        ),
        favoritesNav: fc.record({
          category: fc.oneof(fc.constant('chapter'), fc.constant('bad')),
          chapterKey: fc.oneof(fc.constant('b#1'), fc.integer()),
          imageKey: fc.oneof(fc.constant('a/b.jpg'), fc.constant(null)),
        }),
        navStatus: fc.record({
          Lib: fc.oneof(
            fc.record({ comicId: fc.oneof(fc.constant('c1'), fc.integer()) }),
            fc.constant('corrupt'),
          ),
        }),
      }),
    )

    fc.assert(
      fc.property(structuredOrFuzz, (value) => {
        const p1 = normalizeRemoteParagraphs(value)
        expect(normalizeRemoteParagraphs({ paragraphs: p1 })).toEqual(p1)

        const pr1 = normalizeProgressSnapshot(value)
        expect(normalizeProgressSnapshot(pr1)).toEqual(pr1)

        const t1 = normalizeRemoteTabs(value)
        expect(normalizeRemoteTabs(t1)).toEqual(t1)

        const g1 = normalizeTags(value)
        expect(normalizeTags(g1)).toEqual(g1)

        const ui1 = mergePersistedUI(value, baseUI)
        const ui2 = mergePersistedUI(ui1, baseUI)
        expect(ui2.theme).toBe(ui1.theme)
        expect(ui2.favoritesNav).toEqual(ui1.favoritesNav)
        expect(ui2.navStatus).toEqual(ui1.navStatus)
        if (ui1.favoritesNav.chapterKey !== undefined) {
          expect(typeof ui1.favoritesNav.chapterKey).toBe('string')
        }
      }),
    )
  })

  it('commitTagUpdate prevents rapid same-field toggle rollback corruption', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const serverTags = emptyTags()
    serverTags.comics.C1 = { starred: true }
    const item = { starred: true, deleted: false }
    const target = { targetType: 'comic' as const, targetId: 'C1' }

    // Two rapid toggles (true -> false -> true) that both fail: UI must stay true!
    const p1 = commitTagUpdate({
      target,
      tags: { starred: false },
      getLatestTags: () => serverTags,
      apply: (next) => Object.assign(item, next),
      rollback: (next) => Object.assign(item, next),
      rollbackSnapshot: snapshotPatchedTags(item, { starred: false }),
      errorMessage: 'err1',
      write: () => Promise.reject(new Error('offline')),
    })
    const p2 = commitTagUpdate({
      target,
      tags: { starred: true },
      getLatestTags: () => serverTags,
      apply: (next) => Object.assign(item, next),
      rollback: (next) => Object.assign(item, next),
      rollbackSnapshot: snapshotPatchedTags(item, { starred: true }),
      errorMessage: 'err2',
      write: () => Promise.reject(new Error('offline')),
    })
    await Promise.all([p1, p2])
    errorSpy.mockRestore()
    expect(item.starred).toBe(true)
  })

  it('commitTagUpdate re-syncs UI when a detail refresh overwrote optimistic state before PATCH resolved', async () => {
    const serverTags = emptyTags()
    serverTags.images['C/a.jpg'] = { starred: true }
    const item = { starred: true }
    const target = { targetType: 'image' as const, targetId: 'C/a.jpg' }
    const patchGate = Promise.withResolvers<void>()

    const pending = commitTagUpdate({
      target,
      tags: { starred: false },
      getLatestTags: () => serverTags,
      apply: (next) => Object.assign(item, next),
      rollback: (next) => Object.assign(item, next),
      rollbackSnapshot: snapshotPatchedTags(item, { starred: false }),
      errorMessage: 'err',
      write: () => patchGate.promise,
    })

    // Simulate a detail refresh resolving with stale tags before PATCH finishes.
    expect(item.starred).toBe(false)
    item.starred = true

    patchGate.resolve()
    await pending
    expect(item.starred).toBe(false)
    expect(serverTags.images['C/a.jpg']?.starred).toBe(false)
  })

  it('normalizeTags preserves a title named "__proto__" as an own key', () => {
    const raw: unknown = JSON.parse('{"comics":{"__proto__":{"starred":true}}}')
    const normalized = normalizeTags(raw)
    expect(Object.getPrototypeOf(normalized.comics)).toBe(Object.prototype)
    expect(Object.hasOwn(normalized.comics, '__proto__')).toBe(true)
    expect(normalized.comics['__proto__']).toEqual({ starred: true })
  })
})

describe('createWriteQueue properties', () => {
  it('runs FIFO without overlap, isolates errors, and idle() waits for mid-wait writes', async () => {
    const queue = createWriteQueue()
    const log: string[] = []
    let active = 0

    const gateA = Promise.withResolvers<void>()
    const p1 = queue.run(async () => {
      active += 1
      expect(active).toBe(1)
      log.push('start:a')
      await gateA.promise
      log.push('end:a')
      active -= 1
      return 'a'
    })

    // Start waiting for idle() while p1 is running, then enqueue p2 & p3 mid-wait
    const idlePromise = queue.idle()
    const p2 = queue.run(async () => {
      active += 1
      expect(active).toBe(1)
      log.push('fail:b')
      active -= 1
      throw new Error('b')
    })
    const p3 = queue.run(async () => {
      active += 1
      expect(active).toBe(1)
      log.push('run:c')
      active -= 1
      return 'c'
    })

    gateA.resolve()
    await expect(p1).resolves.toBe('a')
    await expect(p2).rejects.toThrow('b')
    await expect(p3).resolves.toBe('c')
    await idlePromise

    expect(log).toEqual(['start:a', 'end:a', 'fail:b', 'run:c'])
  })
})
