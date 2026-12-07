import type { BookProgress, Chapter, ComicProgress } from '@/types/library'

function computePercent(current: number, total: number) {
  if (total <= 0) return 0
  if (total === 1) return 100
  return Math.min(100, Math.max(0, (current / (total - 1)) * 100))
}

/** Binary search for the last chapter whose lineIndex <= target (chapters sorted). */
export function findChapterAt<T extends Pick<Chapter, 'lineIndex'>>(
  chapters: readonly T[] | undefined,
  lineIndex: number,
): T | undefined {
  if (!chapters?.length) return undefined
  let low = 0
  let high = chapters.length - 1
  let result = -1
  while (low <= high) {
    const mid = (low + high) >>> 1
    if (chapters[mid].lineIndex <= lineIndex) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return result >= 0 ? chapters[result] : undefined
}

export function createComicProgress(
  current: number,
  total: number,
): ComicProgress {
  return {
    current,
    total,
    percent: computePercent(current, total),
    lastRead: Date.now(),
  }
}

export function createBookProgress(
  current: number,
  total: number,
  chapters: readonly Chapter[],
): BookProgress {
  const match = findChapterAt(chapters, current)
  return {
    current,
    total,
    percent: computePercent(current, total),
    // Left out before the first chapter: the Worker refuses an empty title.
    ...(match?.title ? { currentChapterTitle: match.title } : {}),
    lastRead: Date.now(),
  }
}
