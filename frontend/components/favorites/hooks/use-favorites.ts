import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { setOwn } from '@/lib/guards'
import type { ParagraphFavorite } from '@/lib/remote-paragraphs'
import { useLibraryStore } from '@/store/library'
import { useParagraphsStore } from '@/store/paragraphs'
import type { ComicImageStatus, FavoriteCategory } from '@/types/library'
import {
  createDetailQueue,
  type DetailPriority,
  type DetailTask,
} from '../lib/detail-queue'
import {
  selectFavoriteChapterGroups,
  selectFavoriteImageGroups,
  selectFavoriteItems,
  selectFavoriteParagraphGroups,
  selectOrderedBooks,
  selectOrderedComics,
  selectOrderedVideos,
  type FavoriteParagraphBlock,
} from '../lib/select-favorites'

const NO_RETAINED: ReadonlySet<string> = new Set()
const NO_REMOVED: Record<string, ParagraphFavorite> = {}
const EMPTY_KEYS: string[] = []
// Caps concurrent detail manifest requests across category switches and retries
// so opening Favorites or switching categories cannot saturate bandwidth.
const MAX_DETAIL_CONCURRENCY = 4
const detailQueue = createDetailQueue(MAX_DETAIL_CONCURRENCY)

/**
 * Whether a manual retry for any of `ids` is still queued or running, so the
 * spinner stays up instead of the failure banner until the batch drains.
 */
function useManualRetry(prefix: string, ids: readonly string[]) {
  return useSyncExternalStore(
    detailQueue.subscribe,
    () => ids.some((id) => detailQueue.hasManualWork(`${prefix}:${id}`)),
    () => false,
  )
}

export interface FavoritesLoadState {
  loading: boolean
  failed: boolean
  onRetry: () => void
}

function summarizeLoadState(
  ids: readonly string[],
  getStatus: (id: string) => ComicImageStatus | undefined,
) {
  const failedIds: string[] = []
  let loading = false
  for (const id of ids) {
    const status = getStatus(id)
    if (status === 'failed') failedIds.push(id)
    else if (!status || status === 'idle' || status === 'loading')
      loading = true
  }
  return { loading, failed: failedIds.length > 0, failedIds }
}

function buildAutoTasks(
  prefix: string,
  ids: readonly string[],
  priority: DetailPriority,
  getStatus: (id: string) => ComicImageStatus | undefined,
  load: (id: string) => Promise<unknown>,
  ownedKeys: Set<string>,
  tasks: DetailTask[],
) {
  for (const id of ids) {
    const key = `${prefix}:${id}`
    ownedKeys.add(key)
    const status = getStatus(id)
    if (status && status !== 'idle') continue
    tasks.push({
      key,
      priority,
      run: async () => {
        const latest = getStatus(id)
        if (!latest || latest === 'idle') await load(id)
      },
    })
  }
}

