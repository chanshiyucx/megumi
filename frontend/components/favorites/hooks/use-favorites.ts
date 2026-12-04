import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { ParagraphFavorite } from '@/lib/remote-paragraphs'
import { useLibraryStore } from '@/store/library'
import { useParagraphsStore } from '@/store/paragraphs'
import type { ComicImageStatus, FavoriteCategory } from '@/types/library'
import {
  selectFavorites,
  type FavoriteParagraphBlock,
} from '../lib/select-favorites'

const NO_RETAINED: ReadonlySet<string> = new Set()
const NO_REMOVED: Record<string, ParagraphFavorite> = {}

export interface FavoritesLoadState {
  loading: boolean
  failed: boolean
  onRetry: () => void
}

function useFavoriteDetails(
  ids: readonly string[],
  statuses: readonly (ComicImageStatus | undefined)[],
  load: (id: string) => Promise<unknown>,
): FavoritesLoadState {
  useEffect(() => {
    for (const id of ids) void load(id)
  }, [ids, load])

  const failedIds = ids.filter((_id, index) => statuses[index] === 'failed')
  return {
    loading: statuses.some(
      (status) => !status || status === 'idle' || status === 'loading',
    ),
    failed: failedIds.length > 0,
    onRetry: () => {
      for (const id of failedIds) void load(id)
    },
  }
}

export function useFavorites(category: FavoriteCategory) {
  const source = useLibraryStore(
    useShallow((state) => ({
      libraries: state.libraries,
      comics: state.comics,
      books: state.books,
      videos: state.videos,
      libraryComics: state.libraryComics,
      libraryAuthors: state.libraryAuthors,
      authorBooks: state.authorBooks,
      libraryVideos: state.libraryVideos,
      comicImages: state.comicImages,
      favoriteImageComicIds: state.favoriteImageComicIds,
      favoriteChapterBookIds: state.favoriteChapterBookIds,
    })),
  )
  const bookChapterStatus = useLibraryStore((state) => state.bookChapterStatus)
  const getComicImages = useLibraryStore((state) => state.getComicImages)
  const getBookChapters = useLibraryStore((state) => state.getBookChapters)

  const imageStatus = useFavoriteDetails(
    source.favoriteImageComicIds,
    source.favoriteImageComicIds.map((id) => source.comicImages[id]?.status),
    getComicImages,
  )
  const chapterStatus = useFavoriteDetails(
    source.favoriteChapterBookIds,
    source.favoriteChapterBookIds.map((id) => bookChapterStatus[id]),
    getBookChapters,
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
  const favorites = useMemo(
    () => selectFavorites(source, category, keys, paragraphs, removed),
    [source, category, keys, paragraphs, removed],
  )

  // Keep items previously shown in this category available for undo.
  if (
    retained.category !== category ||
    favorites.shownKeys.some((key) => !keys.has(key))
  ) {
    setRetained({
      category,
      keys: new Set([...keys, ...favorites.shownKeys]),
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
    favorites,
    comics: source.comics,
    imageStatus,
    chapterStatus,
    paragraphStatus,
    toggleParagraphBlock,
  }
}
