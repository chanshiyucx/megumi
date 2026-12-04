import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Image } from '@/types/library'

// Pages kept mounted around the viewport, in viewports; more ahead than behind.
const AHEAD_VIEWPORTS = 3
const BEHIND_VIEWPORTS = 1
const DEFAULT_MAX_RENDERED_PAGES = 16
// A page edge this close to the viewport edge counts as aligned with it.
const EDGE_SLOP = 2
// Max duration of a smooth step; after it the real offset is trusted again.
const STEP_SETTLE_MS = 800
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

interface ComicStripLayout {
  orientation: ComicStripOrientation
  containerWidth: number
  containerHeight: number
  totalSize: number
  viewportSize: number
  pages: ComicPageLayout[]
}

interface VisibleRange {
  start: number
  end: number
  // The pages in view when the range was taken: their images load first.
  inViewStart: number
  inViewEnd: number
}

const EMPTY_RANGE: VisibleRange = {
  start: 0,
  end: 0,
  inViewStart: 0,
  inViewEnd: 0,
}

interface UseComicStripOptions {
  images: Image[]
  initialIndex?: number
  onCurrentIndexChange?: (index: number) => void
  orientation?: ComicStripOrientation
  maxRenderedPages?: number
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

function findFirstPageEndingAfter(pages: ComicPageLayout[], value: number) {
  let low = 0
  let high = pages.length - 1
  let result = pages.length - 1

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    if (pages[mid].end > value) {
      result = mid
      high = mid - 1
    } else {
      low = mid + 1
    }
  }

  return result
}

