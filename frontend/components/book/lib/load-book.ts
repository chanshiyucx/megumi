import type { BookContent } from '@/types/library'

// LRU of parsed texts. URLs carry the mtime, so entries never go stale.
const MAX_CACHED_BOOKS = 3

interface BookLoad {
  content: Promise<BookContent>
  listeners: Set<(percent: number) => void>
  // Last reported percent, replayed to a reader that joins midway.
  percent: number
}

const bookLoads = new Map<string, BookLoad>()

/** Single-pass line splitter: strips BOM, drops blank lines, keeps indentation. */
export function parseBookText(text: string): BookContent {
  const lines: string[] = []
  let start = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const length = text.length

  while (start <= length) {
    const nl = text.indexOf('\n', start)
    const lineEnd = nl === -1 ? length : nl
    const trimmedEnd =
      lineEnd > start && text.charCodeAt(lineEnd - 1) === 13
        ? lineEnd - 1
        : lineEnd
    if (trimmedEnd > start) {
      const line = text.slice(start, trimmedEnd)
      if (line.trim()) lines.push(line)
    }
    if (nl === -1) break
    start = nl + 1
  }

  return { lines, chapters: [] }
}

async function fetchBook(
  url: string,
  cache: RequestCache,
  onProgress: (percent: number) => void,
): Promise<BookContent> {
  const res = await fetch(url, { cache })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)

  const total = Number(res.headers.get('content-length')) || 0
  if (!total || !res.body) {
    const result = parseBookText(await res.text())
    onProgress(100)
    return result
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let received = 0
  let reported = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.length
    text += decoder.decode(value, { stream: true })
    // Once per percent, not per chunk: each report re-renders the reader.
    const percent = Math.min(99, Math.round((received / total) * 100))
    if (percent !== reported) {
      reported = percent
      onProgress(percent)
    }
  }
  text += decoder.decode()

  const result = parseBookText(text)
  onProgress(100)
  return result
}

/** Loads and parses a book, shared by readers (read-only); `force` reloads. */
export async function parseBook(
  url: string,
  {
    force = false,
    onProgress,
  }: { force?: boolean; onProgress?: (percent: number) => void } = {},
): Promise<BookContent> {
  let load = force ? undefined : bookLoads.get(url)
  if (load) {
    // Mark as most recently used.
    bookLoads.delete(url)
    bookLoads.set(url, load)
  } else {
    const current: BookLoad = {
      listeners: new Set(),
      percent: 0,
      content: fetchBook(url, force ? 'reload' : 'default', (percent) => {
        current.percent = percent
        for (const listener of current.listeners) listener(percent)
      }),
    }
    load = current
    bookLoads.set(url, current)
    while (bookLoads.size > MAX_CACHED_BOOKS) {
      bookLoads.delete(bookLoads.keys().next().value!)
    }
    // Don't cache failures.
    current.content.catch(() => {
      if (bookLoads.get(url) === current) bookLoads.delete(url)
    })
  }

  if (onProgress) {
    load.listeners.add(onProgress)
    if (load.percent > 0) onProgress(load.percent)
  }
  try {
    return await load.content
  } finally {
    if (onProgress) load.listeners.delete(onProgress)
  }
}
