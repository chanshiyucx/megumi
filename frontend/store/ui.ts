import { create } from 'zustand'
import {
  createJSONStorage,
  persist,
  subscribeWithSelector,
} from 'zustand/middleware'
import { isPlainObject } from '@/lib/api'
import type {
  ComicLibrarySortMode,
  FavoriteCategory,
  FavoritesNavStatus,
  LibraryNavStatus,
} from '@/types/library'

export type ThemeMode = 'light' | 'dark'
export type ComicLibraryViewMode = 'grid' | 'scroll'

interface UIState {
  isSidebarCollapsed: boolean
  isMiddleCollapsed: boolean
  isImmersive: boolean
  theme: ThemeMode
  comicLibraryViewMode: ComicLibraryViewMode
  comicLibrarySortMode: ComicLibrarySortMode
  selectedLibraryId: string | null
  navStatus: Record<string, LibraryNavStatus>
  favoritesNav: FavoritesNavStatus
  toggleSidebar: () => void
  toggleMiddle: () => void
  setSidebarCollapsed: (value: boolean) => void
  setMiddleCollapsed: (value: boolean) => void
  toggleImmersive: () => void
  setTheme: (theme: ThemeMode) => void
  setComicLibraryViewMode: (viewMode: ComicLibraryViewMode) => void
  setComicLibrarySortMode: (sortMode: ComicLibrarySortMode) => void
  setSelectedLibraryId: (id: string | null) => void
  setNavStatus: (libraryId: string, status: LibraryNavStatus) => void
  setFavoritesNav: (status: Partial<FavoritesNavStatus>) => void
}

type PersistedUIState = Pick<
  UIState,
  | 'isSidebarCollapsed'
  | 'isMiddleCollapsed'
  | 'isImmersive'
  | 'theme'
  | 'comicLibraryViewMode'
  | 'comicLibrarySortMode'
  | 'selectedLibraryId'
  | 'navStatus'
  | 'favoritesNav'
>

const FAVORITE_CATEGORIES: readonly FavoriteCategory[] = [
  'comic',
  'image',
  'book',
  'chapter',
  'paragraph',
  'video',
]

const THEME_COLORS: Record<ThemeMode, string> = {
  light: '#faf3eb',
  dark: '#232136',
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export const sanitizeThemeMode = (theme: unknown): ThemeMode =>
  theme === 'dark' ? 'dark' : 'light'

export const sanitizeComicLibraryViewMode = (
  viewMode: unknown,
): ComicLibraryViewMode => (viewMode === 'scroll' ? 'scroll' : 'grid')

export const sanitizeComicLibrarySortMode = (
  sortMode: unknown,
): ComicLibrarySortMode => {
  if (sortMode === 'created-desc' || sortMode === 'title') return sortMode
  return 'created-asc'
}

export const sanitizeFavoritesNav = (value: unknown): FavoritesNavStatus => {
  const status = isPlainObject(value) ? value : {}
  const result: FavoritesNavStatus = {
    category: FAVORITE_CATEGORIES.includes(status.category as FavoriteCategory)
      ? (status.category as FavoriteCategory)
      : 'comic',
  }
  const comicId = optionalString(status.comicId)
  const imageKey = optionalString(status.imageKey)
  const bookId = optionalString(status.bookId)
  const chapterKey = optionalString(status.chapterKey)
  const paragraphId = optionalString(status.paragraphId)
  const videoId = optionalString(status.videoId)
  if (comicId !== undefined) result.comicId = comicId
  if (imageKey !== undefined) result.imageKey = imageKey
  if (bookId !== undefined) result.bookId = bookId
  if (chapterKey !== undefined) result.chapterKey = chapterKey
  if (paragraphId !== undefined) result.paragraphId = paragraphId
  if (videoId !== undefined) result.videoId = videoId
  return result
}

function sanitizeNavStatus(
  value: unknown,
  fallback: Record<string, LibraryNavStatus>,
): Record<string, LibraryNavStatus> {
  if (!isPlainObject(value)) return fallback
  const result: Record<string, LibraryNavStatus> = {}
  for (const [libraryId, raw] of Object.entries(value)) {
    if (!isPlainObject(raw)) continue
    const entry: LibraryNavStatus = {}
    const comicId = optionalString(raw.comicId)
    const authorId = optionalString(raw.authorId)
    const bookId = optionalString(raw.bookId)
    const videoId = optionalString(raw.videoId)
    if (comicId !== undefined) entry.comicId = comicId
    if (authorId !== undefined) entry.authorId = authorId
    if (bookId !== undefined) entry.bookId = bookId
    if (videoId !== undefined) entry.videoId = videoId
    result[libraryId] = entry
  }
  return result
}

export function mergePersistedUI(
  persisted: unknown,
  current: UIState,
): UIState {
  if (!isPlainObject(persisted)) return current
  const state = persisted as Partial<PersistedUIState>
  return {
    ...current,
    isSidebarCollapsed:
      typeof state.isSidebarCollapsed === 'boolean'
        ? state.isSidebarCollapsed
        : current.isSidebarCollapsed,
    isMiddleCollapsed:
      typeof state.isMiddleCollapsed === 'boolean'
        ? state.isMiddleCollapsed
        : current.isMiddleCollapsed,
    isImmersive:
      typeof state.isImmersive === 'boolean'
        ? state.isImmersive
        : current.isImmersive,
    theme:
      state.theme !== undefined
        ? sanitizeThemeMode(state.theme)
        : current.theme,
    comicLibraryViewMode:
      state.comicLibraryViewMode !== undefined
        ? sanitizeComicLibraryViewMode(state.comicLibraryViewMode)
        : current.comicLibraryViewMode,
    comicLibrarySortMode:
      state.comicLibrarySortMode !== undefined
        ? sanitizeComicLibrarySortMode(state.comicLibrarySortMode)
        : current.comicLibrarySortMode,
    selectedLibraryId:
      typeof state.selectedLibraryId === 'string' ||
      state.selectedLibraryId === null
        ? state.selectedLibraryId
        : current.selectedLibraryId,
    navStatus: sanitizeNavStatus(state.navStatus, current.navStatus),
    favoritesNav:
      state.favoritesNav !== undefined
        ? sanitizeFavoritesNav(state.favoritesNav)
        : current.favoritesNav,
  }
}

const applyTheme = (theme: ThemeMode) => {
  if (typeof window === 'undefined') return
  const mode = sanitizeThemeMode(theme)
  document.documentElement.setAttribute('data-theme', mode)
  const color = THEME_COLORS[mode]
  // Per the HTML standard, browsers pick the first matching <meta name="theme-color">
  // in tree order, so update all existing theme-color tags (including media-scoped
  // SSR ones) rather than appending a lower-precedence tag at the end of <head>.
  const metas = document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  )
  if (metas.length) {
    for (const meta of metas) meta.content = color
    return
  }
  const meta = document.createElement('meta')
  meta.name = 'theme-color'
  meta.content = color
  document.head.appendChild(meta)
}

