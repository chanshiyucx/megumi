import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from 'react'
import type { Chapter } from '@/types/library'
import { BookLine, parseBookImageFilename } from './book-line'
import { FavoriteRail, type FavoriteMarker } from './favorite-rail'
import { useParagraphSelection } from './hooks/use-paragraph-selection'
import { ParagraphFavoriteButton } from './paragraph-favorite-button'

// Rail offset for overlay scrollbars (macOS, iOS), clear of the lines' pr-6.
const OVERLAY_SCROLLBAR_RAIL_OFFSET_PX = 8
const MARKER_LABEL_LENGTH = 40
// Slack for fractional scroll offsets when checking the end of the text.
const END_SLOP_PX = 2

function topVisibleLine(scroller: HTMLElement, text: HTMLElement) {
  const items = text.children
  const top = scroller.scrollTop
  // Scrolled to the end: the last line counts as reached, so a finished book
  // reads 100% (its top line would stay a screen short).
  if (
    top > 0 &&
    top + scroller.clientHeight >= scroller.scrollHeight - END_SLOP_PX
  ) {
    return items.length ? items.length - 1 : null
  }
  let low = 0
  let high = items.length - 1
  let result: number | null = null
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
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
  favoriteChapters: Chapter[]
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
  const { selection, clear: clearSelection } = useParagraphSelection(
    contentRef,
    (lineIndex) =>
      lineIndex < lines.length && !parseBookImageFilename(lines[lineIndex]),
  )
  const [railRight, setRailRight] = useState(OVERLAY_SCROLLBAR_RAIL_OFFSET_PX)
  // Each line's top and bottom as a share (0-100) of the scroll height, for
  // the rail.
  const [lineSpans, setLineSpans] = useState<{
    tops: number[]
    bottoms: number[]
  } | null>(null)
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
  useImperativeHandle(ref, () => ({ scrollToLine }))

  const reportTopLine = useEffectEvent(() => {
    const scroller = scrollerRef.current
    const text = textRef.current
    if (!scroller || !text) return
    if (scroller.scrollTop === jumpRef.current?.top) return
    jumpRef.current = null
    const lineIndex = topVisibleLine(scroller, text)
    if (lineIndex !== null) onTopLineChange(lineIndex)
  })

  useLayoutEffect(() => {
    // Sit just left of a classic scrollbar; overlay scrollbars take no width.
    const scroller = scrollerRef.current
    if (!scroller) return
    const scrollbarWidth = scroller.offsetWidth - scroller.clientWidth
    setRailRight(
      scrollbarWidth > 0
        ? scrollbarWidth + 1
        : OVERLAY_SCROLLBAR_RAIL_OFFSET_PX,
    )
  }, [])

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

  // Re-measured on every reflow, after restoring a held jump.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const text = textRef.current
    if (!scroller || !text) return
    const measure = () => {
      const total = scroller.scrollHeight
      // A hidden reader measures 0; keep what it had.
      if (!total || !scroller.clientHeight) return
      if (jumpRef.current) scrollToLine(jumpRef.current.line)
      const tops: number[] = []
      const bottoms: number[] = []
      for (const child of text.children) {
        const line = child as HTMLElement
        tops.push((line.offsetTop / total) * 100)
        bottoms.push(((line.offsetTop + line.offsetHeight) / total) * 100)
      }
      setLineSpans({ tops, bottoms })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(text)
    return () => {
      observer.disconnect()
    }
  }, [lines])

  const topOf = (lineIndex: number) => lineSpans?.tops[lineIndex] ?? 0
  const bottomOf = (lineIndex: number) => lineSpans?.bottoms[lineIndex] ?? 0

  const markers: FavoriteMarker[] = []
  if (lineSpans) {
    for (const chapter of favoriteChapters) {
      markers.push({
        key: `chapter-${chapter.lineIndex}`,
        kind: 'chapter',
        lineIndex: chapter.lineIndex,
        top: topOf(chapter.lineIndex),
        bottom: topOf(chapter.lineIndex),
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
      markers.push({
        key: `paragraph-${start}`,
        kind: 'paragraph',
        lineIndex: start,
        top: topOf(start),
        bottom: bottomOf(end),
        label:
          count > 1
            ? `${excerpt(lines[start])}（共 ${count} 段）`
            : excerpt(lines[start]),
      })
    }
  }

  return (
    <div
      ref={contentRef}
      className="book-reader-content relative min-h-0 flex-1"
    >
      <div
        ref={scrollerRef}
        className="scrollbar-visible relative h-full overflow-y-auto"
      >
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
      </div>
      <FavoriteRail
        markers={markers}
        right={railRight}
        onJump={onJump}
      />
      {selection && (
        <ParagraphFavoriteButton
          x={selection.x}
          y={selection.y}
          docked={selection.docked}
          count={selection.lines.length}
          allStarred={selection.lines.every((line) => starredLines.has(line))}
          onToggle={() => {
            onToggleLines(selection.lines)
            clearSelection()
          }}
        />
      )}
    </div>
  )
}
