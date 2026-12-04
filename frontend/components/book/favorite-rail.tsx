import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/style'
import { useProgressStore } from '@/store/progress'

// Marker button height (h-4); closer markers merge into one.
const MARKER_SIZE_PX = 16

export interface FavoriteMarker {
  key: string
  kind: 'chapter' | 'paragraph'
  lineIndex: number
  // 0-100 along the scroll height.
  top: number
  label: string
}

interface MarkerGroup {
  key: string
  kind: FavoriteMarker['kind']
  // First marker's line; a click jumps here.
  lineIndex: number
  top: number
  // Last marker's line; the group counts as read once passed.
  lastLineIndex: number
  count: number
  label: string
}

function groupMarkers(markers: FavoriteMarker[], railHeight: number) {
  const sorted = [...markers].sort((a, b) => a.top - b.top)
  const minGap = railHeight > 0 ? (MARKER_SIZE_PX / railHeight) * 100 : 0
  const groups: MarkerGroup[] = []
  for (const marker of sorted) {
    const group = groups.at(-1)
    if (group && marker.top - group.top < minGap) {
      group.count += 1
      group.lastLineIndex = Math.max(group.lastLineIndex, marker.lineIndex)
      group.label += `\n${marker.label}`
      if (marker.kind === 'chapter') group.kind = 'chapter'
      continue
    }
    groups.push({
      key: marker.key,
      kind: marker.kind,
      lineIndex: marker.lineIndex,
      top: marker.top,
      lastLineIndex: marker.lineIndex,
      count: 1,
      label: marker.label,
    })
  }
  for (const group of groups) {
    if (group.count > 1) group.label = `${group.count} 处收藏\n${group.label}`
  }
  return groups
}

interface FavoriteRailProps {
  bookId: string
  markers: FavoriteMarker[]
  // 0-100 position of a line, on the markers' scale.
  topOf: (lineIndex: number) => number
  right: number
  onJump: (lineIndex: number) => void
}

export function FavoriteRail({
  bookId,
  markers,
  topOf,
  right,
  onJump,
}: FavoriteRailProps) {
  const railRef = useRef<HTMLDivElement>(null)
  const [railHeight, setRailHeight] = useState(0)
  // The rail alone follows the position, so scrolling re-renders only it.
  const currentLine = useProgressStore((s) => s.books[bookId]?.current ?? 0)
  const hasMarkers = markers.length > 0
  // Explicit memo: the compiler leaves this uncached, and the rail
  // re-renders while scrolling.
  const groups = useMemo(
    () => groupMarkers(markers, railHeight),
    [markers, railHeight],
  )

  useLayoutEffect(() => {
    const rail = railRef.current
    if (!rail) return
    const observer = new ResizeObserver(() => {
      // A hidden reader measures 0; keep the groups it had.
      if (rail.clientHeight > 0) setRailHeight(rail.clientHeight)
    })
    observer.observe(rail)
    return () => {
      observer.disconnect()
    }
  }, [hasMarkers])

  if (!hasMarkers) return null
  return (
    <div
      ref={railRef}
      aria-label="收藏位置"
      className="pointer-events-none absolute inset-y-2 z-10 w-3"
      style={{ right }}
    >
      <span
        aria-hidden="true"
        className="bg-subtle absolute left-0 h-px w-3"
        style={{ top: `${topOf(currentLine)}%` }}
      />
      {groups.map((group) => (
        <button
          key={group.key}
          type="button"
          title={group.label}
          aria-label={group.label}
          className={cn(
            'pointer-events-auto absolute left-1/2 flex h-4 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center',
            group.lastLineIndex < currentLine && 'opacity-40',
          )}
          style={{ top: `${group.top}%` }}
          onClick={() => {
            onJump(group.lineIndex)
          }}
        >
          <span
            className={cn(
              'rounded-full',
              group.kind === 'chapter'
                ? 'bg-gold h-0.5 w-2.5'
                : group.count > 1
                  ? 'bg-love h-2 w-2'
                  : 'bg-love h-1.5 w-1.5',
              group.kind === 'chapter' && group.count > 1 && 'h-1',
            )}
          />
        </button>
      ))}
    </div>
  )
}
