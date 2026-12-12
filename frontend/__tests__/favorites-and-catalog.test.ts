import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  clampIndex,
  resolveTagTargetImage,
} from '@/components/comic/hooks/use-comic-reading-session'
import { createDetailQueue } from '@/components/favorites/lib/detail-queue'
import {
  selectFavoriteChapterGroups,
  selectFavoriteImageGroups,
  selectFavoriteItems,
  selectFavoriteParagraphGroups,
  toBlocks,
} from '@/components/favorites/lib/select-favorites'
import {
  KEPT_BACKGROUND_TABS,
  updateRecentTabs,
} from '@/components/tabs/tab-area'
import { formatClock } from '@/components/video/lib/format-clock'
import {
  bookIdForChapterKey,
  chapterFavoriteKey,
  collectFavoriteChapterBookIds,
  comicIdForImageKey,
} from '@/lib/favorites'
import {
  selectOrderedByTag,
  selectOrderedComicsForLibrary,
} from '@/lib/library-queries'
import {
  assetUrl,
  bookDetailKeyFor,
  detailKeyFor,
  stripExtension,
  versionedAssetUrl,
} from '@/lib/manifest'
import type { ParagraphFavorite } from '@/lib/remote-paragraphs'
import { emptyTags } from '@/lib/remote-tags'
import {
  indexItems,
  normalizeLibraryOrder,
  resolveTabForCatalog,
} from '@/store/library'
import type { Tab } from '@/store/tabs'
import {
  LibraryType,
  type Book,
  type Comic,
  type ComicLibrarySortMode,
  type Image,
  type Library,
} from '@/types/library'

const ID_POOL = fc.constantFrom(
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
  'valueOf',
  'toString',
  'constructor',
)

