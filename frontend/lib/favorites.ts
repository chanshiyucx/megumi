import type { ParagraphFavorite } from '@/lib/remote-paragraphs'
import type { RemoteTags } from '@/lib/tags'
import type {
  Book,
  Chapter,
  Comic,
  ComicImage,
  FavoriteCategory,
  Image,
  Library,
  LibraryType,
  Video,
} from '@/types/library'

export interface FavoriteSources {
  libraries: Record<string, Library>
  comics: Record<string, Comic>
  books: Record<string, Book>
  videos: Record<string, Video>
  libraryComics: Record<string, string[]>
  libraryAuthors: Record<string, string[]>
  authorBooks: Record<string, string[]>
  libraryVideos: Record<string, string[]>
  comicImages: Record<string, ComicImage>
  favoriteImageComicIds: string[]
  favoriteChapterBookIds: string[]
}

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

export function chapterFavoriteKey(bookId: string, lineIndex: number) {
  return `${bookId}#${lineIndex}`
}

export function bookIdForChapterKey(chapterKey: string) {
  return chapterKey.slice(0, chapterKey.lastIndexOf('#'))
}

/** The comic a page key belongs to: the nearest parent directory that is one. */
export function comicIdForImageKey(
  imageKey: string,
  comics: Record<string, Comic>,
) {
  let dir = imageKey
  while (dir.includes('/')) {
    dir = dir.slice(0, dir.lastIndexOf('/'))
    if (comics[dir]) return dir
  }
  return undefined
}

export function collectFavoriteImageComicIds(
  tags: RemoteTags,
  comics: Record<string, Comic>,
) {
  const ids = new Set<string>()
  for (const [imageKey, imageTags] of Object.entries(tags.images)) {
    if (!imageTags.starred) continue
    const comicId = comicIdForImageKey(imageKey, comics)
    if (comicId) ids.add(comicId)
  }
  return [...ids]
}