let cleanupThemeSync: (() => void) | null = null

export function initializeThemeSync() {
  if (typeof window === 'undefined') return () => {}
  if (cleanupThemeSync) return cleanupThemeSync

  const currentTheme = useUIStore.getState().theme
  const sanitizedTheme = sanitizeThemeMode(currentTheme)
  if (currentTheme !== sanitizedTheme) {
    useUIStore.setState({ theme: sanitizedTheme })
  }
  applyTheme(sanitizedTheme)

  const unsubscribeTheme = useUIStore.subscribe(
    (state) => state.theme,
    applyTheme,
  )

  cleanupThemeSync = () => {
    unsubscribeTheme()
    cleanupThemeSync = null
  }

  return cleanupThemeSync
}

export const useUIStore = create<UIState>()(
  subscribeWithSelector(
    persist(
      (set) => ({
        isSidebarCollapsed: false,
        isMiddleCollapsed: false,
        isImmersive: false,
        theme: 'light',
        comicLibraryViewMode: 'grid',
        comicLibrarySortMode: 'created-asc',
        selectedLibraryId: null,
        navStatus: {},
        favoritesNav: { category: 'comic' },
        toggleSidebar: () =>
          set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
        toggleMiddle: () =>
          set((state) => ({ isMiddleCollapsed: !state.isMiddleCollapsed })),
        setSidebarCollapsed: (value) => set({ isSidebarCollapsed: value }),
        setMiddleCollapsed: (value) => set({ isMiddleCollapsed: value }),
        toggleImmersive: () =>
          set((state) => ({ isImmersive: !state.isImmersive })),
        setTheme: (theme) => set({ theme: sanitizeThemeMode(theme) }),
        setComicLibraryViewMode: (viewMode) =>
          set({
            comicLibraryViewMode: sanitizeComicLibraryViewMode(viewMode),
          }),
        setComicLibrarySortMode: (sortMode) =>
          set({
            comicLibrarySortMode: sanitizeComicLibrarySortMode(sortMode),
          }),
        setSelectedLibraryId: (id) => set({ selectedLibraryId: id }),
        setNavStatus: (libraryId, status) =>
          set((state) => ({
            navStatus: {
              ...state.navStatus,
              [libraryId]: { ...state.navStatus[libraryId], ...status },
            },
          })),
        setFavoritesNav: (status) =>
          set((state) => ({
            favoritesNav: { ...state.favoritesNav, ...status },
          })),
      }),
      {
        name: 'megumi-ui',
        storage: createJSONStorage(() => localStorage),
        partialize: (state): PersistedUIState => ({
          isSidebarCollapsed: state.isSidebarCollapsed,
          isMiddleCollapsed: state.isMiddleCollapsed,
          isImmersive: state.isImmersive,
          theme: state.theme,
          comicLibraryViewMode: state.comicLibraryViewMode,
          comicLibrarySortMode: state.comicLibrarySortMode,
          selectedLibraryId: state.selectedLibraryId,
          navStatus: state.navStatus,
          favoritesNav: state.favoritesNav,
        }),
        merge: mergePersistedUI,
      },
    ),
  ),
)
