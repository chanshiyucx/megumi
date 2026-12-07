import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  getBookImageBaseUrl,
  parseBookImageFilename,
} from '@/components/book/book-line'
import { buildMarkerSpecs, sameMarkers } from '@/components/book/book-text'
import {
  groupMarkers,
  type FavoriteMarker,
} from '@/components/book/favorite-rail'
import {
  clampButtonPoint,
  sameSelection,
} from '@/components/book/hooks/use-paragraph-selection'
import { parseBookText } from '@/components/book/lib/load-book'
import {
  createAnchor,
  indexBook,
  matchAnchor,
  normalizeParagraph,
} from '@/lib/paragraph-anchor'

const paragraphLineArb = fc.oneof(
  fc.string({ minLength: 1, maxLength: 60 }).filter((s) => s.trim().length > 0),
  fc.constantFrom(
    '第一章 开始的故事，月光洒在安静的窗台。',
    '  全角　空格   测试 123  ',
    '嗯。',
    '🚀 Emoji and 𠀀 CJK Ext B paragraph line!',
  ),
)

describe('paragraph-anchor properties', () => {
  it('normalizeParagraph is idempotent', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const once = normalizeParagraph(s)
        expect(normalizeParagraph(once)).toBe(once)
      }),
    )
  })

  it('roundtrips every non-empty line across duplicate/blank lines & unsorted chapters', () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(paragraphLineArb, fc.constant('   ')), {
          minLength: 1,
          maxLength: 40,
        }),
        fc.array(
          fc.record({
            title: fc.constantFrom('第一章', '第二章', '番外'),
            lineIndex: fc.integer({ min: 0, max: 39 }),
          }),
          { maxLength: 8 },
        ),
        (lines, rawChapters) => {
          const chapters = rawChapters.map((c) => ({
            title: c.title,
            lineIndex: Math.min(c.lineIndex, lines.length - 1),
          }))
          const book = indexBook(lines, chapters)
          for (let i = 0; i < lines.length; i += 1) {
            if (!book.normalized[i]) continue
            const anchor = createAnchor(book, i)
            const matched = matchAnchor(book, anchor)
            expect(matched).not.toBeNull()
            expect(matched!.lineIndex).toBe(i)
            expect(matched!.stale).toBe(false)
          }
        },
      ),
    )
  })

  it('recovers shifts & edits (>= 8 chars) and refuses fuzzy match on short/OOB lines', () => {
    const lines = [
      '序幕：这是一个足够长的段落，用来验证锚点定位。',
      '嗯。',
      '正文第一段：夜风吹过旧书店的屋檐，留下清冷的香气。',
      '正文第二段：他推开木门，铃铛发出一声轻响。',
      '正文第三段：桌上放着一本已经泛黄的笔记本。',
    ]
    const chapters = [{ title: '第一章', lineIndex: 2 }]
    const original = indexBook(lines, chapters)

    const shifted = indexBook(
      ['新增行一', '新增行二', ...lines],
      [{ title: '第一章', lineIndex: 4 }],
    )
    const anchor = createAnchor(original, 3)
    expect(matchAnchor(shifted, anchor)).toEqual({ lineIndex: 5, stale: true })

    const edited = indexBook(
      [
        lines[0],
        lines[1],
        lines[2],
        '正文第二段：他推开木门，铃铛发出一声清响。',
        lines[4],
      ],
      chapters,
    )
    expect(matchAnchor(edited, anchor)).toEqual({ lineIndex: 3, stale: true })

    const shortAnchor = createAnchor(original, 1)
    const withoutShort = indexBook(
      lines.map((l, i) => (i === 1 ? '完全不同的另一段话。' : l)),
      chapters,
    )
    expect(matchAnchor(withoutShort, shortAnchor)).toBeNull()

    const oobAnchor = createAnchor(original, 999)
    expect(matchAnchor(original, oobAnchor)).toBeNull()
  })

  it('stays inside an existing chapter and falls back to window only when the chapter is gone', () => {
    const lines = [
      '第一段：这里有一段很长很长的内容，在第一章的结尾。',
      '第二段：这是第二章里的普通段落。',
    ]
    const book1 = indexBook(lines, [
      { title: '第一章', lineIndex: 0 },
      { title: '第二章', lineIndex: 1 },
    ])
    const anchor = createAnchor(book1, 0)

    // When 第一章 still exists, a deleted paragraph must NOT match a lookalike in 第二章.
    const sameChapterExists = indexBook(
      [
        '第一章的新开头段落，完全不相关。',
        '第一段：这里有一段很长很长的内容，在第一章的结尾处。',
      ],
      [
        { title: '第一章', lineIndex: 0 },
        { title: '第二章', lineIndex: 1 },
      ],
    )
    expect(matchAnchor(sameChapterExists, anchor)).toBeNull()

    // When 第一章 itself is gone/renamed, fall back to the window around expected.
    const chapterRenamed = indexBook(
      [
        '序章的新开头段落，完全不相关。',
        '第一段：这里有一段很长很长的内容，在第一章的结尾处。',
      ],
      [
        { title: '序章', lineIndex: 0 },
        { title: '第二章', lineIndex: 1 },
      ],
    )
    expect(matchAnchor(chapterRenamed, anchor)).toEqual({
      lineIndex: 1,
      stale: true,
    })
  })
})

