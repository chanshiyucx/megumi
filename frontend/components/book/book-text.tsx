import {
  memo,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type RefObject,
} from 'react'
import type { Chapter } from '@/types/library'
import { BookLine, parseBookImageFilename } from './book-line'
import { FavoriteRail, type FavoriteMarker } from './favorite-rail'
import { useParagraphSelection } from './hooks/use-paragraph-selection'
import { ParagraphFavoriteButton } from './paragraph-favorite-button'

// Rail offset for overlay scrollbars (macOS, iOS), clear of the lines' pr-6.
const OVERLAY_SCROLLBAR_RAIL_OFFSET_PX = 8
const MARKER_LABEL_LENGTH = 40
// Slack for fractional scroll offsets when checking the end of the text or
// matching a programmatic jump's scrollTop under subpixel DPR/zoom.
const SCROLL_SLOP_PX = 2
const EMPTY_MARKERS: FavoriteMarker[] = []

function topVisibleLine(scroller: HTMLElement, text: HTMLElement) {
  const items = text.children
  const top = scroller.scrollTop
  // Scrolled to the end: the last line counts as reached, so a finished book
  // reads 100% (its top line would stay a screen short).
  if (
    top > 0 &&
    top + scroller.clientHeight >= scroller.scrollHeight - SCROLL_SLOP_PX
  ) {
    return items.length ? items.length - 1 : null
  }
  let low = 0
  let high = items.length - 1
  let result: number | null = null
  while (low <= high) {
    const mid = (low + high) >>> 1
    const item = items[mid] as HTMLElement
    if (item.offsetTop + item.offsetHeight > top) {
      result = mid
      high = mid - 1
    } else {
      low = mid + 1
    }
  }
  return result
}

function excerpt(line: string) {
  const text = line.trim()
  return text.length > MARKER_LABEL_LENGTH
    ? `${text.slice(0, MARKER_LABEL_LENGTH)}…`
    : text
}

export interface MarkerSpec {
  key: string
  kind: 'chapter' | 'paragraph'
  startLine: number
  endLine: number
  label: string
}

export function buildMarkerSpecs(
  lines: readonly string[],
  favoriteChapters: readonly Chapter[],
  starredLines: ReadonlySet<number>,
): MarkerSpec[] {
  if (!favoriteChapters.length && !starredLines.size) return []
  const specs: MarkerSpec[] = []
  for (const chapter of favoriteChapters) {
    specs.push({
      key: `chapter-${chapter.lineIndex}`,
      kind: 'chapter',
      startLine: chapter.lineIndex,
      endLine: chapter.lineIndex,
      label: `章节：${chapter.title}`,
    })
  }

  // One bar per run of consecutive favorited paragraphs, from the first
  // one's top to the last one's bottom.
  const sorted = [...starredLines].sort((a, b) => a - b)
  for (let i = 0; i < sorted.length;) {
    const start = sorted[i]
    let end = start
    while (sorted[i + 1] === end + 1) {
      end += 1
      i += 1
    }
    i += 1
    const count = end - start + 1
    specs.push({
      key: `paragraph-${start}`,
      kind: 'paragraph',
      startLine: start,
      endLine: end,
      label:
        count > 1
          ? `${excerpt(lines[start] ?? '')}（共 ${count} 段）`
          : excerpt(lines[start] ?? ''),
    })
  }
  return specs
}

function measureFavoriteMarkers(
  scroller: HTMLElement,
  text: HTMLElement,
  specs: readonly MarkerSpec[],
): FavoriteMarker[] | null {
  if (!specs.length) return EMPTY_MARKERS
  const total = scroller.scrollHeight
  // A hidden reader measures 0; keep what it had.
  if (!total || !scroller.clientHeight) return null

  const items = text.children
  const markers: FavoriteMarker[] = []
  for (const spec of specs) {
    const startEl = items[spec.startLine] as HTMLElement | undefined
    if (!startEl) continue
    const endEl = items[spec.endLine] as HTMLElement | undefined
    const top = (startEl.offsetTop / total) * 100
    const bottom =
      spec.kind === 'chapter'
        ? top
        : endEl
          ? ((endEl.offsetTop + endEl.offsetHeight) / total) * 100
          : top
    markers.push({
      key: spec.key,
      kind: spec.kind,
      lineIndex: spec.startLine,
      top,
      bottom,
      label: spec.label,
    })
  }
  return markers
}

