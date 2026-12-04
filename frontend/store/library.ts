import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import {
  bookIdForChapterKey,
  collectFavoriteChapterBookIds,
  collectFavoriteImageComicIds,
  comicIdForImageKey,
} from '@/lib/favorites'
import { compareTitles } from '@/lib/library-queries'
import {
  fetchRemoteBookChapters,
  fetchRemoteCatalog,
  fetchRemoteComicImages,
  type RemoteBookSource,
  type RemoteCatalog,
  type RemoteComicSource,
} from '@/lib/manifest'
import { fetchRemoteTabs } from '@/lib/remote-tabs'
import type { RemoteTags } from '@/lib/remote-tags'
import {
  applyFileTags,
  bookTagTarget,
  chapterTagTarget,
  comicTagTarget,
  commitTagUpdate,
  imageTagTarget,
  readRemoteTags,
  snapshotFileTags,
  videoTagTarget,
} from '@/lib/tag-actions'
import { useParagraphsStore } from '@/store/paragraphs'
import { hydrateTabsFromRemote, useTabsStore, type Tab } from '@/store/tabs'
import { useUIStore } from '@/store/ui'
import {
  FAVORITES_LIBRARY_ID,
  type Author,
  type Book,
  type Chapter,
  type Comic,
  type ComicImage,
  type FileTags,
  type Image,
  type Library,
  type LibraryType,
  type LoadStatus,
  type Video,
} from '@/types/library'

const LIBRARY_ORDER_STORAGE_KEY = 'megumi-library-order'
const comicImageLoads = new Map<string, Promise<Image[]>>()
const bookChapterLoads = new Map<string, Promise<Chapter[]>>()
let hydrateLoad: Promise<void> | null = null
let hydrateSeq = 0
let latestTags: RemoteTags | null = null

interface ResourceLoadOptions {
  force?: boolean
}

interface CurrentResource {
  type: LibraryType
  id: string
}

interface LibraryState {
  libraries: Record<string, Library>
  comics: Record<string, Comic>
  authors: Record<string, Author>
  books: Record<string, Book>
  videos: Record<string, Video>
  libraryComics: Record<string, string[]>
  libraryAuthors: Record<string, string[]>
  authorBooks: Record<string, string[]>
  libraryVideos: Record<string, string[]>
  comicImages: Record<string, ComicImage>
  comicSources: Record<string, RemoteComicSource>
  bookSources: Record<string, RemoteBookSource>
  bookChapterStatus: Record<string, LoadStatus>
  bookRefreshTokens: Record<string, number>
  // Items with at least one starred page / chapter, for the favorites view.
  favoriteImageComicIds: string[]
  favoriteChapterBookIds: string[]
  loadStatus: LoadStatus
  loadError?: string
  hydrate: () => Promise<void>
  refreshCurrentResource: () => Promise<void>
  reorderLibrary: (orderedIds: string[]) => void
  getComicImages: (
    comicId: string,
    options?: ResourceLoadOptions,
  ) => Promise<Image[]>
  getBookChapters: (
    bookId: string,
    options?: ResourceLoadOptions,
  ) => Promise<Book['chapters']>
  updateBookTags: (bookId: string, tags: FileTags) => Promise<void>
  updateComicTags: (comicId: string, tags: FileTags) => Promise<void>
  updateVideoTags: (videoId: string, tags: FileTags) => Promise<void>
  updateComicImageTags: (
    comicId: string,
    imageKey: string,
    tags: FileTags,
  ) => Promise<void>
  updateBookChapterTags: (
    bookId: string,
    lineIndex: number,
    tags: FileTags,
  ) => Promise<void>
}