describe('book-text, favorite-rail, load-book & selection properties', () => {
  it('parseBookText strips BOM, handles CRLF/LF, drops blanks, keeps indent', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.array(
          fc.oneof(
            fc.constant(''),
            fc.constant('   \t  '),
            fc
              .string({ minLength: 1, maxLength: 30 })
              .filter(
                (s) =>
                  s.trim().length > 0 &&
                  !s.includes('\n') &&
                  !s.includes('\r') &&
                  !s.startsWith('\uFEFF'),
              ),
          ),
          { maxLength: 40 },
        ),
        fc.constantFrom('\n', '\r\n'),
        (withBom, rawLines, sep) => {
          const text = (withBom ? '\uFEFF' : '') + rawLines.join(sep)
          const parsed = parseBookText(text)
          const expected = rawLines.filter((line) => line.trim().length > 0)
          expect(parsed.lines).toEqual(expected)
        },
      ),
    )
  })

  it('parseBookImageFilename rejects traversal & getBookImageBaseUrl resolves safely', () => {
    expect(parseBookImageFilename('[](cover.jpg)')).toBe('cover.jpg')
    expect(parseBookImageFilename('  []( img 01.png )  ')).toBe('img 01.png')
    expect(parseBookImageFilename('[](../secret.png)')).toBeNull()
    expect(parseBookImageFilename('[](dir/img.png)')).toBeNull()
    expect(parseBookImageFilename('[](dir\\img.png)')).toBeNull()
    expect(parseBookImageFilename('[](   )')).toBeNull()
    expect(getBookImageBaseUrl('https://cdn.example.com/books/a/b.txt')).toBe(
      'https://cdn.example.com/books/a/images/',
    )
    expect(getBookImageBaseUrl('not-a-valid-url')).toBeNull()
  })

  it('buildMarkerSpecs partitions starred lines into maximal consecutive runs', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 100 }), { maxLength: 40 }),
        (indices) => {
          const lines = Array.from({ length: 101 }, (_, i) => `Line ${i}`)
          const specs = buildMarkerSpecs(lines, [], new Set(indices))
          let totalCovered = 0
          for (let i = 0; i < specs.length; i += 1) {
            const spec = specs[i]
            expect(spec.endLine).toBeGreaterThanOrEqual(spec.startLine)
            totalCovered += spec.endLine - spec.startLine + 1
            if (i > 0) {
              expect(spec.startLine).toBeGreaterThan(specs[i - 1].endLine + 1)
            }
          }
          expect(totalCovered).toBe(indices.length)
        },
      ),
    )
  })

  it('groupMarkers conserves count, keeps edge targets full height, and stays in [0, 100]', () => {
    // Edge markers at 0% and 100% must keep full 16px hit height (2% on 800px)
    const edgeGroups = groupMarkers(
      [
        {
          key: 'top',
          kind: 'chapter',
          lineIndex: 0,
          top: 0,
          bottom: 0,
          label: 'Ch0',
        },
        {
          key: 'end',
          kind: 'chapter',
          lineIndex: 99,
          top: 100,
          bottom: 100,
          label: 'Ch99',
        },
      ],
      800,
    )
    expect(edgeGroups[0].top).toBe(0)
    expect(edgeGroups[0].bottom).toBeCloseTo(2, 5)
    expect(edgeGroups[1].top).toBeCloseTo(98, 5)
    expect(edgeGroups[1].bottom).toBe(100)

    const markerArb = fc
      .record({
        key: fc.string({ minLength: 1, maxLength: 8 }),
        kind: fc.constantFrom<'chapter' | 'paragraph'>('chapter', 'paragraph'),
        lineIndex: fc.integer({ min: 0, max: 1000 }),
        top: fc.double({ min: 0, max: 100, noNaN: true }),
        span: fc.double({ min: 0, max: 20, noNaN: true }),
        label: fc.string({ minLength: 1, maxLength: 12 }),
      })
      .map<FavoriteMarker>(({ key, kind, lineIndex, top, span, label }) => ({
        key,
        kind,
        lineIndex,
        top,
        bottom: kind === 'chapter' ? top : Math.min(100, top + span),
        label,
      }))

    fc.assert(
      fc.property(
        fc.array(markerArb, { maxLength: 30 }),
        fc.integer({ min: 0, max: 2000 }),
        (markers, railHeight) => {
          const groups = groupMarkers(markers, railHeight)
          const sum = groups.reduce((acc, g) => acc + g.count, 0)
          expect(sum).toBe(markers.length)
          for (let i = 0; i < groups.length; i += 1) {
            expect(groups[i].top).toBeGreaterThanOrEqual(0)
            expect(groups[i].bottom).toBeLessThanOrEqual(100)
            expect(groups[i].bottom).toBeGreaterThanOrEqual(groups[i].top)
            if (i > 0) {
              expect(groups[i].top).toBeGreaterThanOrEqual(groups[i - 1].bottom)
            }
          }
          expect(sameMarkers(markers, [...markers])).toBe(true)
          if (markers.length) {
            const mutated = [{ ...markers[0], top: markers[0].top + 1 }]
            expect(sameMarkers(markers, mutated)).toBe(false)
          }
        },
      ),
    )
  })

  it('clampButtonPoint stays within [0, size] and sameSelection checks diffs', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -500, max: 2000, noNaN: true }),
        fc.double({ min: -500, max: 2000, noNaN: true }),
        fc.integer({ min: 0, max: 1600 }),
        fc.integer({ min: 0, max: 1200 }),
        (x, y, width, height) => {
          const pt = clampButtonPoint(x, y, width, height)
          expect(pt.x).toBeGreaterThanOrEqual(0)
          expect(pt.x).toBeLessThanOrEqual(width)
          expect(pt.y).toBeGreaterThanOrEqual(0)
          expect(pt.y).toBeLessThanOrEqual(height)
        },
      ),
    )
    expect(
      sameSelection(
        { lines: [1, 2], x: 10, y: 20, docked: true },
        { lines: [1, 2], x: 99, y: 88, docked: true },
      ),
    ).toBe(true)
    expect(
      sameSelection(
        { lines: [1, 2], x: 10, y: 20, docked: false },
        { lines: [1, 2], x: 99, y: 20, docked: false },
      ),
    ).toBe(false)
    expect(
      sameSelection(
        { lines: [1, 2], x: 10, y: 20, docked: true },
        { lines: [1, 3], x: 10, y: 20, docked: true },
      ),
    ).toBe(false)
  })
})
