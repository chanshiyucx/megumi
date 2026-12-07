import { useEffect, useMemo, useRef } from 'react'
import {
  createAnchor,
  indexBook,
  matchAnchor,
  type BookParagraphIndex,
  type ParagraphMatch,
} from '@/lib/paragraph-anchor'
import {
  createParagraphId,
  type ParagraphFavorite,
} from '@/lib/remote-paragraphs'
import { useParagraphsStore } from '@/store/paragraphs'
import type { Book, BookContent, Chapter } from '@/types/library'

const EMPTY_LINES: ReadonlySet<number> = new Set()
const EMPTY_FAVORITES: ParagraphFavorite[] = []

// Shared per-BookContent index cache so lazy 0->1 writes and render memos
// reuse the exact same BookParagraphIndex identity (preserving matchCache).
const bookIndexCache = new WeakMap<BookContent, BookParagraphIndex>()

// Match results per text, per favorite object. Immer keeps untouched objects,
// so a toggle only re-matches changed anchors.
const matchCache = new WeakMap<
  BookParagraphIndex,
  WeakMap<ParagraphFavorite, ParagraphMatch | null>
>()

function getOrBuildIndex(
  content: BookContent,
  fallbackChapters?: readonly Chapter[],
) {
  let cached = bookIndexCache.get(content)
  if (!cached) {
    const chapters = content.chapters.length
      ? content.chapters
      : (fallbackChapters ?? content.chapters)
    cached = indexBook(content.lines, chapters)
    bookIndexCache.set(content, cached)
  }
  return cached
}

function cachedMatch(index: BookParagraphIndex, favorite: ParagraphFavorite) {
  let byFavorite = matchCache.get(index)
  if (!byFavorite) {
    byFavorite = new WeakMap()
    matchCache.set(index, byFavorite)
  }
  let match = byFavorite.get(favorite)
  if (match === undefined) {
    match = matchAnchor(index, favorite)
    byFavorite.set(favorite, match)
  }
  return match
}

/**
 * Paragraph favorites for one loaded book: matches the stored anchors against
 * the current text, rewrites anchors that matched a moved or edited paragraph,
 * and flags the ones that no longer match anywhere.
 */
export function useParagraphFavorites(
  book: Book | undefined,
  content: BookContent | null,
  fallbackChapters?: readonly Chapter[],
) {
  const status = useParagraphsStore((s) => s.status)
  const paragraphs = useParagraphsStore((s) => s.paragraphs)
  const ensureLoaded = useParagraphsStore((s) => s.ensureLoaded)
  const addParagraphs = useParagraphsStore((s) => s.addParagraphs)
  const removeParagraphs = useParagraphsStore((s) => s.removeParagraphs)
  const updateParagraphs = useParagraphsStore((s) => s.updateParagraphs)
  const setMissing = useParagraphsStore((s) => s.setMissing)
  // Ids already healed against the current text, so failed writes don't loop.
  const healedRef = useRef<{ text: unknown; ids: Set<string> }>({
    text: null,
    ids: new Set(),
  })

  useEffect(() => {
    void ensureLoaded()
  }, [ensureLoaded])

  const bookTitle = book?.title
  const favorites = useMemo(
    () =>
      bookTitle
        ? Object.values(paragraphs).filter((p) => p.bookTitle === bookTitle)
        : EMPTY_FAVORITES,
    [bookTitle, paragraphs],
  )
  const hasFavorites = favorites.length > 0

  // Skip NFKC-normalizing & indexing the whole book when it has no favorites.
  // Depend only on boolean `hasFavorites` and `content` (never `favorites.length`
  // or `book.chapters` whose `starred` flags mutate) so toggling stars gets a
  // 100% matchCache hit and never re-indexes the book.
  const index = useMemo(() => {
    if (!content || !hasFavorites) return null
    return getOrBuildIndex(content, fallbackChapters)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fallbackChapters only seeds empty content.chapters on first build
  }, [content, hasFavorites])

  const matches = useMemo(() => {
    const result = new Map<string, ParagraphMatch | null>()
    if (!index) return result
    for (const favorite of favorites) {
      result.set(favorite.id, cachedMatch(index, favorite))
    }
    return result
  }, [favorites, index])

  // Explicit memos: keep `starredLines` referentially stable across scroll
  // re-renders so BookLineList and BookFavoriteRail do zero work on scroll.
  const { favoritesByLine, starredLines } = useMemo(() => {
    const byLine = new Map<number, string[]>()
    for (const [id, match] of matches) {
      if (!match) continue
      const ids = byLine.get(match.lineIndex)
      if (ids) ids.push(id)
      else byLine.set(match.lineIndex, [id])
    }
    return {
      favoritesByLine: byLine,
      starredLines: byLine.size ? new Set(byLine.keys()) : EMPTY_LINES,
    }
  }, [matches])

  useEffect(() => {
    if (!index || status !== 'ready') return
    if (healedRef.current.text !== index) {
      healedRef.current = { text: index, ids: new Set() }
    }

    const missing: Record<string, boolean> = {}
    const stale: ParagraphFavorite[] = []
    for (const favorite of favorites) {
      const match = matches.get(favorite.id)
      missing[favorite.id] = !match
      if (!match?.stale || healedRef.current.ids.has(favorite.id)) continue
      healedRef.current.ids.add(favorite.id)
      stale.push({
        id: favorite.id,
        bookTitle: favorite.bookTitle,
        createdAt: favorite.createdAt,
        ...createAnchor(index, match.lineIndex),
      })
    }
    setMissing(missing)
    if (stale.length) void updateParagraphs(stale)
  }, [favorites, index, matches, setMissing, status, updateParagraphs])

  /** Favorites the given lines; if every one already is, unfavorites them. */
  const toggleLines = (lineIndices: number[]) => {
    if (!content || !bookTitle || !lineIndices.length) return
    const writeIndex = index ?? getOrBuildIndex(content, fallbackChapters)
    if (lineIndices.every((line) => favoritesByLine.has(line))) {
      void removeParagraphs(
        lineIndices.flatMap((line) => favoritesByLine.get(line) ?? []),
      )
      return
    }

    const createdAt = new Date().toISOString()
    void addParagraphs(
      lineIndices
        .filter((line) => !favoritesByLine.has(line))
        .map((line) => ({
          id: createParagraphId(),
          bookTitle,
          createdAt,
          ...createAnchor(writeIndex, line),
        })),
    )
  }

  const lineOf = (paragraphId: string) => matches.get(paragraphId)?.lineIndex

  return {
    ready: status === 'ready' && Boolean(content),
    starredLines,
    toggleLines,
    lineOf,
  }
}
