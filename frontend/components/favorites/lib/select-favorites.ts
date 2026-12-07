import {
  bookIdForChapterKey,
  chapterFavoriteKey,
  comicIdForImageKey,
} from '@/lib/favorites'
import type { ParagraphFavorite } from '@/lib/remote-paragraphs'
import type {
  Book,
  Chapter,
  Comic,
  ComicImage,
  Image,
  Library,
  LibraryType,
  Video,
} from '@/types/library'

export interface FavoriteImageGroup {
  comic: Comic
  images: Image[]
}

export interface FavoriteChapterGroup {
  book: Book
  chapters: Chapter[]
}

// A run of favorited paragraphs shown as one entry.
export interface FavoriteParagraphBlock {
  // In reading order; the block's identity is its first paragraph's id.
  paragraphs: ParagraphFavorite[]
  // False for a block unfavorited in this session (listed for restoring).
  starred: boolean
}

export interface FavoriteParagraphGroup {
  bookTitle: string
  // Undefined when no book with that title exists any more.
  book?: Book
  blocks: FavoriteParagraphBlock[]
}

function orderedLibraryIds(
  libraries: Record<string, Library>,
  type: LibraryType,
) {
  return Object.values(libraries)
    .filter((library) => library.type === type)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((library) => library.id)
}

export function selectOrderedComics(
  libraries: Record<string, Library>,
  libraryComics: Record<string, string[]>,
  comics: Record<string, Comic>,
) {
  return orderedLibraryIds(libraries, 'comic').flatMap((libraryId) =>
    (libraryComics[libraryId] ?? []).map((id) => comics[id]),
  )
}

export function selectOrderedBooks(
  libraries: Record<string, Library>,
  libraryAuthors: Record<string, string[]>,
  authorBooks: Record<string, string[]>,
  books: Record<string, Book>,
) {
  return orderedLibraryIds(libraries, 'book').flatMap((libraryId) =>
    (libraryAuthors[libraryId] ?? []).flatMap((authorId) =>
      (authorBooks[authorId] ?? []).map((id) => books[id]),
    ),
  )
}

export function selectFavoriteComics(
  orderedComics: readonly Comic[],
  retained?: ReadonlySet<string>,
) {
  const items: Comic[] = []
  const shownKeys: string[] = []
  let count = 0

  for (const comic of orderedComics) {
    if (comic.starred) {
      count += 1
      if (retained) shownKeys.push(comic.id)
      items.push(comic)
    } else if (retained?.has(comic.id)) {
      items.push(comic)
    }
  }

  return { items, count, shownKeys }
}

export function selectFavoriteBooks(
  orderedBooks: readonly Book[],
  retained?: ReadonlySet<string>,
) {
  const items: Book[] = []
  const shownKeys: string[] = []
  let count = 0

  for (const book of orderedBooks) {
    if (book.starred) {
      count += 1
      if (retained) shownKeys.push(book.id)
      items.push(book)
    } else if (retained?.has(book.id)) {
      items.push(book)
    }
  }

  return { items, count, shownKeys }
}

export function selectFavoriteVideos(
  libraries: Record<string, Library>,
  libraryVideos: Record<string, string[]>,
  videos: Record<string, Video>,
  retained?: ReadonlySet<string>,
) {
  const items: Video[] = []
  const shownKeys: string[] = []
  let count = 0

  for (const libraryId of orderedLibraryIds(libraries, 'video')) {
    for (const id of libraryVideos[libraryId] ?? []) {
      const video = videos[id]
      if (!video) continue
      if (video.starred) {
        count += 1
        if (retained) shownKeys.push(video.id)
        items.push(video)
      } else if (retained?.has(video.id)) {
        items.push(video)
      }
    }
  }

  return { items, count, shownKeys }
}

export function selectFavoriteImageGroups(
  orderedComics: readonly Comic[],
  comics: Record<string, Comic>,
  comicImages: Record<string, ComicImage>,
  favoriteImageComicIds: readonly string[],
  retained?: ReadonlySet<string>,
) {
  const imageComicIds = new Set(favoriteImageComicIds)
  if (retained) {
    for (const key of retained) {
      const comicId = comicIdForImageKey(key, comics)
      if (comicId) imageComicIds.add(comicId)
    }
  }

  const groups: FavoriteImageGroup[] = []
  const shownKeys: string[] = []
  let count = 0

  for (const comic of orderedComics) {
    if (!imageComicIds.has(comic.id)) continue
    const images: Image[] = []
    for (const image of comicImages[comic.id]?.images ?? []) {
      if (image.starred) {
        count += 1
        if (retained) shownKeys.push(image.path)
        images.push(image)
      } else if (retained?.has(image.path)) {
        images.push(image)
      }
    }
    if (images.length) groups.push({ comic, images })
  }

  return { groups, count, shownKeys }
}