/** Chapter tags are keyed `书名:章节名`; either half may itself contain ':'. */
export function collectFavoriteChapterBookIds(
  tags: RemoteTags,
  books: Record<string, Book>,
) {
  const bookIdByTitle = new Map<string, string>()
  for (const book of Object.values(books))
    bookIdByTitle.set(book.title, book.id)

  const ids = new Set<string>()
  for (const [chapterKey, chapterTags] of Object.entries(tags.chapters)) {
    if (!chapterTags.starred) continue
    let split = chapterKey.indexOf(':')
    while (split !== -1) {
      const bookId = bookIdByTitle.get(chapterKey.slice(0, split))
      if (bookId) {
        ids.add(bookId)
        break
      }
      split = chapterKey.indexOf(':', split + 1)
    }
  }
  return [...ids]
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

function orderedComics(src: FavoriteSources) {
  return orderedLibraryIds(src.libraries, 'comic').flatMap((libraryId) =>
    (src.libraryComics[libraryId] ?? []).map((id) => src.comics[id]),
  )
}

function orderedBooks(src: FavoriteSources) {
  return orderedLibraryIds(src.libraries, 'book').flatMap((libraryId) =>
    (src.libraryAuthors[libraryId] ?? []).flatMap((authorId) =>
      (src.authorBooks[authorId] ?? []).map((id) => src.books[id]),
    ),
  )
}

export function selectFavorites(
  src: FavoriteSources,
  category: FavoriteCategory,
  retained: ReadonlySet<string>,
  paragraphs: Record<string, ParagraphFavorite>,
  removed: Record<string, ParagraphFavorite>,
) {
  const counts: Record<FavoriteCategory, number> = {
    comic: 0,
    image: 0,
    book: 0,
    chapter: 0,
    paragraph: 0,
    video: 0,
  }
  const shownKeys: string[] = []

  const include = (
    kind: Exclude<FavoriteCategory, 'paragraph'>,
    key: string,
    starred: boolean,
  ) => {
    if (starred) {
      counts[kind] += 1
      if (kind === category) shownKeys.push(key)
      return true
    }
    return kind === category && retained.has(key)
  }

  const comics = orderedComics(src)
  const books = orderedBooks(src)
  const imageComicIds = new Set(src.favoriteImageComicIds)
  const chapterBookIds = new Set(src.favoriteChapterBookIds)
  if (category === 'image') {
    for (const key of retained) {
      const comicId = comicIdForImageKey(key, src.comics)
      if (comicId) imageComicIds.add(comicId)
    }
  }
  if (category === 'chapter') {
    for (const key of retained) chapterBookIds.add(bookIdForChapterKey(key))
  }
  const imageGroups: FavoriteImageGroup[] = []
  const chapterGroups: FavoriteChapterGroup[] = []

  for (const comic of comics) {
    if (!imageComicIds.has(comic.id)) continue
    const images = (src.comicImages[comic.id]?.images ?? []).filter((image) =>
      include('image', image.path, image.starred),
    )
    if (images.length) imageGroups.push({ comic, images })
  }
  for (const book of books) {
    if (!chapterBookIds.has(book.id)) continue
    const chapters = book.chapters.filter((chapter) =>
      include(
        'chapter',
        chapterFavoriteKey(book.id, chapter.lineIndex),
        chapter.starred,
      ),
    )
    if (chapters.length) chapterGroups.push({ book, chapters })
  }

  const paragraphGroups = favoriteParagraphGroups(books, paragraphs, removed)
  for (const { blocks } of paragraphGroups) {
    counts.paragraph += blocks.filter((block) => block.starred).length
  }

  const favoriteComics = comics.filter((comic) =>
    include('comic', comic.id, comic.starred),
  )
  const favoriteBooks = books.filter((book) =>
    include('book', book.id, book.starred),
  )
  const favoriteVideos = orderedLibraryIds(src.libraries, 'video')
    .flatMap((libraryId) =>
      (src.libraryVideos[libraryId] ?? []).map((id) => src.videos[id]),
    )
    .filter((video) => include('video', video.id, video.starred))

  return {
    comics: favoriteComics,
    books: favoriteBooks,
    videos: favoriteVideos,
    imageGroups,
    chapterGroups,
    paragraphGroups,
    counts,
    shownKeys,
  }
}

function byPosition(a: ParagraphFavorite, b: ParagraphFavorite) {
  return a.lineIndex - b.lineIndex || a.createdAt.localeCompare(b.createdAt)
}

/**
 * Splits one book's paragraphs into blocks: a paragraph joins the previous
 * block when it directly follows it, or was favorited in the same action
 * (same createdAt), which keeps a selection that spanned an illustration
 * together.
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
 * Paragraph favorites grouped by book in library order (books that no longer
 * exist go last), with each book's paragraphs merged into blocks. `removed`
 * are entries unfavorited in this session, listed unstarred so they can be
 * restored in place.
 */
function favoriteParagraphGroups(
  orderedBooks: Book[],
  paragraphs: Record<string, ParagraphFavorite>,
  removed: Record<string, ParagraphFavorite>,
): FavoriteParagraphGroup[] {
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

  return [...byBook]
    .map(([bookTitle, entry]) => ({
      bookTitle,
      book: books.get(bookTitle)?.book,
      // Removed blocks stay apart from the live ones so restoring one brings
      // back exactly what was removed.
      blocks: [
        ...toBlocks(entry.starred, true),
        ...toBlocks(entry.removed, false),
      ].sort((a, b) => byPosition(a.paragraphs[0], b.paragraphs[0])),
    }))
    .sort(
      (a, b) =>
        (books.get(a.bookTitle)?.order ?? Infinity) -
          (books.get(b.bookTitle)?.order ?? Infinity) ||
        a.bookTitle.localeCompare(b.bookTitle),
    )
}