export function sameMarkers(
  a: readonly FavoriteMarker[],
  b: readonly FavoriteMarker[],
) {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]
    const right = b[i]
    if (
      left.key !== right.key ||
      left.kind !== right.kind ||
      left.lineIndex !== right.lineIndex ||
      left.top !== right.top ||
      left.bottom !== right.bottom ||
      left.label !== right.label
    ) {
      return false
    }
  }
  return true
}

/** Memoized so 1% scroll progress updates in BookReader skip O(N) line diffing. */
const BookLineList = memo(function BookLineList({
  textRef,
  lines,
  imageBaseUrl,
  starredLines,
}: {
  textRef: RefObject<HTMLDivElement | null>
  lines: readonly string[]
  imageBaseUrl: string | null
  starredLines: ReadonlySet<number>
}) {
  return (
    <div ref={textRef} className="py-16">
      {lines.map((line, index) => (
        <BookLine
          key={index}
          imageBaseUrl={imageBaseUrl}
          line={line}
          index={index}
          starred={starredLines.has(index)}
          starredBefore={starredLines.has(index - 1)}
          starredAfter={starredLines.has(index + 1)}
        />
      ))}
    </div>
  )
})

interface BookFavoriteRailProps {
  scrollerRef: RefObject<HTMLDivElement | null>
  textRef: RefObject<HTMLDivElement | null>
  lines: readonly string[]
  favoriteChapters: readonly Chapter[]
  starredLines: ReadonlySet<number>
  onJump: (lineIndex: number) => void
}

/**
 * Isolated from BookText so measuring rail positions on resize or favorite
 * toggles never re-renders the whole book's line list.
 */
function BookFavoriteRail({
  scrollerRef,
  textRef,
  lines,
  favoriteChapters,
  starredLines,
  onJump,
}: BookFavoriteRailProps) {
  const [railRight, setRailRight] = useState(OVERLAY_SCROLLBAR_RAIL_OFFSET_PX)
  const [markers, setMarkers] = useState<FavoriteMarker[]>(EMPTY_MARKERS)
  const hasFavorites = favoriteChapters.length > 0 || starredLines.size > 0

  const measure = useEffectEvent(() => {
    const scroller = scrollerRef.current
    const text = textRef.current
    if (!scroller || !text) return
    const specs = buildMarkerSpecs(lines, favoriteChapters, starredLines)
    const next = measureFavoriteMarkers(scroller, text, specs)
    if (next) {
      setMarkers((prev) => (sameMarkers(prev, next) ? prev : next))
    }
  })

  useLayoutEffect(() => {
    // Sit just left of a classic scrollbar; overlay scrollbars take no width.
    const scroller = scrollerRef.current
    if (!scroller) return
    const updateRight = () => {
      if (!scroller.clientWidth) return
      const scrollbarWidth = scroller.offsetWidth - scroller.clientWidth
      setRailRight(
        scrollbarWidth > 0
          ? scrollbarWidth + 1
          : OVERLAY_SCROLLBAR_RAIL_OFFSET_PX,
      )
    }
    updateRight()
    const observer = new ResizeObserver(updateRight)
    observer.observe(scroller)
    return () => {
      observer.disconnect()
    }
  }, [scrollerRef])

  useLayoutEffect(() => {
    if (!hasFavorites) return
    const text = textRef.current
    if (!text) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    return () => {
      observer.disconnect()
    }
  }, [favoriteChapters, hasFavorites, lines, starredLines, textRef])

  return (
    <FavoriteRail
      markers={hasFavorites ? markers : EMPTY_MARKERS}
      right={railRight}
      onJump={onJump}
    />
  )
}

interface ParagraphSelectionOverlayProps {
  contentRef: RefObject<HTMLDivElement | null>
  lines: readonly string[]
  starredLines: ReadonlySet<number>
  onToggleLines: (lineIndices: number[]) => void
}

/**
 * Isolated from BookText so selection changes and scroll repositioning never
 * re-render the whole book's line list.
 */