describe('manifest key & URL parity with Rust backend (regression d98713d)', () => {
  it('matches backend detail manifest keys while preserving legacy resource IDs', () => {
    expect(detailKeyFor('Comics/Comic.v1')).toBe(
      'manifests/Comics/Comic.v1.json',
    )
    expect(bookDetailKeyFor('Books/Author/Book.v1.txt')).toBe(
      'manifests/Books/Author/Book.v1.json',
    )
    expect(bookDetailKeyFor('Books/Author/Book..txt')).toBe(
      'manifests/Books/Author/Book.json',
    )
    expect(bookDetailKeyFor('Books/Author/.hidden')).toBe(
      'manifests/Books/Author/.hidden.json',
    )
    // Legacy persisted book/video IDs keep trailing dots before the extension.
    expect(stripExtension('Books/Author/Book..txt')).toBe('Books/Author/Book.')
    expect(stripExtension('Videos/Clip...mp4')).toBe('Videos/Clip..')
  })

  it('encodes special chars (#, ?, %, spaces) and Unicode safely in assetUrl', () => {
    const segmentArb = fc.oneof(
      fc
        .string({ minLength: 1, maxLength: 12 })
        .filter((s) => !s.includes('/') && s !== '.' && s !== '..'),
      fc.constantFrom('第#1卷?测试%20', '日本語 漫画', '🚀_cover.webp'),
    )
    fc.assert(
      fc.property(
        fc.array(segmentArb, { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 1, max: 999999 }),
        (segments, version) => {
          const key = segments.join('/')
          const url = assetUrl('https://cdn.example.com/manifest.json', key)
          const decoded = url.pathname
            .replace(/^\//, '')
            .split('/')
            .map(decodeURIComponent)
          expect(decoded).toEqual(segments)

          const versioned = new URL(
            versionedAssetUrl(
              'https://cdn.example.com/manifest.json',
              key,
              version,
            ),
          )
          expect(versioned.searchParams.get('v')).toBe(String(version))
        },
      ),
    )
  })
})

describe('favorites keys & selectors properties', () => {
  it('roundtrips chapterFavoriteKey and handles missing # safely', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 20 }),
        fc.integer({ min: 0, max: 10000 }),
        (bookId, lineIndex) => {
          const key = chapterFavoriteKey(bookId, lineIndex)
          expect(bookIdForChapterKey(key)).toBe(bookId)
        },
      ),
    )
    expect(bookIdForChapterKey('no-hash-at-all')).toBe('')
  })

  it('collectFavoriteChapterBookIds handles colon-prefix collisions, duplicates, & prototype keys', () => {
    const makeBook = (id: string, title: string): Book => ({
      id,
      title,
      path: id,
      authorId: 'a1',
      libraryId: 'l1',
      starred: false,
      deleted: false,
      chapters: [],
    })
    const books: Record<string, Book> = {
      b1: makeBook('b1', 'Vol'),
      b2: makeBook('b2', 'Vol:1'),
      b3: makeBook('b3', 'Vol:1'),
    }
    const tags = emptyTags()
    // Could be Book "Vol" chapter "1: Intro" OR Book "Vol:1" chapter " Intro"
    tags.chapters['Vol:1: Intro'] = { starred: true }
    expect(collectFavoriteChapterBookIds(tags, books).toSorted()).toEqual([
      'b1',
      'b2',
      'b3',
    ])

    const comics: Record<string, Comic> = {
      'Lib/Comic': {
        id: 'Lib/Comic',
        title: 'Comic',
        path: 'Lib/Comic',
        cover: '',
        libraryId: 'Lib',
        createdAtMs: 0,
        starred: false,
        deleted: false,
      },
    }
    expect(comicIdForImageKey('Lib/Comic/001.jpg', comics)).toBe('Lib/Comic')
    expect(comicIdForImageKey('constructor/001.jpg', comics)).toBeUndefined()
  })

  it('selectFavoriteItems counts only starred items and preserves exact membership', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ id: ID_POOL, starred: fc.boolean() }), {
          maxLength: 15,
        }),
        fc.array(ID_POOL, { maxLength: 8 }),
        (rawItems, retainedList) => {
          const seen = new Set<string>()
          const items = rawItems.filter((it) =>
            seen.has(it.id) ? false : (seen.add(it.id), true),
          )
          const retained = new Set(retainedList)
          const res = selectFavoriteItems(items, retained)
          const expectedStarred = items.filter((it) => it.starred)
          const expectedShown = items.filter(
            (it) => it.starred || retained.has(it.id),
          )
          expect(res.count).toBe(expectedStarred.length)
          expect(res.shownKeys).toEqual(expectedStarred.map((it) => it.id))
          expect(res.items).toEqual(expectedShown)
        },
      ),
    )
  })

  it('selectFavoriteImageGroups, ChapterGroups & ParagraphGroups conserve counts', () => {
    const comic: Comic = {
      id: 'L/C1',
      title: 'C1',
      path: 'L/C1',
      cover: '',
      libraryId: 'L',
      createdAtMs: 1,
      starred: false,
      deleted: false,
    }
    const img1: Image = {
      path: 'L/C1/1.jpg',
      url: 'u1',
      thumbnail: 't1',
      filename: '1.jpg',
      starred: true,
      width: 100,
      height: 100,
      index: 0,
    }
    const img2: Image = {
      ...img1,
      path: 'L/C1/2.jpg',
      starred: false,
      index: 1,
    }
    const imgRes = selectFavoriteImageGroups(
      [comic],
      { 'L/C1': comic },
      { 'L/C1': { status: 'ready', images: [img1, img2] } },
      ['L/C1'],
      new Set(['L/C1/2.jpg']),
    )
    expect(imgRes.count).toBe(1)
    expect(imgRes.groups[0].images).toHaveLength(2)

    const book: Book = {
      id: 'L/A/B1',
      title: 'B1',
      path: 'p',
      authorId: 'L/A',
      libraryId: 'L',
      starred: false,
      deleted: false,
      chapters: [
        { title: 'Ch1', lineIndex: 0, starred: true },
        { title: 'Ch2', lineIndex: 10, starred: false },
      ],
    }
    const chRes = selectFavoriteChapterGroups(
      [book],
      ['L/A/B1'],
      new Set([chapterFavoriteKey('L/A/B1', 10)]),
    )
    expect(chRes.count).toBe(1)
    expect(chRes.groups[0].chapters).toHaveLength(2)

    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.uuid(),
            bookTitle: fc.constant('B1'),
            text: fc.constant('hello'),
            lineIndex: fc.integer({ min: 0, max: 30 }),
            lineCount: fc.constant(50),
            createdAt: fc.constantFrom(
              '2026-01-01T00:00:00Z',
              '2026-01-02T00:00:00Z',
            ),
          }),
          { maxLength: 20 },
        ),
        (paragraphs) => {
          const blocks = toBlocks(paragraphs, true)
          const total = blocks.reduce((acc, b) => acc + b.paragraphs.length, 0)
          expect(total).toBe(paragraphs.length)

          const map: Record<string, ParagraphFavorite> = {}
          for (const p of paragraphs) map[p.id] = p
          const res = selectFavoriteParagraphGroups([book], map, {})
          expect(res.count).toBe(blocks.length)
        },
      ),
    )
  })
})

