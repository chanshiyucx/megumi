import {
  chapterTagId,
  patchRemoteTags,
  type RemoteTags,
  type TagTarget,
} from '@/lib/remote-tags'
import type { FileTags } from '@/types/library'

interface TaggableItem {
  starred: boolean
  deleted?: boolean
}

interface CommitTagUpdateOptions {
  target: TagTarget
  tags: FileTags
  latestTags: RemoteTags | null
  apply: () => void
  rollback: () => void
  errorMessage: string
}

export function comicTagTarget(comic: { title: string }): TagTarget {
  return { targetType: 'comic', targetId: comic.title }
}

export function bookTagTarget(book: { title: string }): TagTarget {
  return { targetType: 'book', targetId: book.title }
}

export function videoTagTarget(video: { title: string }): TagTarget {
  return { targetType: 'video', targetId: video.title }
}

export function imageTagTarget(imageKey: string): TagTarget {
  return { targetType: 'image', targetId: imageKey }
}

export function chapterTagTarget(
  book: { title: string },
  chapter: { title: string },
): TagTarget {
  return {
    targetType: 'chapter',
    targetId: chapterTagId(book.title, chapter.title),
  }
}

export function readRemoteTags(remoteTags: RemoteTags, target: TagTarget) {
  return tagBucket(remoteTags, target)[target.targetId] ?? {}
}

export function applyFileTags(item: TaggableItem, tags: FileTags) {
  if (tags.starred !== undefined) item.starred = tags.starred
  if (tags.deleted !== undefined && 'deleted' in item) {
    item.deleted = tags.deleted
  }
}

export function snapshotFileTags(item: TaggableItem): FileTags {
  return {
    starred: item.starred,
    ...(item.deleted === undefined ? {} : { deleted: item.deleted }),
  }
}

export async function commitTagUpdate({
  target,
  tags,
  latestTags,
  apply,
  rollback,
  errorMessage,
}: CommitTagUpdateOptions) {
  apply()

  try {
    await patchRemoteTags(target, tags)
    if (latestTags) {
      const bucket = tagBucket(latestTags, target)
      bucket[target.targetId] = { ...bucket[target.targetId], ...tags }
    }
  } catch (error) {
    console.error(errorMessage, error)
    rollback()
  }
}

function tagBucket(remoteTags: RemoteTags, target: TagTarget) {
  switch (target.targetType) {
    case 'comic':
      return remoteTags.comics
    case 'book':
      return remoteTags.books
    case 'video':
      return remoteTags.videos
    case 'image':
      return remoteTags.images
    case 'chapter':
      return remoteTags.chapters
  }
}
