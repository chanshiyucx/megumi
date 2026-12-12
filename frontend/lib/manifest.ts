import { fetchJson } from '@/lib/api'
import {
  chapterTagId,
  emptyTags,
  fetchRemoteTags,
  type RemoteTags,
} from '@/lib/remote-tags'
import type {
  Author,
  Book,
  Chapter,
  Comic,
  Image,
  Library,
  Video,
} from '@/types/library'

interface PageManifest {
  key: string
  thumbnailKey: string
  width: number
  height: number
  mtimeMs: number
}

interface ComicSummaryManifest {
  title: string
  coverKey: string
  coverMtimeMs: number
  createdAtMs: number
  detailVersion: string
}

interface ComicManifest {
  title: string
  pages: PageManifest[]
}

interface BookManifest {
  title: string
  key: string
  mtimeMs: number
}

interface ChapterManifest {
  title: string
  lineIndex: number
}

interface BookDetailManifest {
  title: string
  chapters: ChapterManifest[]
}

interface AuthorManifest {
  name: string
  books: BookManifest[]
}

interface VideoManifest {
  title: string
  key: string
  coverKey: string
  mtimeMs: number
  durationMs: number
}

type LibraryManifest =
  | { kind: 'comic'; title: string; comics: ComicSummaryManifest[] }
  | { kind: 'book'; title: string; authors: AuthorManifest[] }
  | { kind: 'video'; title: string; videos: VideoManifest[] }

interface Manifest {
  libraries: LibraryManifest[]
}

export interface RemoteCatalog {
  libraries: Library[]
  comics: Comic[]
  authors: Author[]
  books: Book[]
  videos: Video[]
  comicSources: Record<string, RemoteComicSource>
  bookSources: Record<string, RemoteBookSource>
  tags: RemoteTags
}

interface FetchRemoteDetailOptions {
  tags?: RemoteTags
}

export interface RemoteComicSource {
  detailUrl: string
  manifestUrl: string
}

export interface RemoteBookSource {
  detailUrl: string
  title: string
}

export function assetUrl(manifestUrl: string, key: string) {
  const encodedKey = key.split('/').map(encodeURIComponent).join('/')
  return new URL(encodedKey, manifestUrl)
}

export function versionedAssetUrl(
  manifestUrl: string,
  key: string,
  version: string | number,
) {
  const url = assetUrl(manifestUrl, key)
  url.searchParams.set('v', String(version))
  return url.toString()
}

export function stripExtension(path: string) {
  return path.replace(/\.[^/.]+$/, '')
}

/** Matches backend `detail_manifest_key_for`: appends `.json` without stripping dots. */
export function detailKeyFor(path: string) {
  return `manifests/${path}.json`
}

/** Matches backend `detail_manifest_key_for(&strip_extension(key))` for books. */
export function bookDetailKeyFor(key: string) {
  const slash = key.lastIndexOf('/')
  const dot = key.lastIndexOf('.')
  const stem = dot <= slash + 1 ? key : key.slice(0, dot).replace(/\.+$/, '')
  return detailKeyFor(stem)
}

function filenameFromKey(key: string) {
  return key.split('/').pop() ?? key
}

async function fetchTagsOrEmpty(): Promise<RemoteTags> {
  try {
    return await fetchRemoteTags()
  } catch (error) {
    console.error('Failed to fetch tags:', error)
    return emptyTags()
  }
}

async function fetchDetail<T>(
  detailUrl: string,
  tags?: RemoteTags,
): Promise<[T, RemoteTags]> {
  const [detail, resolvedTags] = await Promise.all([
    fetchJson(detailUrl) as Promise<T>,
    tags ? Promise.resolve(tags) : fetchTagsOrEmpty(),
  ])
  return [detail, resolvedTags]
}

