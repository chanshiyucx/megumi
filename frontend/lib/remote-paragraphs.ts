import { apiReadOptional, apiWrite, createWriteQueue } from '@/lib/api'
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

function normalizeParagraph(value: unknown): ParagraphFavorite | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Partial<ParagraphFavorite>
  if (
    typeof source.id !== 'string' ||
    typeof source.bookTitle !== 'string' ||
    typeof source.text !== 'string' ||
    typeof source.createdAt !== 'string' ||
    typeof source.lineIndex !== 'number' ||
    typeof source.lineCount !== 'number'
  ) {
    return null
  }

  const paragraph: ParagraphFavorite = {
    id: source.id,
    bookTitle: source.bookTitle,
    text: source.text,
    lineIndex: source.lineIndex,
    lineCount: source.lineCount,
    createdAt: source.createdAt,
  }
  if (typeof source.prev === 'string') paragraph.prev = source.prev
  if (typeof source.next === 'string') paragraph.next = source.next
  if (typeof source.chapterTitle === 'string') {
    paragraph.chapterTitle = source.chapterTitle
  }
  return paragraph
}

function normalizeRemoteParagraphs(value: unknown) {
  const paragraphs: Record<string, ParagraphFavorite> = {}
  const source =
    value && typeof value === 'object'
      ? (value as { paragraphs?: unknown }).paragraphs
      : undefined
  if (source && typeof source === 'object') {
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
  return writes.run(async () =>
    normalizeRemoteParagraphs(
      await apiWrite('/paragraphs', 'PATCH', mutations),
    ),
  )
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
