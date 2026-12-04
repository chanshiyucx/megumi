import { apiReadOptional, apiWrite } from '@/lib/api'
import type { FileTags } from '@/types/library'

type TagTargetType = 'comic' | 'book' | 'video' | 'image' | 'chapter'

export interface RemoteTags {
  version: 1
  comics: Record<string, FileTags>
  books: Record<string, FileTags>
  videos: Record<string, FileTags>
  images: Record<string, FileTags>
  chapters: Record<string, FileTags>
  updatedAt?: string
}

export interface TagTarget {
  targetType: TagTargetType
  targetId: string
}

export function emptyTags(): RemoteTags {
  return {
    version: 1,
    comics: {},
    books: {},
    videos: {},
    images: {},
    chapters: {},
  }
}

function normalizeTags(value: unknown): RemoteTags {
  if (!value || typeof value !== 'object') return emptyTags()
  const source = value as Partial<RemoteTags>
  return {
    version: 1,
    comics: source.comics ?? {},
    books: source.books ?? {},
    videos: source.videos ?? {},
    images: source.images ?? {},
    chapters: source.chapters ?? {},
    updatedAt: source.updatedAt,
  }
}

export function chapterTagId(bookTitle: string, chapterTitle: string) {
  return `${bookTitle}:${chapterTitle}`
}

export async function fetchRemoteTags(): Promise<RemoteTags> {
  return normalizeTags(await apiReadOptional('/tags'))
}

export async function patchRemoteTags(target: TagTarget, tags: FileTags) {
  await apiWrite('/tags', 'PATCH', { ...target, tags })
}
