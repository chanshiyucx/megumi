import { getOwn } from '@/lib/guards'
import type { RemoteTags } from '@/lib/remote-tags'
import type { Book, Comic } from '@/types/library'

export function chapterFavoriteKey(bookId: string, lineIndex: number) {
  return `${bookId}#${lineIndex}`
}

export function bookIdForChapterKey(chapterKey: string) {
  const index = chapterKey.lastIndexOf('#')
  return index === -1 ? '' : chapterKey.slice(0, index)
}

export function comicIdForImageKey(
  imageKey: string,
  comics: Record<string, Comic>,
) {
  let dir = imageKey
  while (dir.includes('/')) {
    dir = dir.slice(0, dir.lastIndexOf('/'))
    if (getOwn(comics, dir)) return dir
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

export function collectFavoriteChapterBookIds(
  tags: RemoteTags,
  books: Record<string, Book>,
) {
  const bookIdsByTitle = new Map<string, string[]>()
  for (const book of Object.values(books)) {
    const list = bookIdsByTitle.get(book.title)
    if (list) list.push(book.id)
    else bookIdsByTitle.set(book.title, [book.id])
  }

  const ids = new Set<string>()
  for (const [chapterKey, chapterTags] of Object.entries(tags.chapters)) {
    if (!chapterTags.starred) continue
    // Check every colon split so neither "A" nor "A:B" shadows the other
    // when a chapter title itself contains ":".
    let split = chapterKey.lastIndexOf(':')
    while (split > 0) {
      const matched = bookIdsByTitle.get(chapterKey.slice(0, split))
      if (matched) {
        for (const id of matched) ids.add(id)
      }
      split = chapterKey.lastIndexOf(':', split - 1)
    }
  }
  return [...ids]
}