export function selectFavoriteChapterGroups(
  orderedBooks: readonly Book[],
  favoriteChapterBookIds: readonly string[],
  retained?: ReadonlySet<string>,
) {
  const chapterBookIds = new Set(favoriteChapterBookIds)
  if (retained) {
    for (const key of retained) chapterBookIds.add(bookIdForChapterKey(key))
  }

  const groups: FavoriteChapterGroup[] = []
  const shownKeys: string[] = []
  let count = 0

  for (const book of orderedBooks) {
    if (!chapterBookIds.has(book.id)) continue
    const chapters: Chapter[] = []
    for (const chapter of book.chapters) {
      const key = chapterFavoriteKey(book.id, chapter.lineIndex)
      if (chapter.starred) {
        count += 1
        if (retained) shownKeys.push(key)
        chapters.push(chapter)
      } else if (retained?.has(key)) {
        chapters.push(chapter)
      }
    }
    if (chapters.length) groups.push({ book, chapters })
  }

  return { groups, count, shownKeys }
}

function byPosition(a: ParagraphFavorite, b: ParagraphFavorite) {
  return a.lineIndex - b.lineIndex || a.createdAt.localeCompare(b.createdAt)
}

/**
 * Splits a book's paragraphs into blocks of consecutive lines or ones favorited
 * together (same createdAt, e.g. a selection spanning an illustration).
 */
function toBlocks(paragraphs: ParagraphFavorite[], starred: boolean) {
  const blocks: FavoriteParagraphBlock[] = []
  for (const paragraph of [...paragraphs].sort(byPosition)) {
    const block = blocks.at(-1)
    const last = block?.paragraphs.at(-1)
    if (
      block &&
      last &&
      (paragraph.lineIndex - last.lineIndex <= 1 ||
        paragraph.createdAt === last.createdAt)
    ) {
      block.paragraphs.push(paragraph)
    } else {
      blocks.push({ paragraphs: [paragraph], starred })
    }
  }
  return blocks
}

/**
 * Paragraph favorites grouped by book in library order (missing books last),
 * merged into blocks. `removed` entries are listed unstarred for restoring.
 */
export function selectFavoriteParagraphGroups(
  orderedBooks: readonly Book[],
  paragraphs: Record<string, ParagraphFavorite>,
  removed: Record<string, ParagraphFavorite>,
) {
  const byBook = new Map<
    string,
    { starred: ParagraphFavorite[]; removed: ParagraphFavorite[] }
  >()
  const bucket = (bookTitle: string) => {
    let entry = byBook.get(bookTitle)
    if (!entry) {
      entry = { starred: [], removed: [] }
      byBook.set(bookTitle, entry)
    }
    return entry
  }
  for (const paragraph of Object.values(paragraphs)) {
    bucket(paragraph.bookTitle).starred.push(paragraph)
  }
  for (const paragraph of Object.values(removed)) {
    if (!paragraphs[paragraph.id]) {
      bucket(paragraph.bookTitle).removed.push(paragraph)
    }
  }

  const books = new Map<string, { book: Book; order: number }>()
  orderedBooks.forEach((book, order) => {
    if (!books.has(book.title)) books.set(book.title, { book, order })
  })

  let count = 0
  const groups = [...byBook]
    .map(([bookTitle, entry]) => {
      const starredBlocks = toBlocks(entry.starred, true)
      count += starredBlocks.length
      return {
        bookTitle,
        book: books.get(bookTitle)?.book,
        // Kept apart so restoring brings back exactly what was removed.
        blocks: [...starredBlocks, ...toBlocks(entry.removed, false)].sort(
          (a, b) => byPosition(a.paragraphs[0], b.paragraphs[0]),
        ),
      }
    })
    .sort(
      (a, b) =>
        (books.get(a.bookTitle)?.order ?? Infinity) -
          (books.get(b.bookTitle)?.order ?? Infinity) ||
        a.bookTitle.localeCompare(b.bookTitle),
    )

  return { groups, count }
}