describe('library-queries, library-order & detail-queue properties', () => {
  it('enforces tag-tier & sortMode ordering without mutating input arrays', () => {
    const comicArb = fc.record<Comic>({
      id: fc.string({ minLength: 1, maxLength: 8 }),
      title: fc.string({ minLength: 1, maxLength: 12 }),
      path: fc.constant('p'),
      cover: fc.constant('c'),
      libraryId: fc.constant('l'),
      createdAtMs: fc.integer({ min: 0, max: 10_000 }),
      starred: fc.boolean(),
      deleted: fc.boolean(),
    })

    const tier = (c: { starred: boolean; deleted: boolean }) =>
      (c.deleted ? 2 : 0) + (c.starred ? 0 : 1)

    fc.assert(
      fc.property(
        fc.array(comicArb, { maxLength: 25 }),
        fc.constantFrom<ComicLibrarySortMode>(
          'created-asc',
          'created-desc',
          'title',
        ),
        (comics, sortMode) => {
          const byId: Record<string, Comic> = {}
          const ids: string[] = []
          for (const c of comics) {
            if (!Object.hasOwn(byId, c.id)) {
              byId[c.id] = c
              ids.push(c.id)
            }
          }
          const inputIds = [...ids, 'missing-id']
          const snapshot = [...inputIds]
          const ordered = selectOrderedComicsForLibrary(
            inputIds,
            byId,
            sortMode,
          )
          expect(inputIds).toEqual(snapshot)
          expect(ordered).toHaveLength(ids.length)
          for (let i = 1; i < ordered.length; i += 1) {
            const prev = ordered[i - 1]
            const curr = ordered[i]
            expect(tier(prev)).toBeLessThanOrEqual(tier(curr))
            if (tier(prev) === tier(curr)) {
              if (sortMode === 'created-asc') {
                expect(prev.createdAtMs).toBeLessThanOrEqual(curr.createdAtMs)
              } else if (sortMode === 'created-desc') {
                expect(prev.createdAtMs).toBeGreaterThanOrEqual(
                  curr.createdAtMs,
                )
              }
            }
          }

          const byTag = selectOrderedByTag(inputIds, byId)
          expect(byTag).toHaveLength(ids.length)
          for (let i = 1; i < byTag.length; i += 1) {
            expect(tier(byTag[i - 1])).toBeLessThanOrEqual(tier(byTag[i]))
          }
        },
      ),
    )
  })

  it('normalizeLibraryOrder, indexItems & resolveTabForCatalog are prototype-key safe', () => {
    const libraryId = fc.oneof(ID_POOL, fc.constant('__proto__'))
    fc.assert(
      fc.property(
        fc.uniqueArray(libraryId, { maxLength: 10 }),
        fc.array(libraryId, { maxLength: 15 }),
        (libIds, preferred) => {
          const libraries = Object.fromEntries(
            libIds.map((id, sortOrder) => [
              id,
              { id, name: id, type: 'comic', sortOrder } satisfies Library,
            ]),
          )
          const order = normalizeLibraryOrder(libraries, preferred)
          expect(order.toSorted()).toEqual(libIds.toSorted())
          expect(normalizeLibraryOrder(libraries, order)).toEqual(order)

          // Valid unique preferred IDs appear in exact preferred order at front.
          const validPreferred: string[] = []
          for (const id of preferred) {
            if (Object.hasOwn(libraries, id) && !validPreferred.includes(id)) {
              validPreferred.push(id)
            }
          }
          expect(order.slice(0, validPreferred.length)).toEqual(validPreferred)

          // indexItems handles prototype group names like "toString" / "valueOf".
          const indexed = indexItems(
            Object.values(libraries),
            (l) => l.name,
            (l) => l.name,
          )
          expect(Object.keys(indexed.byId).toSorted()).toEqual(
            libIds.toSorted(),
          )
          expect(Object.keys(indexed.groups).toSorted()).toEqual(
            libIds.toSorted(),
          )
        },
      ),
    )

    expect(resolveTabForCatalog('toString', {}, {}, {})).toBeUndefined()
  })

  it('detail-queue enforces concurrency, priority promotion, dedup & manual protection', async () => {
    const queue = createDetailQueue(2)
    const manualWork: boolean[] = []
    const unsubscribe = queue.subscribe(() => {
      manualWork.push(queue.hasManualWork('manual1'))
    })
    let running = 0
    let maxRunning = 0
    const started: string[] = []
    const resolvers = new Map<string, () => void>()
    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve()
    }

    const makeTask = (
      key: string,
      priority: 0 | 1,
      manual = false,
      fail = false,
    ) => ({
      key,
      priority,
      manual,
      run: () =>
        new Promise<void>((resolve, reject) => {
          started.push(key)
          running += 1
          maxRunning = Math.max(maxRunning, running)
          resolvers.set(key, () => {
            running -= 1
            if (fail) reject(new Error(key))
            else resolve()
          })
        }),
    })

    queue.enqueue([makeTask('r1', 1, false, true), makeTask('r2', 1)])
    // Re-enqueueing an already-running key is ignored (in-flight dedup)
    queue.enqueue([makeTask('r1', 0)])
    queue.enqueue([
      makeTask('low1', 1),
      makeTask('promo', 1),
      makeTask('manual1', 1, true),
    ])
    // Promote 'promo' from tier 1 -> tier 0
    queue.enqueue([makeTask('promo', 0)])
    // Auto re-enqueue on a manual key preserves manual flag
    queue.enqueue([makeTask('manual1', 1, false)])
    await flushMicrotasks()

    expect(maxRunning).toBe(2)
    expect(started).toEqual(['r1', 'r2'])
    expect(queue.hasManualWork('manual1')).toBe(true)
    expect(queue.hasManualWork('promo')).toBe(false)

    queue.clearPendingAuto(new Set(['low1', 'manual1']))

    // Rejecting r1 must not stall the queue; promo (tier 0) runs before manual1
    resolvers.get('r1')!()
    resolvers.get('r2')!()
    await flushMicrotasks()
    expect(started).toEqual(['r1', 'r2', 'promo', 'manual1'])
    expect(queue.hasManualWork('manual1')).toBe(true)

    resolvers.get('promo')!()
    resolvers.get('manual1')!()
    await flushMicrotasks()
    unsubscribe()
    expect(queue.hasManualWork('manual1')).toBe(false)
    expect(manualWork).toEqual([true, false])
    expect(queue.getRunningCount()).toBe(0)
    expect(queue.getPendingCount()).toBe(0)
  })
})

