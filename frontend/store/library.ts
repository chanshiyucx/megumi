import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { getOwn } from '@/lib/api'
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
import {
  chapterTagId,
  type RemoteTags,
  type TagTarget,
} from '@/lib/remote-tags'
import {
  applyFileTags,
  commitTagUpdate,
  readRemoteTags,
  snapshotPatchedTags,
} from '@/lib/tag-actions'
import { useParagraphsStore } from '@/store/paragraphs'
import {
  getTabWriteSeq,
  hydrateTabsFromRemote,
  useTabsStore,
  type Tab,
} from '@/store/tabs'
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
const comicImageSeq = new Map<string, number>()
const bookChapterSeq = new Map<string, number>()
let hydrateLoad: Promise<boolean> | null = null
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
  hydrate: () => Promise<boolean>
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

export function normalizeLibraryOrder(
  libraries: Record<string, Library>,
  preferredOrder: readonly string[],
) {
  const seen = new Set<string>()
  const orderedIds = preferredOrder.filter((id) => {
    if (!Object.hasOwn(libraries, id) || seen.has(id)) return false
    seen.add(id)
    return true
  })
  const remainingIds = Object.values(libraries)
    .filter((library) => !seen.has(library.id))
    .toSorted((a, b) => a.sortOrder - b.sortOrder)
    .map((library) => library.id)

  return [...orderedIds, ...remainingIds]
}

function applyLibraryOrder(
  libraries: Record<string, Library>,
  preferredOrder: readonly string[],
) {
  const orderedIds = normalizeLibraryOrder(libraries, preferredOrder)
  orderedIds.forEach((id, index) => {
    libraries[id].sortOrder = index
  })
  return orderedIds
}

function syncFavoriteId(ids: string[], id: string, hasStarred: boolean) {
  const index = ids.indexOf(id)
  if (hasStarred && index === -1) ids.push(id)
  else if (!hasStarred && index !== -1) ids.splice(index, 1)
}

