import { getOwn } from '@/lib/guards'
import {
  patchRemoteTags,
  type RemoteTags,
  type TagTarget,
} from '@/lib/remote-tags'
import type { FileTags } from '@/types/library'

interface TaggableItem {
  starred: boolean
  deleted?: boolean
}

type TagField = keyof FileTags

interface CommitTagUpdateOptions {
  target: TagTarget
  tags: FileTags
  getLatestTags: () => RemoteTags | null
  apply: (next: FileTags) => void
  rollback: (next: FileTags) => void
  rollbackSnapshot: FileTags
  errorMessage: string
  write?: (target: TagTarget, tags: FileTags) => Promise<void>
}

// Per-(target, field) monotonic sequence numbers prevent a failed earlier
// write from rolling back a newer write to the same field.
const fieldWriteSeqs = new Map<string, number>()
let seqCounter = 0

function fieldKey(target: TagTarget, field: TagField) {
  return `${target.targetType}\0${target.targetId}\0${field}`
}

export function readRemoteTags(remoteTags: RemoteTags, target: TagTarget) {
  const bucket = tagBucket(remoteTags, target)
  return getOwn(bucket, target.targetId) ?? {}
}

export function applyFileTags(item: TaggableItem, tags: FileTags) {
  if (tags.starred !== undefined) item.starred = tags.starred
  if (tags.deleted !== undefined && 'deleted' in item) {
    item.deleted = tags.deleted
  }
}

/** Captures only the keys modified by `patch` so rollback never clobbers other fields. */
export function snapshotPatchedTags(
  item: TaggableItem,
  patch: FileTags,
): FileTags {
  const snapshot: FileTags = {}
  if (patch.starred !== undefined) snapshot.starred = item.starred
  if (patch.deleted !== undefined && item.deleted !== undefined) {
    snapshot.deleted = item.deleted
  }
  return snapshot
}

export async function commitTagUpdate({
  target,
  tags,
  getLatestTags,
  apply,
  rollback,
  rollbackSnapshot,
  errorMessage,
  write = patchRemoteTags,
}: CommitTagUpdateOptions) {
  const claimedSeq = new Map<TagField, number>()
  const fields: TagField[] = []
  if (tags.starred !== undefined) fields.push('starred')
  if (tags.deleted !== undefined) fields.push('deleted')

  for (const field of fields) {
    const seq = ++seqCounter
    claimedSeq.set(field, seq)
    fieldWriteSeqs.set(fieldKey(target, field), seq)
  }

  apply(tags)

  try {
    await write(target, tags)
    const latest = getLatestTags()
    if (latest) {
      const bucket = tagBucket(latest, target)
      const current = Object.hasOwn(bucket, target.targetId)
        ? bucket[target.targetId]
        : undefined
      bucket[target.targetId] = { ...current, ...tags }
    }
    // Re-apply still-latest fields so a concurrent detail/catalog refresh that
    // landed before PATCH resolved cannot leave stale tags on screen.
    const confirmed: FileTags = {}
    let hasConfirmed = false
    for (const [field, seq] of claimedSeq) {
      if (fieldWriteSeqs.get(fieldKey(target, field)) !== seq) continue
      confirmed[field] = tags[field]
      hasConfirmed = true
    }
    if (hasConfirmed) apply(confirmed)
  } catch (error) {
    console.error(errorMessage, error)
    // Only roll back fields not superseded by a newer write. Restore from
    // last confirmed server state in latestTags when available so rapid
    // failing toggles cannot settle on an unconfirmed optimistic value.
    const latest = getLatestTags()
    const confirmed = latest ? readRemoteTags(latest, target) : undefined
    const safeRollback: FileTags = {}
    let hasRollback = false
    for (const [field, seq] of claimedSeq) {
      if (fieldWriteSeqs.get(fieldKey(target, field)) !== seq) continue
      const fallback = latest
        ? Boolean(confirmed?.[field])
        : rollbackSnapshot[field]
      if (fallback !== undefined) {
        safeRollback[field] = fallback
        hasRollback = true
      }
    }
    if (hasRollback) rollback(safeRollback)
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