describe('TabArea keep-alive, formatClock & resolveTagTargetImage properties', () => {
  it('updateRecentTabs deduplicates previous, drops closed/video tabs & caps background slots', () => {
    const tabArb = fc.record<Tab>({
      id: ID_POOL,
      title: fc.constant('T'),
      type: fc.constantFrom(
        LibraryType.book,
        LibraryType.comic,
        LibraryType.video,
      ),
    })

    fc.assert(
      fc.property(
        fc.array(tabArb, { maxLength: 9 }),
        fc.array(ID_POOL, { maxLength: 10 }),
        fc.oneof(fc.constant(''), ID_POOL),
        (rawTabs, prevRecent, activeTab) => {
          const seen = new Set<string>()
          const tabs = rawTabs.filter((t) =>
            seen.has(t.id) ? false : (seen.add(t.id), true),
          )
          const byId = new Map(tabs.map((t) => [t.id, t]))
          const next = updateRecentTabs(prevRecent, tabs, activeTab)

          expect(new Set(next).size).toBe(next.length)
          for (const id of next) {
            const tab = byId.get(id)
            expect(tab).toBeDefined()
            expect(tab!.type).not.toBe(LibraryType.video)
          }
          const inactiveCount = next.filter((id) => id !== activeTab).length
          expect(inactiveCount).toBeLessThanOrEqual(KEPT_BACKGROUND_TABS)
        },
      ),
    )
  })

  it('formatClock formats all finite and non-finite inputs cleanly', () => {
    expect(formatClock(NaN)).toBe('0:00')
    expect(formatClock(Infinity)).toBe('0:00')
    expect(formatClock(-Infinity)).toBe('0:00')
    expect(formatClock(-10)).toBe('0:00')
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(65)).toBe('1:05')
    expect(formatClock(3661)).toBe('1:01:01')

    fc.assert(
      fc.property(fc.double({ min: 0, max: 360_000, noNaN: true }), (sec) => {
        const formatted = formatClock(sec)
        expect(formatted).toMatch(/^(\d+:\d{2}|\d+:\d{2}:\d{2})$/)
      }),
    )
  })

  it('resolveTagTargetImage enforces preview > hover > current', () => {
    const imgs: Image[] = [0, 1, 2].map((i) => ({
      path: `${i}`,
      url: '',
      thumbnail: '',
      filename: `${i}`,
      starred: false,
      width: 10,
      height: 10,
      index: i,
    }))
    expect(resolveTagTargetImage('library-grid', imgs, 2, 1, 0)).toBe(imgs[2])
    expect(
      resolveTagTargetImage('library-grid', imgs, -1, 1, 0),
    ).toBeUndefined()
    expect(resolveTagTargetImage('reader', imgs, -1, 1, 0)).toBe(imgs[1])
    expect(resolveTagTargetImage('reader', imgs, -1, null, 0)).toBe(imgs[0])
    expect(clampIndex(-5, 3)).toBe(0)
    expect(clampIndex(99, 3)).toBe(2)
  })
})
