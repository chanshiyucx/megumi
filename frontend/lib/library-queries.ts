import { pickById } from '@/lib/guards'
import type { Comic, ComicLibrarySortMode } from '@/types/library'

const titleCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})

export const compareTitles = titleCollator.compare

interface TaggedItem {
  starred: boolean
  deleted: boolean
}

function compareTagPriority(a: TaggedItem, b: TaggedItem) {
  if (a.deleted !== b.deleted) return a.deleted ? 1 : -1
  if (a.starred !== b.starred) return a.starred ? -1 : 1
  return 0
}

function compareComicOrder(a: Comic, b: Comic, sortMode: ComicLibrarySortMode) {
  const tagPriority = compareTagPriority(a, b)
  if (tagPriority !== 0) return tagPriority

  if (sortMode !== 'title' && a.createdAtMs !== b.createdAtMs) {
    const createdOrder = a.createdAtMs < b.createdAtMs ? -1 : 1
    return sortMode === 'created-asc' ? createdOrder : -createdOrder
  }

  return compareTitles(a.title, b.title)
}

export function selectOrderedComicsForLibrary(
  comicIds: readonly string[] | undefined,
  comicsById: Record<string, Comic>,
  sortMode: ComicLibrarySortMode,
) {
  return pickById(comicIds, comicsById).sort((a, b) =>
    compareComicOrder(a, b, sortMode),
  )
}

export function selectOrderedByTag<T extends TaggedItem>(
  ids: readonly string[] | undefined,
  byId: Record<string, T>,
) {
  return pickById(ids, byId).sort(compareTagPriority)
}
