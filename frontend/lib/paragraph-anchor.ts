import { findChapterAt } from '@/lib/progress'

/**
 * Paragraph anchors: re-find a favorited paragraph after the book text changes.
 * An anchor stores normalized text plus context; the line index is a hint.
 *
 * Matching tries, in order:
 * 1. exact normalized text, disambiguated by context, chapter and position;
 * 2. fuzzy match within the chapter (falling back to a window around the old
 *    position): containment (split / merged) or bigram similarity (small edits).
 */

export interface ParagraphAnchor {
  text: string
  // First CONTEXT_LENGTH characters of the neighbouring paragraphs.
  prev?: string
  next?: string
  chapterTitle?: string
  // Position when the anchor was last written; a hint, not an identity.
  lineIndex: number
  lineCount: number
}

interface ParagraphChapter {
  title: string
  lineIndex: number
}

export interface BookParagraphIndex {
  normalized: string[]
  byText: Map<string, number[]>
  chapters: readonly ParagraphChapter[]
}

export interface ParagraphMatch {
  lineIndex: number
  // The anchor no longer matches exactly and should be rewritten.
  stale: boolean
}

const CONTEXT_LENGTH = 32
// Shorter paragraphs ("嗯。", "……") are too ambiguous to match fuzzily.
const MIN_FUZZY_LENGTH = 8
const MIN_SIMILARITY = 0.75
// Fuzzy search window around the expected position when the chapter is gone.
const MIN_FUZZY_WINDOW = 300
const FUZZY_WINDOW_RATIO = 0.05
const CODE_POINT_SPACE = 0x110000

/** Whitespace-insensitive, width-insensitive form used for all comparisons. */
export function normalizeParagraph(line: string) {
  return line.normalize('NFKC').replace(/\s+/g, ' ').trim()
}

function contextOf(normalized: string[], index: number, step: -1 | 1) {
  for (let i = index; i >= 0 && i < normalized.length; i += step) {
    const value = normalized[i]
    if (value) return value.slice(0, CONTEXT_LENGTH)
  }
  return undefined
}

export function indexBook(
  lines: readonly string[],
  chapters: readonly ParagraphChapter[],
): BookParagraphIndex {
  const normalized = lines.map(normalizeParagraph)
  const byText = new Map<string, number[]>()
  for (let index = 0; index < normalized.length; index += 1) {
    const text = normalized[index]
    if (!text) continue
    const indices = byText.get(text)
    if (indices) indices.push(index)
    else byText.set(text, [index])
  }
  const sortedChapters = chapters.every(
    (c, i) => i === 0 || chapters[i - 1].lineIndex <= c.lineIndex,
  )
    ? chapters
    : chapters.toSorted((a, b) => a.lineIndex - b.lineIndex)
  return { normalized, byText, chapters: sortedChapters }
}

export function createAnchor(
  book: BookParagraphIndex,
  lineIndex: number,
): ParagraphAnchor {
  const text = book.normalized[lineIndex] ?? ''
  const anchor: ParagraphAnchor = {
    text,
    lineIndex,
    lineCount: book.normalized.length,
  }
  const prev = contextOf(book.normalized, lineIndex - 1, -1)
  const next = contextOf(book.normalized, lineIndex + 1, 1)
  const chapterTitle = findChapterAt(book.chapters, lineIndex)?.title
  if (prev) anchor.prev = prev
  if (next) anchor.next = next
  if (chapterTitle) anchor.chapterTitle = chapterTitle
  return anchor
}

function expectedIndex(book: BookParagraphIndex, anchor: ParagraphAnchor) {
  const total = book.normalized.length
  if (anchor.lineCount <= 0 || total <= 0) return anchor.lineIndex
  return Math.round((anchor.lineIndex / anchor.lineCount) * total)
}

function contextScore(
  book: BookParagraphIndex,
  anchor: ParagraphAnchor,
  index: number,
) {
  let score = 0
  if (
    anchor.prev &&
    contextOf(book.normalized, index - 1, -1) === anchor.prev
  ) {
    score += 2
  }
  if (anchor.next && contextOf(book.normalized, index + 1, 1) === anchor.next) {
    score += 2
  }
  if (
    anchor.chapterTitle &&
    findChapterAt(book.chapters, index)?.title === anchor.chapterTitle
  ) {
    score += 1
  }
  return score
}

// Highest score wins; ties go to the candidate nearest the expected position.
function pickBest(
  candidates: { index: number; score: number }[],
  expected: number,
) {
  let best: { index: number; score: number } | undefined
  for (const candidate of candidates) {
    if (
      !best ||
      candidate.score > best.score ||
      (candidate.score === best.score &&
        Math.abs(candidate.index - expected) < Math.abs(best.index - expected))
    ) {
      best = candidate
    }
  }
  return best
}

function codePointBigrams(text: string): {
  counts: Map<number, number>
  size: number
} {
  const counts = new Map<number, number>()
  let prev = -1
  let size = 0
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!
    i += cp > 0xffff ? 2 : 1
    if (prev !== -1) {
      const gram = prev * CODE_POINT_SPACE + cp
      counts.set(gram, (counts.get(gram) ?? 0) + 1)
      size += 1
    }
    prev = cp
  }
  return { counts, size }
}

