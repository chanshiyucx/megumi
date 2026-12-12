import { apiReadOptional, apiWrite, createWriteQueue } from '@/lib/api'
import { isPlainObject, setOwn } from '@/lib/guards'
import type { FileTags } from '@/types/library'

export type TagTargetType = 'comic' | 'book' | 'video' | 'image' | 'chapter'

export interface RemoteTags {
  comics: Record<string, FileTags>
  books: Record<string, FileTags>
  videos: Record<string, FileTags>
  images: Record<string, FileTags>
  chapters: Record<string, FileTags>
}

export interface TagTarget {
  targetType: TagTargetType
  targetId: string
}

const writes = createWriteQueue()

export function emptyTags(): RemoteTags {
  return {
    comics: {},
    books: {},
    videos: {},
    images: {},
    chapters: {},
  }
}

function normalizeTagBucket(value: unknown): Record<string, FileTags> {
  if (!isPlainObject(value)) return {}
  const bucket: Record<string, FileTags> = {}
  for (const [id, raw] of Object.entries(value)) {
    if (!isPlainObject(raw)) continue
    const tags: FileTags = {}
    if (typeof raw.starred === 'boolean') tags.starred = raw.starred
    if (typeof raw.deleted === 'boolean') tags.deleted = raw.deleted
    if (tags.starred !== undefined || tags.deleted !== undefined) {
      setOwn(bucket, id, tags)
    }
  }
  return bucket
}

export function normalizeTags(value: unknown): RemoteTags {
  if (!isPlainObject(value)) return emptyTags()
  return {
    comics: normalizeTagBucket(value.comics),
    books: normalizeTagBucket(value.books),
    videos: normalizeTagBucket(value.videos),
    images: normalizeTagBucket(value.images),
    chapters: normalizeTagBucket(value.chapters),
  }
}

export function chapterTagId(bookTitle: string, chapterTitle: string) {
  return `${bookTitle}:${chapterTitle}`
}

export async function fetchRemoteTags(): Promise<RemoteTags> {
  await writes.idle()
  return normalizeTags(await apiReadOptional('/tags'))
}

export function patchRemoteTags(target: TagTarget, tags: FileTags) {
  return writes.run(async () => {
    await apiWrite('/tags', 'PATCH', { ...target, tags })
  })
}
