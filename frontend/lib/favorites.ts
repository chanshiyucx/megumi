import type { RemoteTags } from '@/lib/tags'
import type { Book, Comic } from '@/types/library'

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
