import type { Image } from '@/types/library'

// Pages kept mounted around the viewport, in viewports; more ahead than behind.
const AHEAD_VIEWPORTS = 3
const BEHIND_VIEWPORTS = 1
export const MAX_RENDERED_PAGES = 16
// A page edge this close to the viewport edge counts as aligned with it.
const EDGE_SLOP = 2

export type ComicStripOrientation = 'horizontal' | 'vertical'

interface ComicPageLayout {
  index: number
  width: number
  height: number
  size: number
  start: number
  end: number
  center: number
}

export interface ComicStripLayout {
  orientation: ComicStripOrientation
  containerWidth: number
  containerHeight: number
  totalSize: number
  viewportSize: number
  pages: ComicPageLayout[]
}

export interface VisibleRange {
  start: number
  end: number
  inViewStart: number
  inViewEnd: number
}

export const EMPTY_RANGE: VisibleRange = {
  start: 0,
  end: 0,
  inViewStart: 0,
  inViewEnd: 0,
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

// Pages ahead preload first; the nearest page behind comes after two ahead.
export function preloadRank(index: number, range: VisibleRange) {
  if (index > range.inViewEnd) return index - range.inViewEnd
  if (index < range.inViewStart) return range.inViewStart - index + 2
  return 0
}

function findFirstPageIndex(
  pages: readonly ComicPageLayout[],
  predicate: (page: ComicPageLayout) => boolean,
): number {
  let low = 0
  let high = pages.length - 1
  let result = -1

  while (low <= high) {
    const mid = (low + high) >>> 1
    if (predicate(pages[mid])) {
      result = mid
      high = mid - 1
    } else {
      low = mid + 1
    }
  }

  return result
}

function findLastPageIndex(
  pages: readonly ComicPageLayout[],
  predicate: (page: ComicPageLayout) => boolean,
): number {
  let low = 0
  let high = pages.length - 1
  let result = -1

  while (low <= high) {
    const mid = (low + high) >>> 1
    if (predicate(pages[mid])) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return result
}

function findFirstPageEndingAfter(
  pages: readonly ComicPageLayout[],
  value: number,
) {
  const index = findFirstPageIndex(pages, (page) => page.end > value)
  return index === -1 ? pages.length - 1 : index
}

function findLastPageStartingBefore(
  pages: readonly ComicPageLayout[],
  value: number,
) {
  const index = findLastPageIndex(pages, (page) => page.start < value)
  return index === -1 ? 0 : index
}

export function createLayout(
  images: readonly Image[],
  containerWidth: number,
  containerHeight: number,
  orientation: ComicStripOrientation,
): ComicStripLayout | null {
  if (!images.length || containerWidth <= 0 || containerHeight <= 0) {
    return null
  }

  let cursor = 0
  const pages = images.map((image, index) => {
    const width =
      orientation === 'horizontal'
        ? Math.max(
            1,
            Math.round(
              (containerHeight * image.width) / Math.max(1, image.height),
            ),
          )
        : containerWidth
    const height =
      orientation === 'vertical'
        ? Math.max(
            1,
            Math.round(
              (containerWidth * image.height) / Math.max(1, image.width),
            ),
          )
        : containerHeight
    const size = orientation === 'horizontal' ? width : height
    const start = cursor
    const end = start + size
    cursor = end

    return {
      index,
      width,
      height,
      size,
      start,
      end,
      center: start + size / 2,
    }
  })

  return {
    orientation,
    containerWidth,
    containerHeight,
    totalSize: cursor,
    viewportSize:
      orientation === 'horizontal' ? containerWidth : containerHeight,
    pages,
  }
}

export function getComicStripCurrentIndex(
  layout: ComicStripLayout,
  scrollOffset: number,
): number {
  const { pages, viewportSize } = layout
  const viewportEnd = scrollOffset + viewportSize
  if (
    layout.totalSize > viewportSize &&
    scrollOffset > 0 &&
    viewportEnd >= layout.totalSize - EDGE_SLOP
  ) {
    return pages.length - 1
  }
  const startIndex = Math.max(
    0,
    findFirstPageEndingAfter(pages, scrollOffset) - 1,
  )
  let nearestIndex = clamp(startIndex, 0, pages.length - 1)
  let nearestDistance = Number.POSITIVE_INFINITY

  for (
    let index = startIndex;
    index < pages.length && pages[index].start < viewportEnd;
    index += 1
  ) {
    const page = pages[index]
    const visibleWidth =
      Math.min(page.end, viewportEnd) - Math.max(page.start, scrollOffset)
    const visibilityThreshold = Math.min(page.size, viewportSize) * 0.5

    if (visibleWidth >= visibilityThreshold) {
      return index
    }

    const distance = Math.abs(page.center - (scrollOffset + viewportSize / 2))
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearestIndex = index
    }
  }

  return nearestIndex
}

export function getVisibleRange(
  layout: ComicStripLayout,
  scrollOffset: number,
  direction: 1 | -1,
): VisibleRange {
  const ahead = layout.viewportSize * AHEAD_VIEWPORTS
  const behind = layout.viewportSize * BEHIND_VIEWPORTS
  const visibleStart = Math.max(
    0,
    scrollOffset - (direction > 0 ? behind : ahead),
  )
  const visibleEnd = Math.min(
    layout.totalSize,
    scrollOffset + layout.viewportSize + (direction > 0 ? ahead : behind),
  )

  let start = findFirstPageEndingAfter(layout.pages, visibleStart)
  let end = findLastPageStartingBefore(layout.pages, visibleEnd)
  const inViewStart = findFirstPageEndingAfter(layout.pages, scrollOffset)
  const inViewEnd = findLastPageStartingBefore(
    layout.pages,
    scrollOffset + layout.viewportSize,
  )

  if (end - start + 1 > MAX_RENDERED_PAGES) {
    // Over the cap: keep pages in view, favour the reading direction.
    const spare = Math.max(
      0,
      MAX_RENDERED_PAGES - (inViewEnd - inViewStart + 1),
    )
    const behindShare = Math.floor(
      (spare * BEHIND_VIEWPORTS) / (AHEAD_VIEWPORTS + BEHIND_VIEWPORTS),
    )
    const before = inViewStart - start
    const after = end - inViewEnd
    let keepBefore = Math.min(
      before,
      direction > 0 ? behindShare : spare - behindShare,
    )
    const keepAfter = Math.min(after, spare - keepBefore)
    keepBefore = Math.min(before, spare - keepAfter)
    start = inViewStart - keepBefore
    end = inViewEnd + keepAfter
  }

  return { start, end, inViewStart, inViewEnd }
}

/**
 * The range to render after a scroll, or null to keep the current one. Mounted
 * pages only change when the range grows; the pages in view always follow.
 */
export function mergeVisibleRange(
  currentRange: VisibleRange,
  nextRange: VisibleRange,
): VisibleRange | null {
  if (
    nextRange.start < currentRange.start ||
    nextRange.end > currentRange.end
  ) {
    return nextRange
  }
  if (
    nextRange.inViewStart === currentRange.inViewStart &&
    nextRange.inViewEnd === currentRange.inViewEnd
  ) {
    return null
  }
  return {
    ...currentRange,
    inViewStart: nextRange.inViewStart,
    inViewEnd: nextRange.inViewEnd,
  }
}

/**
 * Where a one-page step from `offset` lands, or `null` if no progress is made.
 *
 * Horizontal: brings the page cut off by the far / near edge into view.
 * Vertical: puts the next / previous page's top at the viewport top.
 * Pages larger than the viewport are walked through a viewport at a time.
 */
export function getStepOffset(
  layout: ComicStripLayout,
  offset: number,
  direction: 1 | -1,
): number | null {
  const { pages, viewportSize, totalSize } = layout
  const viewportEnd = offset + viewportSize
  const maxOffset = Math.max(0, totalSize - viewportSize)
  let rawTarget: number | null = null

  if (layout.orientation === 'vertical') {
    const current = pages[findFirstPageEndingAfter(pages, offset)]
    if (direction > 0 && current.end > viewportEnd + EDGE_SLOP) {
      rawTarget = Math.min(viewportEnd, current.end - viewportSize)
    } else if (direction < 0 && current.start < offset - EDGE_SLOP) {
      rawTarget = Math.max(offset - viewportSize, current.start)
    } else if (direction > 0) {
      const idx = findFirstPageIndex(pages, (p) => p.start > offset + EDGE_SLOP)
      if (idx !== -1) rawTarget = pages[idx].start
    } else {
      const idx = findLastPageIndex(pages, (p) => p.start < offset - EDGE_SLOP)
      if (idx !== -1) {
        const page = pages[idx]
        // Walk tall pages from their bottom edge upward, matching horizontal.
        rawTarget =
          page.size <= viewportSize + EDGE_SLOP
            ? page.start
            : page.end - viewportSize
      }
    }
  } else if (direction > 0) {
    const idx = findFirstPageIndex(
      pages,
      (p) => p.end > viewportEnd + EDGE_SLOP,
    )
    if (idx !== -1) {
      const page = pages[idx]
      rawTarget =
        page.size <= viewportSize
          ? page.end - viewportSize
          : page.start > offset + EDGE_SLOP
            ? page.start
            : Math.min(viewportEnd, page.end - viewportSize)
    }
  } else {
    const idx = findLastPageIndex(pages, (p) => p.start < offset - EDGE_SLOP)
    if (idx !== -1) {
      const page = pages[idx]
      rawTarget =
        page.size <= viewportSize
          ? page.start
          : page.end < viewportEnd - EDGE_SLOP
            ? page.end - viewportSize
            : Math.max(offset - viewportSize, page.start)
    }
  }

  if (rawTarget === null) return null
  const clamped = clamp(rawTarget, 0, maxOffset)
  // Never return a no-op step (e.g. already at 0 or maxOffset).
  if (direction > 0 ? clamped <= offset + 0.5 : clamped >= offset - 0.5) {
    return null
  }
  return clamped
}

/**
 * Where a jump to `index` lands: the page at the start edge, so it is what the
 * strip reports as current (centering would report the previous page).
 */
export function getJumpOffset(layout: ComicStripLayout, index: number) {
  return clamp(
    layout.pages[index].start,
    0,
    Math.max(0, layout.totalSize - layout.viewportSize),
  )
}

/** Maps `offset` from `from` to `to`, at the same fraction into its page. */
export function getAnchoredOffset(
  from: ComicStripLayout,
  to: ComicStripLayout,
  offset: number,
) {
  const page = from.pages[findFirstPageEndingAfter(from.pages, offset)]
  const target = to.pages[Math.min(page.index, to.pages.length - 1)]
  const ratio = clamp((offset - page.start) / page.size, 0, 1)
  return clamp(
    Math.round(target.start + ratio * target.size),
    0,
    Math.max(0, to.totalSize - to.viewportSize),
  )
}

export function getScrollOffset(
  container: HTMLDivElement,
  orientation: ComicStripOrientation,
) {
  return orientation === 'horizontal'
    ? container.scrollLeft
    : container.scrollTop
}

export function setScrollOffset(
  container: HTMLDivElement,
  orientation: ComicStripOrientation,
  offset: number,
) {
  if (orientation === 'horizontal') container.scrollLeft = offset
  else container.scrollTop = offset
}
