import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type RefObject,
} from 'react'

export interface ParagraphSelection {
  lines: number[]
  // Anchor point for the floating button, relative to the container.
  x: number
  y: number
  // Touch screens dock the button at the bottom, clear of the system menu.
  docked: boolean
}

// Half the widest button ("取消收藏 99 段") plus a gap from the reader edge.
const BUTTON_EDGE_MARGIN = 64

function lineElementOf(node: Node) {
  const element = node instanceof Element ? node : node.parentElement
  return element?.closest<HTMLElement>('[data-line-index]') ?? null
}

function clampAxis(value: number, size: number) {
  if (size <= BUTTON_EDGE_MARGIN * 2) return Math.round(size / 2)
  return Math.round(
    Math.min(Math.max(value, BUTTON_EDGE_MARGIN), size - BUTTON_EDGE_MARGIN),
  )
}

export function clampButtonPoint(
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return { x: clampAxis(x, width), y: clampAxis(y, height) }
}

export function sameSelection(
  a: ParagraphSelection | null,
  b: ParagraphSelection | null,
) {
  if (a === b) return true
  if (!a || !b) return false
  if (a.docked !== b.docked || a.lines.length !== b.lines.length) return false
  if (!a.docked && (a.x !== b.x || a.y !== b.y)) return false
  for (let i = 0; i < a.lines.length; i += 1) {
    if (a.lines[i] !== b.lines[i]) return false
  }
  return true
}

/**
 * Tracks the selection inside `containerRef` as the whole paragraphs it touches
 * (elements with `data-line-index`, filtered by `isSelectable`).
 */
export function useParagraphSelection(
  containerRef: RefObject<HTMLElement | null>,
  isSelectable: (lineIndex: number) => boolean,
) {
  const [selection, setSelection] = useState<ParagraphSelection | null>(null)
  const activeRef = useRef<{ active: boolean; docked: boolean }>({
    active: false,
    docked: false,
  })

  const read = useEffectEvent((): ParagraphSelection | null => {
    const container = containerRef.current
    const current = document.getSelection()
    if (!container || !current || !current.rangeCount || current.isCollapsed) {
      return null
    }
    const range = current.getRangeAt(0)
    if (!container.contains(range.commonAncestorContainer)) return null

    const startElement = lineElementOf(range.startContainer)
    const endElement = lineElementOf(range.endContainer)
    if (!startElement || !endElement) return null

    const start = Number(startElement.dataset.lineIndex)
    let end = Number(endElement.dataset.lineIndex)
    if (end > start) {
      // A selection that stops at the very start of a paragraph (triple-click,
      // or dragging just past a line end) does not include that paragraph.
      const probe = document.createRange()
      probe.setStart(endElement, 0)
      probe.setEnd(range.endContainer, range.endOffset)
      if (!probe.toString()) end -= 1
    }

    const lines: number[] = []
    for (let line = start; line <= end; line += 1) {
      if (isSelectable(line)) lines.push(line)
    }
    if (!lines.length) return null

    const docked = window.matchMedia('(pointer: coarse)').matches
    if (docked) {
      return { lines, x: 0, y: 0, docked: true }
    }

    const rect = range.getBoundingClientRect()
    const box = container.getBoundingClientRect()
    const point = clampButtonPoint(
      rect.left + rect.width / 2 - box.left,
      rect.top - box.top,
      box.width,
      box.height,
    )
    return { lines, ...point, docked: false }
  })

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    let frame: number | null = null
    const schedule = () => {
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        const next = read()
        activeRef.current = {
          active: next !== null,
          docked: next?.docked ?? false,
        }
        setSelection((prev) => (sameSelection(prev, next) ? prev : next))
      })
    }
    const handleScroll = () => {
      // Scrolling never creates a selection and never moves a docked button.
      if (!activeRef.current.active || activeRef.current.docked) return
      schedule()
    }

    document.addEventListener('selectionchange', schedule)
    // Capture: scroll events don't bubble from the inner scroller.
    container.addEventListener('scroll', handleScroll, {
      capture: true,
      passive: true,
    })
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', schedule)
      container.removeEventListener('scroll', handleScroll, { capture: true })
    }
  }, [containerRef])

  const clear = () => {
    document.getSelection()?.removeAllRanges()
    activeRef.current = { active: false, docked: false }
    setSelection(null)
  }

  return { selection, clear }
}
