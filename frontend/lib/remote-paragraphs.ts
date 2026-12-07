import {
  apiReadOptional,
  apiWrite,
  createWriteQueue,
  isPlainObject,
} from '@/lib/api'
import type { ParagraphAnchor } from '@/lib/paragraph-anchor'

export interface ParagraphFavorite extends ParagraphAnchor {
  id: string
  bookTitle: string
  createdAt: string
}

export type RemoteParagraphMutation =
  | { operation: 'add'; paragraph: ParagraphFavorite }
  | { operation: 'update'; paragraph: ParagraphFavorite }
  | { operation: 'remove'; id: string }

const writes = createWriteQueue()

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function normalizeParagraph(value: unknown): ParagraphFavorite | null {
  if (!isPlainObject(value)) return null
  if (
    !isNonEmptyString(value.id) ||
    !isNonEmptyString(value.bookTitle) ||
    !isNonEmptyString(value.text) ||
    !isNonEmptyString(value.createdAt) ||
    !isNonNegativeInt(value.lineIndex) ||
    !isNonNegativeInt(value.lineCount)
  ) {
    return null
  }

  const paragraph: ParagraphFavorite = {
    id: value.id,
    bookTitle: value.bookTitle,
    text: value.text,
    lineIndex: value.lineIndex,
    lineCount: value.lineCount,
    createdAt: value.createdAt,
  }
  if (isNonEmptyString(value.prev)) paragraph.prev = value.prev
  if (isNonEmptyString(value.next)) paragraph.next = value.next
  if (isNonEmptyString(value.chapterTitle)) {
    paragraph.chapterTitle = value.chapterTitle
  }
  return paragraph
}

export function normalizeRemoteParagraphs(value: unknown) {
  const paragraphs: Record<string, ParagraphFavorite> = {}
  const source = isPlainObject(value) ? value.paragraphs : undefined
  if (isPlainObject(source)) {
    for (const entry of Object.values(source)) {
      const paragraph = normalizeParagraph(entry)
      if (paragraph) paragraphs[paragraph.id] = paragraph
    }
  }
  return paragraphs
}

export function queueRemoteParagraphMutations(
  mutations: RemoteParagraphMutation[],
) {
  return writes.run(async () => {
    await apiWrite('/paragraphs', 'PATCH', mutations)
  })
}

export async function fetchRemoteParagraphs() {
  await writes.idle()
  return normalizeRemoteParagraphs(await apiReadOptional('/paragraphs'))
}

export function createParagraphId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    try {
      return crypto.randomUUID()
    } catch {
      // fall through
    }
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}