export function useFavorites(category: FavoriteCategory) {
  const libraries = useLibraryStore((state) => state.libraries)
  const comics = useLibraryStore((state) => state.comics)
  const books = useLibraryStore((state) => state.books)
  const videos = useLibraryStore((state) => state.videos)
  const libraryComics = useLibraryStore((state) => state.libraryComics)
  const libraryAuthors = useLibraryStore((state) => state.libraryAuthors)
  const authorBooks = useLibraryStore((state) => state.authorBooks)
  const libraryVideos = useLibraryStore((state) => state.libraryVideos)
  const comicImages = useLibraryStore((state) => state.comicImages)
  const favoriteImageComicIds = useLibraryStore(
    (state) => state.favoriteImageComicIds,
  )
  const favoriteChapterBookIds = useLibraryStore(
    (state) => state.favoriteChapterBookIds,
  )
  const bookChapterStatus = useLibraryStore((state) => state.bookChapterStatus)
  const getComicImages = useLibraryStore((state) => state.getComicImages)
  const getBookChapters = useLibraryStore((state) => state.getBookChapters)

  const preferChapters = category === 'chapter'

  // Load details through one shared bounded pool, prioritizing the active category.
  useEffect(() => {
    const ownedKeys = new Set<string>()
    const tasks: DetailTask[] = []
    buildAutoTasks(
      'image',
      favoriteImageComicIds,
      preferChapters ? 1 : 0,
      (id) => useLibraryStore.getState().comicImages[id]?.status,
      getComicImages,
      ownedKeys,
      tasks,
    )
    buildAutoTasks(
      'chapter',
      favoriteChapterBookIds,
      preferChapters ? 0 : 1,
      (id) => useLibraryStore.getState().bookChapterStatus[id],
      getBookChapters,
      ownedKeys,
      tasks,
    )

    detailQueue.enqueue(tasks)
    return () => {
      detailQueue.clearPendingAuto(ownedKeys)
    }
  }, [
    preferChapters,
    favoriteChapterBookIds,
    favoriteImageComicIds,
    getBookChapters,
    getComicImages,
  ])

  const retryingImages = useManualRetry('image', favoriteImageComicIds)
  const retryingChapters = useManualRetry('chapter', favoriteChapterBookIds)

  const buildLoadStatus = (
    prefix: string,
    ids: readonly string[],
    getStatus: (id: string) => ComicImageStatus | undefined,
    load: (id: string) => Promise<unknown>,
    retrying: boolean,
  ): FavoritesLoadState => {
    const summary = summarizeLoadState(ids, getStatus)
    return {
      loading: summary.loading || retrying,
      failed: summary.failed && !retrying,
      onRetry: () => {
        detailQueue.enqueue(
          summary.failedIds.map((id) => ({
            key: `${prefix}:${id}`,
            priority: 0,
            manual: true,
            run: () => load(id),
          })),
        )
      },
    }
  }

  const imageStatus = buildLoadStatus(
    'image',
    favoriteImageComicIds,
    (id) => comicImages[id]?.status,
    getComicImages,
    retryingImages,
  )
  const chapterStatus = buildLoadStatus(
    'chapter',
    favoriteChapterBookIds,
    (id) => bookChapterStatus[id],
    getBookChapters,
    retryingChapters,
  )

  const paragraphs = useParagraphsStore((state) => state.paragraphs)
  const paragraphsStatus = useParagraphsStore((state) => state.status)
  const paragraphRefreshFailed = useParagraphsStore(
    (state) => state.refreshFailed,
  )
  const ensureParagraphs = useParagraphsStore((state) => state.ensureLoaded)
  const refreshParagraphs = useParagraphsStore((state) => state.refresh)
  const addParagraphs = useParagraphsStore((state) => state.addParagraphs)
  const removeParagraphs = useParagraphsStore((state) => state.removeParagraphs)

  useEffect(() => {
    void ensureParagraphs()
  }, [ensureParagraphs])

  const [retained, setRetained] = useState({
    category,
    keys: NO_RETAINED,
    removed: NO_REMOVED,
  })
  const keys = retained.category === category ? retained.keys : NO_RETAINED
  const removed = retained.category === category ? retained.removed : NO_REMOVED

  const orderedComics = useMemo(
    () => selectOrderedComics(libraries, libraryComics, comics),
    [libraries, libraryComics, comics],
  )
  const orderedBooks = useMemo(
    () => selectOrderedBooks(libraries, libraryAuthors, authorBooks, books),
    [libraries, libraryAuthors, authorBooks, books],
  )
  const orderedVideos = useMemo(
    () => selectOrderedVideos(libraries, libraryVideos, videos),
    [libraries, libraryVideos, videos],
  )

  const comicRetained = category === 'comic' ? keys : undefined
  const bookRetained = category === 'book' ? keys : undefined
  const videoRetained = category === 'video' ? keys : undefined
  const imageRetained = category === 'image' ? keys : undefined
  const chapterRetained = category === 'chapter' ? keys : undefined

  const favoriteComics = useMemo(
    () => selectFavoriteItems(orderedComics, comicRetained),
    [orderedComics, comicRetained],
  )
  const favoriteBooks = useMemo(
    () => selectFavoriteItems(orderedBooks, bookRetained),
    [orderedBooks, bookRetained],
  )
  const favoriteVideos = useMemo(
    () => selectFavoriteItems(orderedVideos, videoRetained),
    [orderedVideos, videoRetained],
  )
  const favoriteImages = useMemo(
    () =>
      selectFavoriteImageGroups(
        orderedComics,
        comics,
        comicImages,
        favoriteImageComicIds,
        imageRetained,
      ),
    [orderedComics, comics, comicImages, favoriteImageComicIds, imageRetained],
  )
  const favoriteChapters = useMemo(
    () =>
      selectFavoriteChapterGroups(
        orderedBooks,
        favoriteChapterBookIds,
        chapterRetained,
      ),
    [orderedBooks, favoriteChapterBookIds, chapterRetained],
  )
  const favoriteParagraphs = useMemo(
    () => selectFavoriteParagraphGroups(orderedBooks, paragraphs, removed),
    [orderedBooks, paragraphs, removed],
  )

  const shownKeys =
    category === 'comic'
      ? favoriteComics.shownKeys
      : category === 'image'
        ? favoriteImages.shownKeys
        : category === 'book'
          ? favoriteBooks.shownKeys
          : category === 'chapter'
            ? favoriteChapters.shownKeys
            : category === 'video'
              ? favoriteVideos.shownKeys
              : EMPTY_KEYS

  // Keep items previously shown in this category available for undo.
  if (
    retained.category !== category ||
    shownKeys.some((key) => !keys.has(key))
  ) {
    setRetained({
      category,
      keys: new Set([...keys, ...shownKeys]),
      removed,
    })
  }

  const toggleParagraphBlock = (block: FavoriteParagraphBlock) => {
    setRetained((current) => {
      const next = { ...current.removed }
      for (const paragraph of block.paragraphs) {
        if (block.starred) setOwn(next, paragraph.id, paragraph)
        else delete next[paragraph.id]
      }
      return { ...current, removed: next }
    })
    if (block.starred) {
      void removeParagraphs(block.paragraphs.map(({ id }) => id))
    } else {
      void addParagraphs(block.paragraphs)
    }
  }

  const paragraphStatus: FavoritesLoadState = {
    loading: paragraphsStatus === 'idle' || paragraphsStatus === 'loading',
    failed: paragraphsStatus === 'failed' || paragraphRefreshFailed,
    onRetry: () => void refreshParagraphs(),
  }

  return {
    favorites: {
      comics: favoriteComics.items,
      books: favoriteBooks.items,
      videos: favoriteVideos.items,
      imageGroups: favoriteImages.groups,
      chapterGroups: favoriteChapters.groups,
      paragraphGroups: favoriteParagraphs.groups,
      counts: {
        comic: favoriteComics.count,
        image: favoriteImages.count,
        book: favoriteBooks.count,
        chapter: favoriteChapters.count,
        paragraph: favoriteParagraphs.count,
        video: favoriteVideos.count,
      },
    },
    comics,
    imageStatus,
    chapterStatus,
    paragraphStatus,
    toggleParagraphBlock,
  }
}