function findLastPageStartingBefore(pages: ComicPageLayout[], value: number) {
  let low = 0
  let high = pages.length - 1
  let result = 0

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    if (pages[mid].start < value) {
      result = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return result
}

function createLayout(
  images: Image[],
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

function getComicStripCurrentIndex(
  layout: ComicStripLayout,
  scrollOffset: number,
): number {
  const { pages, viewportSize } = layout
  const viewportEnd = scrollOffset + viewportSize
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

function getVisibleRange(
  layout: ComicStripLayout,
  scrollOffset: number,
  direction: 1 | -1,
  maxRenderedPages: number,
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

  if (end - start + 1 > maxRenderedPages) {
    // Over the cap: keep pages in view, favour the reading direction.
    const spare = Math.max(0, maxRenderedPages - (inViewEnd - inViewStart + 1))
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

function shouldUpdateVisibleRange(
  currentRange: VisibleRange,
  nextRange: VisibleRange,
) {
  return (
    nextRange.start < currentRange.start || nextRange.end > currentRange.end
  )
}

/**
 * Where a one-page step from `offset` lands.
 *
 * Horizontal: brings the page cut off by the far / near edge into view.
 * Vertical: puts the next / previous page's top at the viewport top.
 * Pages larger than the viewport are walked through a viewport at a time.
 */
function getStepOffset(
  layout: ComicStripLayout,
  offset: number,
  direction: 1 | -1,
) {
  const { pages, viewportSize, totalSize } = layout
  const viewportEnd = offset + viewportSize
  const maxOffset = Math.max(0, totalSize - viewportSize)
  let target: number

  if (layout.orientation === 'vertical') {
    const current = pages[findFirstPageEndingAfter(pages, offset)]
    if (direction > 0 && current.end > viewportEnd + EDGE_SLOP) {
      return clamp(
        Math.min(viewportEnd, current.end - viewportSize),
        0,
        maxOffset,
      )
    }
    if (direction < 0 && current.start < offset - EDGE_SLOP) {
      return clamp(
        Math.max(offset - viewportSize, current.start),
        0,
        maxOffset,
      )
    }
    const page =
      direction > 0
        ? pages.find((p) => p.start > offset + EDGE_SLOP)
        : pages.findLast((p) => p.start < offset - EDGE_SLOP)
    return page ? clamp(page.start, 0, maxOffset) : null
  }

  if (direction > 0) {
    const page = pages.find((p) => p.end > viewportEnd + EDGE_SLOP)
    if (!page) return null
    target =
      page.size <= viewportSize
        ? page.end - viewportSize
        : page.start > offset + EDGE_SLOP
          ? page.start
          : Math.min(viewportEnd, page.end - viewportSize)
  } else {
    const page = pages.findLast((p) => p.start < offset - EDGE_SLOP)
    if (!page) return null
    target =
      page.size <= viewportSize
        ? page.start
        : page.end < viewportEnd - EDGE_SLOP
          ? page.end - viewportSize
          : Math.max(offset - viewportSize, page.start)
  }

  return clamp(target, 0, maxOffset)
}

/**
 * Where a jump to `index` lands: the page at the start edge, so it is what the
 * strip reports as current (centering would report the previous page).
 */
function getJumpOffset(layout: ComicStripLayout, index: number) {
  return clamp(
    layout.pages[index].start,
    0,
    Math.max(0, layout.totalSize - layout.viewportSize),
  )
}

/** Maps `offset` from `from` to `to`, at the same fraction into its page. */
function getAnchoredOffset(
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

function getScrollOffset(
  container: HTMLDivElement,
  orientation: ComicStripOrientation,
) {
  return orientation === 'horizontal'
    ? container.scrollLeft
    : container.scrollTop
}

export function useComicStrip({
  images,
  initialIndex = 0,
  onCurrentIndexChange,
  orientation = 'horizontal',
  maxRenderedPages = DEFAULT_MAX_RENDERED_PAGES,
}: UseComicStripOptions) {
  const containerRef = useRef<HTMLDivElement>(null)
  const pendingJumpRef = useRef<number | null>(initialIndex)
  const frameRef = useRef<number | null>(null)
  const pendingScrollOffsetRef = useRef(0)
  // Last scroll direction.
  const directionRef = useRef<1 | -1>(1)
  // Target of an in-flight smooth step, so repeated steps chain from it.
  const stepTargetRef = useRef<number | null>(null)
  const stepTimerRef = useRef<number | null>(null)
  const currentIndexRef = useRef(initialIndex)
  const visibleRangeRef = useRef<VisibleRange>(EMPTY_RANGE)
  const layoutRef = useRef<ComicStripLayout | null>(null)
  // Layout the current offset belongs to, for anchoring on layout change.
  const scrolledLayoutRef = useRef<ComicStripLayout | null>(null)
  const onCurrentIndexChangeRef =
    useRef<UseComicStripOptions['onCurrentIndexChange']>(onCurrentIndexChange)

  const [containerSize, setContainerSize] = useState({
    width: 0,
    height: 0,
  })
  const [visibleRange, setVisibleRange] = useState<VisibleRange>(EMPTY_RANGE)

  const layout = createLayout(
    images,
    containerSize.width,
    containerSize.height,
    orientation,
  )
  const layoutRestoreKey = `${containerSize.width}x${containerSize.height}:${orientation}:${images
    .map((image) => `${image.width}x${image.height}`)
    .join('|')}`

  useEffect(() => {
    onCurrentIndexChangeRef.current = onCurrentIndexChange
  }, [onCurrentIndexChange])

  // Must be a layout effect declared before the scroll-restore effect, which
  // reads layoutRef.current in the same commit.
  useLayoutEffect(() => {
    layoutRef.current = layout
  }, [layout])

  const flushScrollState = () => {
    frameRef.current = null
    const scrollOffset = pendingScrollOffsetRef.current
    if (!layout) return

    const nextIndex = getComicStripCurrentIndex(layout, scrollOffset)
    if (nextIndex !== currentIndexRef.current) {
      currentIndexRef.current = nextIndex
      onCurrentIndexChangeRef.current?.(nextIndex)
    }

    const nextRange = getVisibleRange(
      layout,
      scrollOffset,
      directionRef.current,
      maxRenderedPages,
    )
    if (shouldUpdateVisibleRange(visibleRangeRef.current, nextRange)) {
      visibleRangeRef.current = nextRange
      setVisibleRange(nextRange)
    }
  }

  const onScroll = () => {
    const container = containerRef.current
    if (!container) return
    const scrollOffset = getScrollOffset(container, orientation)
    if (scrollOffset !== pendingScrollOffsetRef.current) {
      directionRef.current =
        scrollOffset > pendingScrollOffsetRef.current ? 1 : -1
    }
    pendingScrollOffsetRef.current = scrollOffset
    if (
      stepTargetRef.current !== null &&
      Math.abs(scrollOffset - stepTargetRef.current) < 1
    ) {
      stepTargetRef.current = null
    }
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(flushScrollState)
  }

  const jumpTo = (targetIndex?: number) => {
    if (!images.length) return

    const nextIndex = clamp(
      targetIndex ?? currentIndexRef.current,
      0,
      images.length - 1,
    )
    currentIndexRef.current = nextIndex

    const container = containerRef.current
    if (!container || !layout) {
      pendingJumpRef.current = nextIndex
      return
    }

    const targetOffset = getJumpOffset(layout, nextIndex)

    pendingJumpRef.current = null
    scrolledLayoutRef.current = layout
    // Reading goes on forward from wherever a jump lands, even a jump back.
    pendingScrollOffsetRef.current = targetOffset
    directionRef.current = 1
    if (orientation === 'horizontal') {
      container.scrollLeft = targetOffset
    } else {
      container.scrollTop = targetOffset
    }

    const nextRange = getVisibleRange(
      layout,
      targetOffset,
      directionRef.current,
      maxRenderedPages,
    )
    visibleRangeRef.current = nextRange
    setVisibleRange(nextRange)
  }

  const step = (direction: 1 | -1) => {
    const container = containerRef.current
    if (!container || !layout) return

    const offset =
      stepTargetRef.current ?? getScrollOffset(container, orientation)
    const target = getStepOffset(layout, offset, direction)
    if (target === null) return

    stepTargetRef.current = target
    if (stepTimerRef.current !== null) clearTimeout(stepTimerRef.current)
    stepTimerRef.current = window.setTimeout(() => {
      stepTargetRef.current = null
      stepTimerRef.current = null
    }, STEP_SETTLE_MS)

    container.scrollTo(
      orientation === 'horizontal'
        ? { left: target, behavior: 'smooth' }
        : { top: target, behavior: 'smooth' },
    )
  }

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const updateSize = () => {
      const width = container.clientWidth
      const height = container.clientHeight
      // A hidden strip measures 0; keep the last layout and scroll offset.
      if (width <= 0 || height <= 0) return
      setContainerSize((prev) =>
        prev.width === width && prev.height === height
          ? prev
          : { width, height },
      )
    }

    updateSize()

    const observer = new ResizeObserver(updateSize)
    observer.observe(container)

    return () => {
      observer.disconnect()
    }
  }, [])

  useLayoutEffect(() => {
    if (!images.length) {
      currentIndexRef.current = 0
      visibleRangeRef.current = EMPTY_RANGE
      pendingJumpRef.current = 0
      scrolledLayoutRef.current = null
      return
    }

    const currentLayout = layoutRef.current
    const container = containerRef.current
    if (!currentLayout || !container) return

    const previousLayout = scrolledLayoutRef.current
    scrolledLayoutRef.current = currentLayout
    let targetOffset: number
    if (pendingJumpRef.current === null && previousLayout) {
      targetOffset = getAnchoredOffset(
        previousLayout,
        currentLayout,
        pendingScrollOffsetRef.current,
      )
      // A new viewport may put another page mostly in view.
      const nextIndex = getComicStripCurrentIndex(currentLayout, targetOffset)
      if (nextIndex !== currentIndexRef.current) {
        currentIndexRef.current = nextIndex
        onCurrentIndexChangeRef.current?.(nextIndex)
      }
    } else {
      const targetIndex = pendingJumpRef.current ?? currentIndexRef.current
      const nextIndex = clamp(targetIndex, 0, images.length - 1)
      currentIndexRef.current = nextIndex
      targetOffset = getJumpOffset(currentLayout, nextIndex)
      pendingJumpRef.current = null
      // Reading goes on forward from wherever a jump lands, even a jump back.
      directionRef.current = 1
    }

    pendingScrollOffsetRef.current = targetOffset
    if (orientation === 'horizontal') {
      container.scrollLeft = targetOffset
    } else {
      container.scrollTop = targetOffset
    }

    const nextRange = getVisibleRange(
      currentLayout,
      targetOffset,
      directionRef.current,
      maxRenderedPages,
    )
    visibleRangeRef.current = nextRange
    setVisibleRange((prev) =>
      prev.start === nextRange.start &&
      prev.end === nextRange.end &&
      prev.inViewStart === nextRange.inViewStart &&
      prev.inViewEnd === nextRange.inViewEnd
        ? prev
        : nextRange,
    )
  }, [
    images.length,
    layoutRestoreKey,
    maxRenderedPages,
    orientation,
  ])

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
      if (stepTimerRef.current !== null) clearTimeout(stepTimerRef.current)
    },
    [],
  )

  return {
    containerRef,
    currentIndex: () => currentIndexRef.current,
    jumpTo,
    step,
    layout,
    onScroll,
    visibleRange,
  }
}
