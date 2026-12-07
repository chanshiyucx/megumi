import { useEffect, useMemo, useState } from 'react'
import type { ParagraphFavorite } from '@/lib/remote-paragraphs'
import { useLibraryStore } from '@/store/library'
import { useParagraphsStore } from '@/store/paragraphs'
import type { ComicImageStatus, FavoriteCategory } from '@/types/library'
import {
  selectFavoriteBooks,
  selectFavoriteChapterGroups,
  selectFavoriteComics,
  selectFavoriteImageGroups,
  selectFavoriteParagraphGroups,
  selectFavoriteVideos,
  selectOrderedBooks,
  selectOrderedComics,
  type FavoriteParagraphBlock,
} from '../lib/select-favorites'

const NO_RETAINED: ReadonlySet<string> = new Set()
const NO_REMOVED: Record<string, ParagraphFavorite> = {}
const EMPTY_KEYS: string[] = []
// Caps concurrent detail manifest requests across category switches and retries
// so opening Favorites or switching categories cannot saturate bandwidth.
const MAX_DETAIL_CONCURRENCY = 4

export interface FavoritesLoadState {
  loading: boolean
  failed: boolean
  onRetry: () => void
}

interface DetailTask {
  key: string
  priority: number
  manual?: boolean
  run: () => Promise<unknown>
}

const pendingDetailTasks = new Map<string, DetailTask>()
const runningDetailKeys = new Set<string>()

function pumpDetailQueue() {
  while (
    runningDetailKeys.size < MAX_DETAIL_CONCURRENCY &&
    pendingDetailTasks.size > 0
  ) {
    let next: DetailTask | undefined
    for (const task of pendingDetailTasks.values()) {
      if (!next || task.priority < next.priority) next = task
    }
    if (!next) break
    pendingDetailTasks.delete(next.key)
    runningDetailKeys.add(next.key)
    const { key, run } = next
    void Promise.resolve()
      .then(run)
      .catch(() => {})
      .finally(() => {
        runningDetailKeys.delete(key)
        pumpDetailQueue()
      })
  }
}

function enqueueDetailTasks(tasks: readonly DetailTask[]) {
  for (const task of tasks) {
    if (runningDetailKeys.has(task.key)) continue
    const existing = pendingDetailTasks.get(task.key)
    if (existing) {
      existing.priority = Math.min(existing.priority, task.priority)
      if (!existing.manual || task.manual) existing.run = task.run
      existing.manual = existing.manual || task.manual
    } else {
      pendingDetailTasks.set(task.key, { ...task })
    }
  }
  pumpDetailQueue()
}

function clearPendingAutoDetailTasks(keys: ReadonlySet<string>) {
  for (const key of keys) {
    if (!pendingDetailTasks.get(key)?.manual) pendingDetailTasks.delete(key)
  }
}

function summarizeLoadState(
  ids: readonly string[],
  statuses: readonly (ComicImageStatus | undefined)[],
) {
  const failedIds = ids.filter((_id, index) => statuses[index] === 'failed')
  return {
    loading: statuses.some(
      (status) => !status || status === 'idle' || status === 'loading',
    ),
    failed: failedIds.length > 0,
    failedIds,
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

  // Load details through one shared bounded pool, prioritizing the active category.
  useEffect(() => {
    const ownedKeys = new Set<string>()
    const tasks: DetailTask[] = []
    const imagePriority = category === 'chapter' ? 1 : 0
    const chapterPriority = category === 'chapter' ? 0 : 1
    const state = useLibraryStore.getState()

    for (const id of favoriteImageComicIds) {
      const key = `image:${id}`
      ownedKeys.add(key)
      const status = state.comicImages[id]?.status
      if (status && status !== 'idle') continue
      tasks.push({
        key,
        priority: imagePriority,
        run: async () => {
          const latest = useLibraryStore.getState().comicImages[id]?.status
          if (!latest || latest === 'idle') await getComicImages(id)
        },
      })
    }

    for (const id of favoriteChapterBookIds) {
      const key = `chapter:${id}`
      ownedKeys.add(key)
      const status = state.bookChapterStatus[id]
      if (status && status !== 'idle') continue
      tasks.push({
        key,
        priority: chapterPriority,
        run: async () => {
          const latest = useLibraryStore.getState().bookChapterStatus[id]
          if (!latest || latest === 'idle') await getBookChapters(id)
        },
      })
    }

    enqueueDetailTasks(tasks)
    return () => {
      clearPendingAutoDetailTasks(ownedKeys)
    }
  }, [
    category,
    favoriteChapterBookIds,
    favoriteImageComicIds,
    getBookChapters,
    getComicImages,
  ])

  const imageLoad = summarizeLoadState(
    favoriteImageComicIds,
    favoriteImageComicIds.map((id) => comicImages[id]?.status),
  )
  const chapterLoad = summarizeLoadState(
    favoriteChapterBookIds,
    favoriteChapterBookIds.map((id) => bookChapterStatus[id]),
  )

  const imageStatus: FavoritesLoadState = {
    loading: imageLoad.loading,
    failed: imageLoad.failed,
    onRetry: () => {
      enqueueDetailTasks(
        imageLoad.failedIds.map((id) => ({
          key: `image:${id}`,
          priority: 0,
          manual: true,
          run: () => getComicImages(id),
        })),
      )
    },
  }
  const chapterStatus: FavoritesLoadState = {
    loading: chapterLoad.loading,
    failed: chapterLoad.failed,
    onRetry: () => {
      enqueueDetailTasks(
        chapterLoad.failedIds.map((id) => ({
          key: `chapter:${id}`,
          priority: 0,
          manual: true,
          run: () => getBookChapters(id),
        })),
      )
    },
  }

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

  const comicRetained = category === 'comic' ? keys : undefined
  const bookRetained = category === 'book' ? keys : undefined
  const videoRetained = category === 'video' ? keys : undefined
  const imageRetained = category === 'image' ? keys : undefined
  const chapterRetained = category === 'chapter' ? keys : undefined

  const favoriteComics = useMemo(
    () => selectFavoriteComics(orderedComics, comicRetained),
    [orderedComics, comicRetained],
  )
  const favoriteBooks = useMemo(
    () => selectFavoriteBooks(orderedBooks, bookRetained),
    [orderedBooks, bookRetained],
  )
  const favoriteVideos = useMemo(
    () => selectFavoriteVideos(libraries, libraryVideos, videos, videoRetained),
    [libraries, libraryVideos, videos, videoRetained],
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
    [
      orderedComics,
      comics,
      comicImages,
      favoriteImageComicIds,
      imageRetained,
    ],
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
        if (block.starred) next[paragraph.id] = paragraph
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