export async function fetchRemoteCatalog({
  allowEmptyTagsFallback = true,
}: { allowEmptyTagsFallback?: boolean } = {}): Promise<RemoteCatalog> {
  const manifestUrl = process.env.NEXT_PUBLIC_MEGUMI_MANIFEST_URL
  if (!manifestUrl) {
    throw new Error('NEXT_PUBLIC_MEGUMI_MANIFEST_URL is not configured')
  }

  const [manifest, tags] = await Promise.all([
    fetchJson(manifestUrl, { cache: 'no-cache' }) as Promise<Manifest>,
    allowEmptyTagsFallback ? fetchTagsOrEmpty() : fetchRemoteTags(),
  ])

  const libraries: Library[] = []
  const comics: Comic[] = []
  const authors: Author[] = []
  const books: Book[] = []
  const videos: Video[] = []
  const comicSources: Record<string, RemoteComicSource> = {}
  const bookSources: Record<string, RemoteBookSource> = {}

  manifest.libraries.forEach((sourceLibrary, sortOrder) => {
    const libraryId = sourceLibrary.title
    libraries.push({
      id: libraryId,
      name: sourceLibrary.title,
      type: sourceLibrary.kind,
      sortOrder,
    })

    switch (sourceLibrary.kind) {
      case 'comic':
        for (const sourceComic of sourceLibrary.comics) {
          const comicId = `${libraryId}/${sourceComic.title}`
          comicSources[comicId] = {
            detailUrl: versionedAssetUrl(
              manifestUrl,
              detailKeyFor(comicId),
              sourceComic.detailVersion,
            ),
            manifestUrl,
          }
          const comicTags = tags.comics[sourceComic.title] ?? {}
          comics.push({
            id: comicId,
            title: sourceComic.title,
            path: comicId,
            cover: versionedAssetUrl(
              manifestUrl,
              sourceComic.coverKey,
              sourceComic.coverMtimeMs,
            ),
            libraryId,
            createdAtMs: sourceComic.createdAtMs,
            starred: Boolean(comicTags.starred),
            deleted: Boolean(comicTags.deleted),
          })
        }
        break

      case 'video':
        for (const sourceVideo of sourceLibrary.videos) {
          const videoId = stripExtension(sourceVideo.key)
          const videoTags = tags.videos[sourceVideo.title] ?? {}
          videos.push({
            id: videoId,
            title: sourceVideo.title,
            path: versionedAssetUrl(
              manifestUrl,
              sourceVideo.key,
              sourceVideo.mtimeMs,
            ),
            cover: versionedAssetUrl(
              manifestUrl,
              sourceVideo.coverKey,
              sourceVideo.mtimeMs,
            ),
            libraryId,
            starred: Boolean(videoTags.starred),
            deleted: Boolean(videoTags.deleted),
            durationMs: sourceVideo.durationMs,
          })
        }
        break

      case 'book':
        for (const sourceAuthor of sourceLibrary.authors) {
          const authorId = `${libraryId}/${sourceAuthor.name}`
          authors.push({
            id: authorId,
            name: sourceAuthor.name,
            libraryId,
            bookCount: sourceAuthor.books.length,
          })

          for (const sourceBook of sourceAuthor.books) {
            const bookId = stripExtension(sourceBook.key)
            const bookTags = tags.books[sourceBook.title] ?? {}
            bookSources[bookId] = {
              detailUrl: versionedAssetUrl(
                manifestUrl,
                bookDetailKeyFor(sourceBook.key),
                sourceBook.mtimeMs,
              ),
              title: sourceBook.title,
            }
            books.push({
              id: bookId,
              title: sourceBook.title,
              path: versionedAssetUrl(
                manifestUrl,
                sourceBook.key,
                sourceBook.mtimeMs,
              ),
              authorId,
              libraryId,
              starred: Boolean(bookTags.starred),
              deleted: Boolean(bookTags.deleted),
              chapters: [],
            })
          }
        }
        break
    }
  })

  return {
    libraries,
    comics,
    authors,
    books,
    videos,
    comicSources,
    bookSources,
    tags,
  }
}

/** Chapters with their stars read from `tags`. */
export function withChapterTags(
  chapters: readonly Pick<Chapter, 'title' | 'lineIndex'>[],
  bookTitle: string,
  tags: RemoteTags,
): Chapter[] {
  return chapters.map((chapter) => ({
    ...chapter,
    starred: Boolean(
      tags.chapters[chapterTagId(bookTitle, chapter.title)]?.starred,
    ),
  }))
}

export async function fetchRemoteBookChapters(
  source: RemoteBookSource,
  { tags }: FetchRemoteDetailOptions = {},
): Promise<Book['chapters']> {
  const [book, resolvedTags] = await fetchDetail<BookDetailManifest>(
    source.detailUrl,
    tags,
  )
  return withChapterTags(book.chapters, source.title, resolvedTags)
}

export async function fetchRemoteComicImages(
  source: RemoteComicSource,
  { tags }: FetchRemoteDetailOptions = {},
): Promise<Image[]> {
  const [comic, resolvedTags] = await fetchDetail<ComicManifest>(
    source.detailUrl,
    tags,
  )
  return comic.pages.map<Image>((page, index) => ({
    path: page.key,
    url: versionedAssetUrl(source.manifestUrl, page.key, page.mtimeMs),
    thumbnail: versionedAssetUrl(
      source.manifestUrl,
      page.thumbnailKey,
      page.mtimeMs,
    ),
    filename: filenameFromKey(page.key),
    starred: Boolean(resolvedTags.images[page.key]?.starred),
    width: page.width,
    height: page.height,
    index,
  }))
}