function readStoredLibraryOrder() {
  if (typeof window === 'undefined') return []

  try {
    const raw = localStorage.getItem(LIBRARY_ORDER_STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : []
  } catch (error) {
    console.error('Failed to read library order:', error)
    return []
  }
}

function writeStoredLibraryOrder(orderedIds: string[]) {
  if (typeof window === 'undefined') return

  try {
    localStorage.setItem(LIBRARY_ORDER_STORAGE_KEY, JSON.stringify(orderedIds))
  } catch (error) {
    console.error('Failed to save library order:', error)
  }
}

function normalizeLibraryOrder(
  libraries: Record<string, Library>,
  preferredOrder: string[],
) {
  const seen = new Set<string>()
  const orderedIds = preferredOrder.filter((id) => {
    if (!libraries[id] || seen.has(id)) return false
    seen.add(id)
    return true
  })
  const remainingIds = Object.values(libraries)
    .filter((library) => !seen.has(library.id))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((library) => library.id)

  return [...orderedIds, ...remainingIds]
}

function applyLibraryOrder(
  libraries: Record<string, Library>,
  preferredOrder: string[],
) {
  const orderedIds = normalizeLibraryOrder(libraries, preferredOrder)
  orderedIds.forEach((id, index) => {
    libraries[id].sortOrder = index
  })
  return orderedIds
}

function applyRemoteImageTags(images: Image[], catalog: RemoteCatalog) {
  for (const image of images) {
    const tags = readRemoteTags(catalog.tags, imageTagTarget(image.path))
    image.starred = Boolean(tags.starred)
  }
}

function applyRemoteChapterTags(book: Book, catalog: RemoteCatalog) {
  for (const chapter of book.chapters) {
    const tags = readRemoteTags(catalog.tags, chapterTagTarget(book, chapter))
    chapter.starred = Boolean(tags.starred)
  }
}

/** Items by id, plus their ids grouped by `groupOf` and sorted by `titleOf`. */
function indexItems<T extends { id: string }>(
  items: T[],
  groupOf: (item: T) => string,
  titleOf: (item: T) => string,
) {
  const byId: Record<string, T> = {}
  const groups: Record<string, string[]> = {}
  for (const item of items) {
    byId[item.id] = item
    ;(groups[groupOf(item)] ??= []).push(item.id)
  }
  for (const ids of Object.values(groups)) {
    ids.sort((a, b) => compareTitles(titleOf(byId[a]), titleOf(byId[b])))
  }
  return { byId, groups }
}

function buildMaps(
  catalog: RemoteCatalog,
  previous: LibraryState,
  invalidateDetails: boolean,
) {
  const libraries: Record<string, Library> = {}
  for (const library of catalog.libraries) libraries[library.id] = library

  const comicIndex = indexItems(
    catalog.comics,
    (comic) => comic.libraryId,
    (comic) => comic.title,
  )
  const authorIndex = indexItems(
    catalog.authors,
    (author) => author.libraryId,
    (author) => author.name,
  )
  // Loaded chapters survive a refresh, with their tags re-read.
  for (const book of catalog.books) {
    const previousBook = previous.books[book.id]
    if (!previousBook?.chapters.length) continue
    book.chapters = previousBook.chapters.map((chapter) => ({ ...chapter }))
    applyRemoteChapterTags(book, catalog)
  }
  const bookIndex = indexItems(
    catalog.books,
    (book) => book.authorId,
    (book) => book.title,
  )
  const videoIndex = indexItems(
    catalog.videos,
    (video) => video.libraryId,
    (video) => video.title,
  )
  const comics = comicIndex.byId
  const books = bookIndex.byId

  const comicImages: Record<string, ComicImage> = {}
  for (const comic of catalog.comics) {
    const comicId = comic.id
    const previousImages = previous.comicImages[comicId]
    if (previousImages) {
      const preservedImages = {
        ...previousImages,
        images: previousImages.images.map((image) => ({ ...image })),
      }
      applyRemoteImageTags(preservedImages.images, catalog)
      if (invalidateDetails) {
        preservedImages.status = 'idle'
        delete preservedImages.error
      }
      comicImages[comicId] = preservedImages
      continue
    }
    comicImages[comicId] = {
      comicId,
      status: 'idle',
      images: [],
    }
  }

  const bookChapterStatus: Record<string, LoadStatus> = {}
  for (const book of catalog.books) {
    const previousStatus = previous.bookChapterStatus[book.id] ?? 'idle'
    bookChapterStatus[book.id] =
      invalidateDetails && previousStatus !== 'idle' ? 'idle' : previousStatus
  }

  return {
    libraries,
    comics,
    authors: authorIndex.byId,
    books,
    videos: videoIndex.byId,
    libraryComics: comicIndex.groups,
    libraryAuthors: authorIndex.groups,
    authorBooks: bookIndex.groups,
    libraryVideos: videoIndex.groups,
    comicImages,
    comicSources: catalog.comicSources,
    bookSources: catalog.bookSources,
    bookChapterStatus,
    favoriteImageComicIds: collectFavoriteImageComicIds(catalog.tags, comics),
    favoriteChapterBookIds: collectFavoriteChapterBookIds(catalog.tags, books),
  }
}

function resolveTabForCatalog(
  tabId: string,
  comics: Record<string, Comic>,
  books: Record<string, Book>,
  videos: Record<string, Video>,
): Tab | undefined {
  const comic = comics[tabId]
  if (comic) return { type: 'comic', id: comic.id, title: comic.title }

  const book = books[tabId]
  if (book) return { type: 'book', id: book.id, title: book.title }

  const video = videos[tabId]
  if (video) return { type: 'video', id: video.id, title: video.title }

  return undefined
}

function resolveCurrentResource(state: LibraryState): CurrentResource | null {
  const { activeTab, tabs } = useTabsStore.getState()
  const active = tabs.find((tab) => tab.id === activeTab)
  if (active) return { type: active.type, id: active.id }

  const ui = useUIStore.getState()
  const selectedLibraryId = ui.selectedLibraryId
  if (!selectedLibraryId) return null

  if (selectedLibraryId === FAVORITES_LIBRARY_ID) {
    const { category, comicId, imageKey, bookId, chapterKey, videoId } =
      ui.favoritesNav
    if (category === 'comic' && comicId) return { type: 'comic', id: comicId }
    if (category === 'image' && imageKey) {
      const id = comicIdForImageKey(imageKey, state.comics)
      return id ? { type: 'comic', id } : null
    }
    if (category === 'book' && bookId) return { type: 'book', id: bookId }
    if (category === 'chapter' && chapterKey) {
      return { type: 'book', id: bookIdForChapterKey(chapterKey) }
    }
    if (category === 'paragraph' && ui.favoritesNav.paragraphId) {
      const paragraph =
        useParagraphsStore.getState().paragraphs[ui.favoritesNav.paragraphId]
      const book = paragraph
        ? Object.values(state.books).find(
            (item) => item.title === paragraph.bookTitle,
          )
        : undefined
      return book ? { type: 'book', id: book.id } : null
    }
    if (category === 'video' && videoId) return { type: 'video', id: videoId }
    return null
  }

  const library = state.libraries[selectedLibraryId]
  const navStatus = ui.navStatus[selectedLibraryId]
  if (!library || !navStatus) return null

  if (library.type === 'comic' && navStatus.comicId) {
    return { type: library.type, id: navStatus.comicId }
  }
  if (library.type === 'book' && navStatus.bookId) {
    return { type: library.type, id: navStatus.bookId }
  }
  if (library.type === 'video' && navStatus.videoId) {
    return { type: library.type, id: navStatus.videoId }
  }

  return null
}

const TAG_TARGETS = {
  comics: comicTagTarget,
  books: bookTagTarget,
  videos: videoTagTarget,
}

// Optimistic tag write for a comic, book or video, rolled back on failure.
async function updateItemTags(
  collection: keyof typeof TAG_TARGETS,
  id: string,
  tags: FileTags,
) {
  const previous = useLibraryStore.getState()[collection][id]
  if (!previous) return
  const write = (next: FileTags) => () => {
    useLibraryStore.setState((state) => {
      const item = state[collection][id]
      if (item) applyFileTags(item, next)
    })
  }

  await commitTagUpdate({
    target: TAG_TARGETS[collection](previous),
    tags,
    latestTags,
    apply: write(tags),
    rollback: write(snapshotFileTags(previous)),
    errorMessage: `Failed to update ${collection} tags for ${id}:`,
  })
}

export const useLibraryStore = create<LibraryState>()(
  immer((set, get) => ({
    libraries: {},
    comics: {},
    authors: {},
    books: {},
    videos: {},
    libraryComics: {},
    libraryAuthors: {},
    authorBooks: {},
    libraryVideos: {},
    comicImages: {},
    comicSources: {},
    bookSources: {},
    bookChapterStatus: {},
    bookRefreshTokens: {},
    favoriteImageComicIds: [],
    favoriteChapterBookIds: [],
    loadStatus: 'idle',

    hydrate: async () => {
      if (hydrateLoad) return hydrateLoad
      const wasReady = get().loadStatus === 'ready'
      const seq = ++hydrateSeq

      hydrateLoad = (async () => {
        set((state) => {
          if (!wasReady) {
            state.loadStatus = 'loading'
            delete state.loadError
          }
        })
        try {
          const [catalog, remoteTabs] = await Promise.all([
            fetchRemoteCatalog({
              allowEmptyTagsFallback: !wasReady,
            }),
            fetchRemoteTabs().catch((error) => {
              console.error('Failed to fetch tabs:', error)
              return null
            }),
          ])
          if (seq !== hydrateSeq) return
          latestTags = catalog.tags
          const maps = buildMaps(catalog, get(), wasReady)
          const orderedLibraryIds = applyLibraryOrder(
            maps.libraries,
            readStoredLibraryOrder(),
          )
          set((state) => {
            Object.assign(state, maps)
            state.loadStatus = 'ready'
          })

          const ui = useUIStore.getState()
          if (
            ui.selectedLibraryId !== FAVORITES_LIBRARY_ID &&
            (!ui.selectedLibraryId || !maps.libraries[ui.selectedLibraryId])
          ) {
            ui.setSelectedLibraryId(orderedLibraryIds[0] ?? null)
          }
          if (remoteTabs) {
            hydrateTabsFromRemote(remoteTabs, (tabId) =>
              resolveTabForCatalog(tabId, maps.comics, maps.books, maps.videos),
            )
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.error('Failed to fetch manifest:', error)
          if (wasReady) return
          if (seq !== hydrateSeq) return
          set((state) => {
            state.loadStatus = 'failed'
            state.loadError = message
          })
        } finally {
          hydrateLoad = null
        }
      })()

      return hydrateLoad
    },

    refreshCurrentResource: async () => {
      await get().hydrate()
      const target = resolveCurrentResource(get())
      if (!target) return

      const state = get()
      if (target.type === 'comic') {
        if (!state.comics[target.id]) return
        await get().getComicImages(target.id, { force: true })
        return
      }

      if (target.type === 'video') return

      if (!state.books[target.id]) return
      set((state) => {
        state.bookRefreshTokens[target.id] =
          (state.bookRefreshTokens[target.id] ?? 0) + 1
      })
    },

    reorderLibrary: (orderedIds) => {
      const nextOrder = normalizeLibraryOrder(get().libraries, orderedIds)
      set((state) => {
        applyLibraryOrder(state.libraries, nextOrder)
      })
      writeStoredLibraryOrder(nextOrder)
    },
    getBookChapters: async (
      bookId,
      { force = false }: ResourceLoadOptions = {},
    ) => {
      const book = get().books[bookId]
      const source = get().bookSources[bookId]
      if (!book || !source) return []
      const status = get().bookChapterStatus[bookId] ?? 'idle'
      if (!force && status === 'ready') return book.chapters
      const existingLoad = bookChapterLoads.get(bookId)
      if (existingLoad) return existingLoad

      set((state) => {
        state.bookChapterStatus[bookId] = 'loading'
      })

      const load = (async () => {
        try {
          const chapters = await fetchRemoteBookChapters(source, {
            tags: latestTags ?? undefined,
          })
          set((state) => {
            const book = state.books[bookId]
            if (!book) return
            book.chapters = chapters
            state.bookChapterStatus[bookId] = 'ready'
          })
          return chapters
        } catch (error) {
          console.error(`Failed to fetch book chapters for ${bookId}:`, error)
          set((state) => {
            state.bookChapterStatus[bookId] = 'failed'
          })
          return []
        } finally {
          bookChapterLoads.delete(bookId)
        }
      })()

      bookChapterLoads.set(bookId, load)
      return load
    },
    updateBookTags: (bookId, tags) => updateItemTags('books', bookId, tags),
    updateComicTags: (comicId, tags) => updateItemTags('comics', comicId, tags),
    updateVideoTags: (videoId, tags) => updateItemTags('videos', videoId, tags),
    updateComicImageTags: async (comicId, imageKey, tags) => {
      const previous = get().comicImages[comicId]?.images.find(
        (image) => image.path === imageKey,
      )
      if (!previous) return
      const rollback = snapshotFileTags(previous)

      await commitTagUpdate({
        target: imageTagTarget(imageKey),
        tags,
        latestTags,
        apply: () =>
          set((state) => {
            const image = state.comicImages[comicId]?.images.find(
              (item) => item.path === imageKey,
            )
            if (image) applyFileTags(image, tags)
            if (
              tags.starred &&
              !state.favoriteImageComicIds.includes(comicId)
            ) {
              state.favoriteImageComicIds.push(comicId)
            }
          }),
        rollback: () =>
          set((state) => {
            const image = state.comicImages[comicId]?.images.find(
              (item) => item.path === imageKey,
            )
            if (image) applyFileTags(image, rollback)
          }),
        errorMessage: `Failed to update image tags for ${imageKey}:`,
      })
    },
    updateBookChapterTags: async (bookId, lineIndex, tags) => {
      const book = get().books[bookId]
      const previous = book?.chapters.find(
        (chapter) => chapter.lineIndex === lineIndex,
      )
      if (!book || !previous) return
      const rollback = snapshotFileTags(previous)

      await commitTagUpdate({
        target: chapterTagTarget(book, previous),
        tags,
        latestTags,
        apply: () =>
          set((state) => {
            const chapter = state.books[bookId]?.chapters.find(
              (item) => item.lineIndex === lineIndex,
            )
            if (chapter) applyFileTags(chapter, tags)
            if (
              tags.starred &&
              !state.favoriteChapterBookIds.includes(bookId)
            ) {
              state.favoriteChapterBookIds.push(bookId)
            }
          }),
        rollback: () =>
          set((state) => {
            const chapter = state.books[bookId]?.chapters.find(
              (item) => item.lineIndex === lineIndex,
            )
            if (chapter) applyFileTags(chapter, rollback)
          }),
        errorMessage: `Failed to update chapter tags for ${bookId}:${lineIndex}:`,
      })
    },

    getComicImages: async (
      comicId,
      { force = false }: ResourceLoadOptions = {},
    ) => {
      const item = get().comicImages[comicId]
      const source = get().comicSources[comicId]
      if (!item || !source) return []
      if (!force && (item.status === 'ready' || item.status === 'empty')) {
        return item.images
      }
      const existingLoad = comicImageLoads.get(comicId)
      if (existingLoad) return existingLoad

      set((state) => {
        const current = state.comicImages[comicId]
        if (!current) return
        current.status = 'loading'
        delete current.error
      })

      const load = (async () => {
        try {
          const images = await fetchRemoteComicImages(source, {
            tags: latestTags ?? undefined,
          })
          set((state) => {
            const current = state.comicImages[comicId]
            if (!current) return
            current.status = images.length ? 'ready' : 'empty'
            current.images = images
          })
          return images
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.error(`Failed to fetch comic manifest for ${comicId}:`, error)
          set((state) => {
            const current = state.comicImages[comicId]
            if (!current) return
            current.status = 'failed'
            current.error = message
          })
          return []
        } finally {
          comicImageLoads.delete(comicId)
        }
      })()

      comicImageLoads.set(comicId, load)
      return load
    },
  })),
)