// Sørensen–Dice coefficient over code-point bigrams (0..1), reusing a scratch Map.
function similarity(
  aCounts: Map<number, number>,
  aSize: number,
  text: string,
  scratch: Map<number, number>,
) {
  scratch.clear()
  let prev = -1
  let bSize = 0
  let overlap = 0
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!
    i += cp > 0xffff ? 2 : 1
    if (prev !== -1) {
      const gram = prev * CODE_POINT_SPACE + cp
      const limit = aCounts.get(gram)
      if (limit !== undefined) {
        const seen = scratch.get(gram) ?? 0
        if (seen < limit) {
          scratch.set(gram, seen + 1)
          overlap += 1
        }
      }
      bSize += 1
    }
    prev = cp
  }
  if (!aSize || !bSize) return 0
  return (2 * overlap) / (aSize + bSize)
}

function intervalDistance(start: number, end: number, expected: number) {
  if (expected < start) return start - expected
  if (expected >= end) return expected - (end - 1)
  return 0
}

function chapterRange(
  book: BookParagraphIndex,
  anchor: ParagraphAnchor,
  expected: number,
): readonly [number, number] | null {
  if (!anchor.chapterTitle) return null
  const total = book.normalized.length
  let bestStart = -1
  let bestEnd = -1
  let bestDist = Infinity
  for (let i = 0; i < book.chapters.length; i += 1) {
    const chapter = book.chapters[i]
    if (chapter.title !== anchor.chapterTitle) continue
    const start = Math.max(0, Math.min(total, chapter.lineIndex))
    const end = Math.max(
      start,
      Math.min(total, book.chapters[i + 1]?.lineIndex ?? total),
    )
    const dist = intervalDistance(start, end, expected)
    if (dist < bestDist) {
      bestDist = dist
      bestStart = start
      bestEnd = end
    }
  }
  return bestStart >= 0 ? [bestStart, bestEnd] : null
}

function windowRange(
  total: number,
  expected: number,
): readonly [number, number] {
  const window = Math.max(
    MIN_FUZZY_WINDOW,
    Math.round(total * FUZZY_WINDOW_RATIO),
  )
  return [Math.max(0, expected - window), Math.min(total, expected + window)]
}

function scanFuzzyRange(
  book: BookParagraphIndex,
  anchor: ParagraphAnchor,
  expected: number,
  grams: Map<number, number>,
  gramCount: number,
  start: number,
  end: number,
  scratch: Map<number, number>,
) {
  const text = anchor.text
  const candidates: { index: number; score: number }[] = []

  for (let index = start; index < end; index += 1) {
    const candidate = book.normalized[index]
    if (!candidate) continue

    const [shorter, longer] =
      candidate.length < text.length ? [candidate, text] : [text, candidate]
    let score = 0
    if (shorter.length >= MIN_FUZZY_LENGTH && longer.includes(shorter)) {
      // Split or merged paragraph: the closer the lengths, the stronger.
      score = 0.8 + 0.2 * (shorter.length / longer.length)
    } else if (
      candidate.length * 3 >= text.length &&
      text.length * 3 >= candidate.length
    ) {
      score = similarity(grams, gramCount, candidate, scratch)
    }
    if (score >= MIN_SIMILARITY) {
      // Context bonus (up to +0.125) beats lookalikes elsewhere.
      candidates.push({
        index,
        score: score + contextScore(book, anchor, index) / 40,
      })
    }
  }

  return pickBest(candidates, expected)
}

function fuzzyMatch(
  book: BookParagraphIndex,
  anchor: ParagraphAnchor,
  expected: number,
) {
  const text = anchor.text
  if (text.length < MIN_FUZZY_LENGTH) return undefined

  const { counts: grams, size: gramCount } = codePointBigrams(text)
  const scratch = new Map<number, number>()
  // Stay within the anchor's chapter when it still exists so a deleted
  // paragraph is marked missing rather than silently overwritten by a
  // lookalike in another chapter. Only fall back to the window when the
  // chapter itself is gone.
  const [start, end] =
    chapterRange(book, anchor, expected) ??
    windowRange(book.normalized.length, expected)
  return scanFuzzyRange(
    book,
    anchor,
    expected,
    grams,
    gramCount,
    start,
    end,
    scratch,
  )
}

function isStale(
  book: BookParagraphIndex,
  anchor: ParagraphAnchor,
  index: number,
) {
  const current = createAnchor(book, index)
  return (
    current.text !== anchor.text ||
    current.prev !== anchor.prev ||
    current.next !== anchor.next ||
    current.chapterTitle !== anchor.chapterTitle ||
    current.lineIndex !== anchor.lineIndex ||
    current.lineCount !== anchor.lineCount
  )
}

export function matchAnchor(
  book: BookParagraphIndex,
  anchor: ParagraphAnchor,
): ParagraphMatch | null {
  const expected = expectedIndex(book, anchor)
  const exact = book.byText.get(anchor.text)

  const best = exact?.length
    ? pickBest(
        exact.map((index) => ({
          index,
          score: contextScore(book, anchor, index),
        })),
        expected,
      )
    : fuzzyMatch(book, anchor, expected)

  if (!best) return null
  return { lineIndex: best.index, stale: isStale(book, anchor, best.index) }
}
