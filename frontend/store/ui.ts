import { create } from 'zustand'
import {
  createJSONStorage,
  persist,
  subscribeWithSelector,
} from 'zustand/middleware'
import { isPlainObject, pickStrings } from '@/lib/guards'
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

const FAVORITES_NAV_KEYS = [
  'comicId',
  'imageKey',
  'bookId',
  'chapterKey',
  'paragraphId',
  'videoId',
] as const

const LIBRARY_NAV_KEYS = ['comicId', 'authorId', 'bookId', 'videoId'] as const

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
  const category = FAVORITE_CATEGORIES.find((item) => item === status.category)
  return {
    category: category ?? 'comic',
    ...pickStrings(status, FAVORITES_NAV_KEYS),
  }
}

// Built with `fromEntries`, which defines own keys: assigning a library id of
// "__proto__" would replace the prototype instead and drop the entry.
function sanitizeNavStatus(
  value: Record<string, unknown>,
): Record<string, LibraryNavStatus> {
  return Object.fromEntries(
    Object.entries(value).flatMap(([libraryId, raw]) =>
      isPlainObject(raw)
        ? [[libraryId, pickStrings(raw, LIBRARY_NAV_KEYS)]]
        : [],
    ),
  )
}

const isBoolean = (value: unknown) =>
  typeof value === 'boolean' ? value : undefined
const unlessUndefined =
  <T>(sanitize: (value: unknown) => T) =>
  (value: unknown) =>
    value === undefined ? undefined : sanitize(value)

// Per field: the sanitized value, or undefined to keep the current one.
const PERSISTED_FIELDS: {
  [K in keyof PersistedUIState]: (
    value: unknown,
  ) => PersistedUIState[K] | undefined
} = {
  isSidebarCollapsed: isBoolean,
  isMiddleCollapsed: isBoolean,
  isImmersive: isBoolean,
  theme: unlessUndefined(sanitizeThemeMode),
  comicLibraryViewMode: unlessUndefined(sanitizeComicLibraryViewMode),
  comicLibrarySortMode: unlessUndefined(sanitizeComicLibrarySortMode),
  selectedLibraryId: (value) =>
    typeof value === 'string' || value === null ? value : undefined,
  navStatus: (value) =>
    isPlainObject(value) ? sanitizeNavStatus(value) : undefined,
  favoritesNav: unlessUndefined(sanitizeFavoritesNav),
}

export function mergePersistedUI(
  persisted: unknown,
  current: UIState,
): UIState {
  if (!isPlainObject(persisted)) return current
  const merged: UIState = { ...current }
  for (const key of Object.keys(
    PERSISTED_FIELDS,
  ) as (keyof PersistedUIState)[]) {
    const value = PERSISTED_FIELDS[key](persisted[key])
    if (value !== undefined) Object.assign(merged, { [key]: value })
  }
  return merged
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