/** Items by id, plus their ids grouped by `groupOf` and sorted by `titleOf`. */
export function indexItems<T extends { id: string }>(
  items: readonly T[],
  groupOf: (item: T) => string,
  titleOf: (item: T) => string,
) {
  const byId: Record<string, T> = {}
  const groups: Record<string, string[]> = {}
  for (const item of items) {
    byId[item.id] = item
    const groupKey = groupOf(item)
    const bucket = getOwn(groups, groupKey)
    if (bucket) bucket.push(item.id)
    else groups[groupKey] = [item.id]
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
    const previousBook = getOwn(previous.books, book.id)
    if (!previousBook?.chapters.length) continue
    book.chapters = previousBook.chapters.map((chapter) => ({
      ...chapter,
      starred: Boolean(
        readRemoteTags(catalog.tags, {
          targetType: 'chapter',
          targetId: chapterTagId(book.title, chapter.title),
        }).starred,
      ),
    }))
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
    const previousImages = getOwn(previous.comicImages, comic.id)
    if (previousImages) {
      const preservedImages: ComicImage = {
        ...previousImages,
        images: previousImages.images.map((image) => ({
          ...image,
          starred: Boolean(
            readRemoteTags(catalog.tags, {
              targetType: 'image',
              targetId: image.path,
            }).starred,
          ),
        })),
      }
      if (invalidateDetails) {
        preservedImages.status = 'idle'
        delete preservedImages.error
      }
      comicImages[comic.id] = preservedImages
      continue
    }
    comicImages[comic.id] = { status: 'idle', images: [] }
  }

  const bookChapterStatus: Record<string, LoadStatus> = {}
  for (const book of catalog.books) {
    const previousStatus = getOwn(previous.bookChapterStatus, book.id) ?? 'idle'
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

export function resolveTabForCatalog(
  tabId: string,
  comics: Record<string, Comic>,
  books: Record<string, Book>,
  videos: Record<string, Video>,
): Tab | undefined {
  const comic = getOwn(comics, tabId)
  if (comic) return { type: 'comic', id: comic.id, title: comic.title }

  const book = getOwn(books, tabId)
  if (book) return { type: 'book', id: book.id, title: book.title }

  const video = getOwn(videos, tabId)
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
    const {
      category,
      comicId,
      imageKey,
      bookId,
      chapterKey,
      paragraphId,
      videoId,
    } = ui.favoritesNav
    if (category === 'comic' && comicId) return { type: 'comic', id: comicId }
    if (category === 'image' && imageKey) {
      const id = comicIdForImageKey(imageKey, state.comics)
      return id ? { type: 'comic', id } : null
    }
    if (category === 'book' && bookId) return { type: 'book', id: bookId }
    if (category === 'chapter' && chapterKey) {
      const id = bookIdForChapterKey(chapterKey)
      return id ? { type: 'book', id } : null
    }
    if (category === 'paragraph' && paragraphId) {
      const paragraph = getOwn(
        useParagraphsStore.getState().paragraphs,
        paragraphId,
      )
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

  const library = getOwn(state.libraries, selectedLibraryId)
  const navStatus = getOwn(ui.navStatus, selectedLibraryId)
  if (!library || !navStatus) return null

  const id =
    library.type === 'comic'
      ? navStatus.comicId
      : library.type === 'book'
        ? navStatus.bookId
        : navStatus.videoId
  return id ? { type: library.type, id } : null
}

const ITEM_TARGET_TYPE = {
  comics: 'comic',
  books: 'book',
  videos: 'video',
} as const

// Optimistic tag write for a comic, book or video, rolled back on failure.
async function updateItemTags(
  collection: keyof typeof ITEM_TARGET_TYPE,
  id: string,
  tags: FileTags,
) {
  const bucket = useLibraryStore.getState()[collection]
  const previous = Object.hasOwn(bucket, id) ? bucket[id] : undefined
  if (!previous) return
  const rollbackSnapshot = snapshotPatchedTags(previous, tags)
  const write = (next: FileTags) => {
    useLibraryStore.setState((state) => {
      const items = state[collection]
      const item = Object.hasOwn(items, id) ? items[id] : undefined
      if (item) applyFileTags(item, next)
    })
  }

  await commitTagUpdate({
    target: {
      targetType: ITEM_TARGET_TYPE[collection],
      targetId: previous.title,
    },
    tags,
    getLatestTags: () => latestTags,
    apply: write,
    rollback: write,
    rollbackSnapshot,
    errorMessage: `Failed to update ${collection} tags for ${id}:`,
  })
}

export const useLibraryStore = create<LibraryState>()(
  immer((set, get) => {
    const updateNestedTags = async <T extends { starred: boolean }>({
      target,
      tags,
      previous,
      mutate,
      errorMessage,
    }: {
      target: TagTarget
      tags: FileTags
      previous: T
      mutate: (state: LibraryState, next: FileTags) => void
      errorMessage: string
    }) => {
      const rollbackSnapshot = snapshotPatchedTags(previous, tags)
      await commitTagUpdate({
        target,
        tags,
        getLatestTags: () => latestTags,
        apply: (next) => set((state) => mutate(state, next)),
        rollback: (next) => set((state) => mutate(state, next)),
        rollbackSnapshot,
        errorMessage,
      })
    }

    return {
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
        const tabWriteSeq = getTabWriteSeq()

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
              (!ui.selectedLibraryId ||
                !Object.hasOwn(maps.libraries, ui.selectedLibraryId))
            ) {
              ui.setSelectedLibraryId(orderedLibraryIds[0] ?? null)
            }
            if (remoteTabs) {
              hydrateTabsFromRemote(
                remoteTabs,
                (tabId) =>
                  resolveTabForCatalog(
                    tabId,
                    maps.comics,
                    maps.books,
                    maps.videos,
                  ),
                tabWriteSeq,
              )
            }
            return true
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error)
            console.error('Failed to fetch manifest:', error)
            if (wasReady) return false
            set((state) => {
              state.loadStatus = 'failed'
              state.loadError = message
            })
            return false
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
          if (!getOwn(state.comics, target.id)) return
          await get().getComicImages(target.id, { force: true })
          return
        }

        if (target.type === 'video') return

        if (!getOwn(state.books, target.id)) return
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
        const book = getOwn(get().books, bookId)
        const source = getOwn(get().bookSources, bookId)
        if (!book || !source) return []
        const status = getOwn(get().bookChapterStatus, bookId) ?? 'idle'
        if (!force && status === 'ready') return book.chapters
        const existingLoad = !force ? bookChapterLoads.get(bookId) : undefined
        if (existingLoad) return existingLoad

        const seq = (bookChapterSeq.get(bookId) ?? 0) + 1
        bookChapterSeq.set(bookId, seq)
        set((state) => {
          state.bookChapterStatus[bookId] = 'loading'
        })

        const load = (async () => {
          try {
            const chapters = await fetchRemoteBookChapters(source, {
              tags: latestTags ?? undefined,
            })
            // Ignore stale results if a newer forced load superseded this one.
            if (bookChapterSeq.get(bookId) !== seq) return chapters
            set((state) => {
              const target = getOwn(state.books, bookId)
              if (!target) return
              target.chapters = latestTags
                ? chapters.map((chapter) => ({
                    ...chapter,
                    starred: Boolean(
                      readRemoteTags(latestTags!, {
                        targetType: 'chapter',
                        targetId: chapterTagId(target.title, chapter.title),
                      }).starred,
                    ),
                  }))
                : chapters
              state.bookChapterStatus[bookId] = 'ready'
            })
            return chapters
          } catch (error) {
            console.error(`Failed to fetch book chapters for ${bookId}:`, error)
            if (bookChapterSeq.get(bookId) === seq) {
              set((state) => {
                state.bookChapterStatus[bookId] = 'failed'
              })
            }
            return []
          } finally {
            if (bookChapterSeq.get(bookId) === seq) {
              bookChapterLoads.delete(bookId)
            }
          }
        })()

        bookChapterLoads.set(bookId, load)
        return load
      },

      updateBookTags: (bookId, tags) => updateItemTags('books', bookId, tags),
      updateComicTags: (comicId, tags) =>
        updateItemTags('comics', comicId, tags),
      updateVideoTags: (videoId, tags) =>
        updateItemTags('videos', videoId, tags),

      updateComicImageTags: async (comicId, imageKey, tags) => {
        const previous = getOwn(get().comicImages, comicId)?.images.find(
          (image) => image.path === imageKey,
        )
        if (!previous) return
        await updateNestedTags({
          target: { targetType: 'image', targetId: imageKey },
          tags,
          previous,
          mutate: (state, next) => {
            const entry = getOwn(state.comicImages, comicId)
            if (!entry) return
            const image = entry.images.find((item) => item.path === imageKey)
            if (image) applyFileTags(image, next)
            const hasStarred = entry.images.some((item) => item.starred)
            // Only remove while the detail list is known-fresh ('ready');
            // during a refresh, another page may still be starred remotely.
            if (hasStarred || entry.status === 'ready') {
              syncFavoriteId(state.favoriteImageComicIds, comicId, hasStarred)
            }
          },
          errorMessage: `Failed to update image tags for ${imageKey}:`,
        })
      },

      updateBookChapterTags: async (bookId, lineIndex, tags) => {
        const book = getOwn(get().books, bookId)
        const previous = book?.chapters.find(
          (chapter) => chapter.lineIndex === lineIndex,
        )
        if (!book || !previous) return
        await updateNestedTags({
          target: {
            targetType: 'chapter',
            targetId: chapterTagId(book.title, previous.title),
          },
          tags,
          previous,
          mutate: (state, next) => {
            const chapters = getOwn(state.books, bookId)?.chapters
            if (!chapters) return
            const chapter = chapters.find(
              (item) => item.lineIndex === lineIndex,
            )
            if (chapter) applyFileTags(chapter, next)
            const hasStarred = chapters.some((item) => item.starred)
            if (
              hasStarred ||
              getOwn(state.bookChapterStatus, bookId) === 'ready'
            ) {
              syncFavoriteId(state.favoriteChapterBookIds, bookId, hasStarred)
            }
          },
          errorMessage: `Failed to update chapter tags for ${bookId}:${lineIndex}:`,
        })
      },

      getComicImages: async (
        comicId,
        { force = false }: ResourceLoadOptions = {},
      ) => {
        const item = getOwn(get().comicImages, comicId)
        const source = getOwn(get().comicSources, comicId)
        if (!item || !source) return []
        if (!force && (item.status === 'ready' || item.status === 'empty')) {
          return item.images
        }
        const existingLoad = !force ? comicImageLoads.get(comicId) : undefined
        if (existingLoad) return existingLoad

        const seq = (comicImageSeq.get(comicId) ?? 0) + 1
        comicImageSeq.set(comicId, seq)
        set((state) => {
          const current = getOwn(state.comicImages, comicId)
          if (!current) return
          current.status = 'loading'
          delete current.error
        })

        const load = (async () => {
          try {
            const images = await fetchRemoteComicImages(source, {
              tags: latestTags ?? undefined,
            })
            if (comicImageSeq.get(comicId) !== seq) return images
            set((state) => {
              const current = getOwn(state.comicImages, comicId)
              if (!current) return
              current.status = images.length ? 'ready' : 'empty'
              current.images = latestTags
                ? images.map((image) => ({
                    ...image,
                    starred: Boolean(
                      readRemoteTags(latestTags!, {
                        targetType: 'image',
                        targetId: image.path,
                      }).starred,
                    ),
                  }))
                : images
            })
            return images
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error)
            console.error(
              `Failed to fetch comic manifest for ${comicId}:`,
              error,
            )
            if (comicImageSeq.get(comicId) === seq) {
              set((state) => {
                const current = getOwn(state.comicImages, comicId)
                if (!current) return
                current.status = 'failed'
                current.error = message
              })
            }
            return []
          } finally {
            if (comicImageSeq.get(comicId) === seq) {
              comicImageLoads.delete(comicId)
            }
          }
        })()

        comicImageLoads.set(comicId, load)
        return load
      },
    }
  }),
)