function ParagraphSelectionOverlay({
  contentRef,
  lines,
  starredLines,
  onToggleLines,
}: ParagraphSelectionOverlayProps) {
  const { selection, clear } = useParagraphSelection(
    contentRef,
    (lineIndex) =>
      lineIndex < lines.length && !parseBookImageFilename(lines[lineIndex]),
  )

  if (!selection) return null

  return (
    <ParagraphFavoriteButton
      x={selection.x}
      y={selection.y}
      docked={selection.docked}
      count={selection.lines.length}
      allStarred={selection.lines.every((line) => starredLines.has(line))}
      onToggle={() => {
        onToggleLines(selection.lines)
        clear()
      }}
    />
  )
}

export interface BookTextHandle {
  scrollToLine: (lineIndex: number) => void
}

interface BookTextProps {
  ref: Ref<BookTextHandle>
  imageBaseUrl: string | null
  lines: readonly string[]
  onTopLineChange: (lineIndex: number) => void
  starredLines: ReadonlySet<number>
  onToggleLines: (lineIndices: number[]) => void
  favoriteChapters: readonly Chapter[]
  onJump: (lineIndex: number) => void
}

/**
 * The whole book as one native scrolling list (no virtualization): books are
 * short enough to lay out at once, which keeps every position exact.
 */
export function BookText({
  ref,
  imageBaseUrl,
  lines,
  onTopLineChange,
  starredLines,
  onToggleLines,
  favoriteChapters,
  onJump,
}: BookTextProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  // The last jump's line and resulting scrollTop. It holds until the user
  // scrolls: reflows put the line back on top, and scrolls fired by the jump
  // or reflow are not reported as reading progress.
  const jumpRef = useRef<{ line: number; top: number } | null>(null)

  const scrollToLine = (lineIndex: number) => {
    const scroller = scrollerRef.current
    const line = textRef.current?.children[lineIndex] as HTMLElement | undefined
    if (!scroller || !line) return
    scroller.scrollTop = line.offsetTop
    jumpRef.current = { line: lineIndex, top: scroller.scrollTop }
  }
  useImperativeHandle(ref, () => ({ scrollToLine }), [])

  const reportTopLine = useEffectEvent(() => {
    const scroller = scrollerRef.current
    const text = textRef.current
    if (!scroller || !text) return
    if (
      jumpRef.current &&
      Math.abs(scroller.scrollTop - jumpRef.current.top) <= SCROLL_SLOP_PX
    ) {
      return
    }
    jumpRef.current = null
    const lineIndex = topVisibleLine(scroller, text)
    if (lineIndex !== null) onTopLineChange(lineIndex)
  })

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    let frame: number | null = null
    const handleScroll = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        reportTopLine()
      })
    }
    scroller.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', handleScroll)
    }
  }, [])

  // Keep a held jump anchored across reflows (e.g. illustrations loading).
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const text = textRef.current
    if (!scroller || !text) return
    if (jumpRef.current && jumpRef.current.line >= lines.length) {
      jumpRef.current = null
    }
    const restoreJump = () => {
      if (!scroller.scrollHeight || !scroller.clientHeight) return
      if (jumpRef.current) scrollToLine(jumpRef.current.line)
    }
    const observer = new ResizeObserver(restoreJump)
    observer.observe(text)
    return () => {
      observer.disconnect()
    }
  }, [lines])

  return (
    <div
      ref={contentRef}
      className="book-reader-content relative min-h-0 flex-1"
    >
      <div
        ref={scrollerRef}
        className="scrollbar-visible relative h-full overflow-y-auto"
      >
        <BookLineList
          textRef={textRef}
          lines={lines}
          imageBaseUrl={imageBaseUrl}
          starredLines={starredLines}
        />
      </div>
      <BookFavoriteRail
        scrollerRef={scrollerRef}
        textRef={textRef}
        lines={lines}
        favoriteChapters={favoriteChapters}
        starredLines={starredLines}
        onJump={onJump}
      />
      <ParagraphSelectionOverlay
        contentRef={contentRef}
        lines={lines}
        starredLines={starredLines}
        onToggleLines={onToggleLines}
      />
    </div>
  )
}
