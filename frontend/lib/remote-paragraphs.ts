import { apiReadOptional, apiWrite, createWriteQueue } from '@/lib/api'
import {
  isNonEmptyString,
  isNonNegativeInt,
  isPlainObject,
  pickStrings,
} from '@/lib/guards'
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
const OPTIONAL_CONTEXT_KEYS = ['prev', 'next', 'chapterTitle'] as const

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
  // Optional context: empty strings are dropped like missing ones.
  for (const [key, text] of Object.entries(
    pickStrings(value, OPTIONAL_CONTEXT_KEYS),
  )) {
    if (text) paragraph[key as (typeof OPTIONAL_CONTEXT_KEYS)[number]] = text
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
