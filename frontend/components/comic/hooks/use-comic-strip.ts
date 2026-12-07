import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Image } from '@/types/library'
import {
  clamp,
  createLayout,
  EMPTY_RANGE,
  getAnchoredOffset,
  getComicStripCurrentIndex,
  getJumpOffset,
  getScrollOffset,
  getStepOffset,
  getVisibleRange,
  mergeVisibleRange,
  setScrollOffset,
  type ComicStripLayout,
  type ComicStripOrientation,
  type VisibleRange,
} from '../lib/strip-layout'

// Max duration of a smooth step; after it the real offset is trusted again.
const STEP_SETTLE_MS = 800
// Faster than a viewport per FAST_VIEWPORT_MS, pages only flash by: their
// originals wait until the strip has moved slower for SETTLE_MS.
const FAST_VIEWPORT_MS = 200
const SETTLE_MS = 150
// Subpixel rounding slack when matching a programmatic scroll offset.
const SCROLL_EPSILON = 0.5

interface UseComicStripOptions {
  images: Image[]
  initialIndex?: number
  onCurrentIndexChange?: (index: number) => void
  orientation?: ComicStripOrientation
}

export function useComicStrip({
  images,
  initialIndex = 0,
  onCurrentIndexChange,
  orientation = 'horizontal',
}: UseComicStripOptions) {
  const containerRef = useRef<HTMLDivElement>(null)
  const pendingJumpRef = useRef<number | null>(initialIndex)
  const frameRef = useRef<number | null>(null)
  const pendingScrollOffsetRef = useRef(0)
  const directionRef = useRef<1 | -1>(1)
  // Target of an in-flight smooth step, so repeated steps chain from it.
  const stepTargetRef = useRef<{ offset: number; direction: 1 | -1 } | null>(
    null,
  )
  const stepTimerRef = useRef<number | null>(null)
  const currentIndexRef = useRef(initialIndex)
  const visibleRangeRef = useRef<VisibleRange>(EMPTY_RANGE)
  const layoutRef = useRef<ComicStripLayout | null>(null)
  // Layout the current offset belongs to, for anchoring on layout change.
  const scrolledLayoutRef = useRef<ComicStripLayout | null>(null)
  // Offset and time of the last scroll frame, for the scroll speed.
  const motionRef = useRef({ offset: 0, time: 0 })
  const settleTimerRef = useRef<number | null>(null)
  // A ref, not useEffectEvent: scroll frames call it outside effects.
  const onCurrentIndexChangeRef = useRef(onCurrentIndexChange)

  const [containerSize, setContainerSize] = useState({
    width: 0,
    height: 0,
  })
  const [visibleRange, setVisibleRange] = useState<VisibleRange>(EMPTY_RANGE)
  const [scrollingFast, setScrollingFast] = useState(false)

  // Explicit memos: avoids O(N) layout & key rebuild on every visibleRange/star render.
  const layout = useMemo(
    () =>
      createLayout(
        images,
        containerSize.width,
        containerSize.height,
        orientation,
      ),
    [images, containerSize.width, containerSize.height, orientation],
  )
  const layoutRestoreKey = useMemo(
    () =>
      `${containerSize.width}x${containerSize.height}:${orientation}:${images
        .map((image) => `${image.width}x${image.height}`)
        .join('|')}`,
    [containerSize.width, containerSize.height, orientation, images],
  )

  useEffect(() => {
    onCurrentIndexChangeRef.current = onCurrentIndexChange
  }, [onCurrentIndexChange])

  // Must be a layout effect declared before the scroll-restore effect, which
  // reads layoutRef.current in the same commit.
  useLayoutEffect(() => {
    layoutRef.current = layout
  }, [layout])

  const cancelPendingScroll = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    if (stepTimerRef.current !== null) clearTimeout(stepTimerRef.current)
    if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current)
    frameRef.current = null
    stepTargetRef.current = null
    stepTimerRef.current = null
    settleTimerRef.current = null
  }, [])

  const moveToOffset = useCallback(
    (container: HTMLDivElement, targetOffset: number) => {
      cancelPendingScroll()
      setScrollOffset(container, orientation, targetOffset)
      // The browser may clamp the offset; record the one it used, so the
      // scroll event this move fires is ignored.
      const offset = getScrollOffset(container, orientation)
      pendingScrollOffsetRef.current = offset
      motionRef.current = { offset, time: performance.now() }
      setScrollingFast(false)
      return offset
    },
    [cancelPendingScroll, orientation],
  )

  const trackSpeed = (scrollOffset: number, viewportSize: number) => {
    const { offset, time } = motionRef.current
    const now = performance.now()
    motionRef.current = { offset: scrollOffset, time: now }
    const speed = Math.abs(scrollOffset - offset) / Math.max(1, now - time)
    if (speed <= viewportSize / FAST_VIEWPORT_MS) return

    setScrollingFast(true)
    if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current)
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null
      setScrollingFast(false)
    }, SETTLE_MS)
  }

  const flushScrollState = () => {
    frameRef.current = null
    const currentLayout = layoutRef.current
    const scrollOffset = pendingScrollOffsetRef.current
    if (!currentLayout) return
    trackSpeed(scrollOffset, currentLayout.viewportSize)

    const nextIndex = getComicStripCurrentIndex(currentLayout, scrollOffset)
    if (nextIndex !== currentIndexRef.current) {
      currentIndexRef.current = nextIndex
      onCurrentIndexChangeRef.current?.(nextIndex)
    }

    const nextRange = mergeVisibleRange(
      visibleRangeRef.current,
      getVisibleRange(currentLayout, scrollOffset, directionRef.current),
    )
    if (nextRange) {
      visibleRangeRef.current = nextRange
      setVisibleRange(nextRange)
    }
  }

  const onScroll = () => {
    const container = containerRef.current
    if (!container) return
    const scrollOffset = getScrollOffset(container, orientation)
    if (
      Math.abs(scrollOffset - pendingScrollOffsetRef.current) < SCROLL_EPSILON
    ) {
      return
    }
    const scrollDir: 1 | -1 =
      scrollOffset > pendingScrollOffsetRef.current ? 1 : -1
    directionRef.current = scrollDir
    pendingScrollOffsetRef.current = scrollOffset

    const stepTarget = stepTargetRef.current
    if (
      stepTarget !== null &&
      (stepTarget.direction > 0
        ? scrollOffset >= stepTarget.offset - 1
        : scrollOffset <= stepTarget.offset + 1)
    ) {
      stepTargetRef.current = null
      if (stepTimerRef.current !== null) {
        clearTimeout(stepTimerRef.current)
        stepTimerRef.current = null
      }
    }
    if (frameRef.current !== null) return
    frameRef.current = requestAnimationFrame(flushScrollState)
  }

  const currentIndex = useCallback(() => currentIndexRef.current, [])

  const jumpTo = useCallback(
    (targetIndex?: number) => {
      if (!images.length) return

      const nextIndex = clamp(
        targetIndex ?? currentIndexRef.current,
        0,
        images.length - 1,
      )
      currentIndexRef.current = nextIndex

      const container = containerRef.current
      const currentLayout = layoutRef.current
      if (!container || !currentLayout) {
        pendingJumpRef.current = nextIndex
        return
      }

      pendingJumpRef.current = null
      scrolledLayoutRef.current = currentLayout
      // Reading goes on forward from wherever a jump lands, even a jump back.
      directionRef.current = 1
      const offset = moveToOffset(
        container,
        getJumpOffset(currentLayout, nextIndex),
      )

      const nextRange = getVisibleRange(
        currentLayout,
        offset,
        directionRef.current,
      )
      visibleRangeRef.current = nextRange
      setVisibleRange(nextRange)
    },
    [images.length, moveToOffset],
  )

  const step = useCallback(
    (direction: 1 | -1) => {
      const container = containerRef.current
      const currentLayout = layoutRef.current
      if (!container || !currentLayout) return

      const offset =
        stepTargetRef.current?.offset ?? getScrollOffset(container, orientation)
      const target = getStepOffset(currentLayout, offset, direction)
      if (target === null) return

      stepTargetRef.current = { offset: target, direction }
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
    },
    [orientation],
  )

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
      cancelPendingScroll()
      visibleRangeRef.current = EMPTY_RANGE
      scrolledLayoutRef.current = null
      return
    }

    const currentLayout = layoutRef.current
    const container = containerRef.current
    if (!currentLayout || !container) return

    const previousLayout = scrolledLayoutRef.current
    scrolledLayoutRef.current = currentLayout
    const isAnchoring =
      pendingJumpRef.current === null && previousLayout !== null
    let targetOffset: number
    if (isAnchoring) {
      targetOffset = getAnchoredOffset(
        previousLayout,
        currentLayout,
        pendingScrollOffsetRef.current,
      )
    } else {
      const targetIndex = pendingJumpRef.current ?? currentIndexRef.current
      const nextIndex = clamp(targetIndex, 0, images.length - 1)
      currentIndexRef.current = nextIndex
      targetOffset = getJumpOffset(currentLayout, nextIndex)
      pendingJumpRef.current = null
      // Reading goes on forward from wherever a jump lands, even a jump back.
      directionRef.current = 1
    }

    const offset = moveToOffset(container, targetOffset)
    if (isAnchoring) {
      // A new viewport may put another page mostly in view.
      const nextIndex = getComicStripCurrentIndex(currentLayout, offset)
      if (nextIndex !== currentIndexRef.current) {
        currentIndexRef.current = nextIndex
        onCurrentIndexChangeRef.current?.(nextIndex)
      }
    }

    const nextRange = getVisibleRange(
      currentLayout,
      offset,
      directionRef.current,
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
  }, [cancelPendingScroll, images.length, layoutRestoreKey, moveToOffset])

  useEffect(() => cancelPendingScroll, [cancelPendingScroll])

  return {
    containerRef,
    currentIndex,
    jumpTo,
    step,
    layout,
    onScroll,
    visibleRange: images.length ? visibleRange : EMPTY_RANGE,
    // Pages passing by meanwhile don't request their originals.
    scrollingFast,
  }
}
