export const LibraryType = {
  book: 'book',
  comic: 'comic',
  video: 'video',
} as const

export type LibraryType = (typeof LibraryType)[keyof typeof LibraryType]

export type ComicLibrarySortMode = 'created-asc' | 'created-desc' | 'title'

export interface Library {
  id: string
  name: string
  path: string
  type: LibraryType
  sortOrder: number
}

/** Per-library navigation memory (device-local; lives in the UI store). */
export interface LibraryNavStatus {
  comicId?: string
  authorId?: string
  bookId?: string
  videoId?: string
}

export const FAVORITES_LIBRARY_ID = '__favorites__'

export type FavoriteCategory =
  'comic' | 'image' | 'book' | 'chapter' | 'paragraph' | 'video'

/** What the favorites view has selected in each category (device-local). */
export interface FavoritesNavStatus {
  category: FavoriteCategory
  comicId?: string
  imageKey?: string
  bookId?: string
  chapterKey?: string
  paragraphId?: string
  videoId?: string
}

/** One-shot jump to a page / line index; `seq` allows repeating a request. */
export interface JumpRequest {
  id: string
  index: number
  seq: number
  // Books only: jump to this favorited paragraph instead of `index`.
  paragraphId?: string
}

export interface Comic {
  id: string
  title: string
  path: string
  cover: string
  libraryId: string
  createdAtMs: number
  starred: boolean
  deleted: boolean
}

export interface Author {
  id: string
  name: string
  path: string
  libraryId: string
  bookCount: number
}

export interface Book {
  id: string
  title: string
  path: string
  authorId: string
  libraryId: string
  starred: boolean
  deleted: boolean
  chapters: Chapter[]
}

export interface Video {
  id: string
  title: string
  path: string
  cover: string
  libraryId: string
  starred: boolean
  deleted: boolean
  durationMs: number
  width: number
  height: number
  size: number
}

export interface Chapter {
  title: string
  lineIndex: number
  starred: boolean
}

export interface BookContent {
  lines: string[]
  chapters: Chapter[]
}

export interface Image {
  path: string
  url: string
  thumbnail: string
  filename: string
  starred: boolean
  width: number
  height: number
  index: number
}

export type ComicImageStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'failed'

export interface ComicImage {
  comicId: string
  status: ComicImageStatus
  images: Image[]
  error?: string
}

export interface FileTags {
  starred?: boolean
  deleted?: boolean
}

// Writes the tags of a comic, book or video.
export type TagWriter = (id: string, tags: FileTags) => Promise<void>

// Writes the tags of one page (`imageKey`) of a comic.
export type ImageTagWriter = (
  comicId: string,
  imageKey: string,
  tags: FileTags,
) => Promise<void>

export interface ComicProgress {
  current: number
  total: number
  percent: number
  lastRead: number
}

export interface BookProgress {
  current: number
  total: number
  percent: number
  lastRead: number
  currentChapterTitle?: string
}
