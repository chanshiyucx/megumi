import { useLayoutEffect, useRef, useState } from 'react'

// Smallest click target (h-4); favorites whose targets overlap share one.
const HIT_SIZE_PX = 16
// A one-line favorite in a long book still shows as a visible bar.
const MIN_BAR_PX = 3

export interface FavoriteMarker {
  key: string
  kind: 'chapter' | 'paragraph'
  lineIndex: number
  // 0-100 along the scroll height: where the favorite starts and ends.
  // A chapter is a point (bottom equals top).
  top: number
  bottom: number
  label: string
}

interface MarkerGroup {
  key: string
  // First marker's line; a click jumps here.
  lineIndex: number
  // Click target span, 0-100.
  top: number
  bottom: number
  count: number
  label: string
}

function groupMarkers(markers: FavoriteMarker[], railHeight: number) {
  const sorted = [...markers].sort((a, b) => a.top - b.top)
  const minHit = railHeight > 0 ? (HIT_SIZE_PX / railHeight) * 100 : 0
  const groups: MarkerGroup[] = []
  for (const marker of sorted) {
    // The marker's span, grown around its middle to the smallest target.
    const middle = (marker.top + marker.bottom) / 2
    const top = Math.min(marker.top, middle - minHit / 2)
    const bottom = Math.max(marker.bottom, middle + minHit / 2)
    const group = groups.at(-1)
    if (group && top < group.bottom) {
      group.count += 1
      group.bottom = Math.max(group.bottom, bottom)
      group.label += `\n${marker.label}`
      continue
    }
    groups.push({
      key: marker.key,
      lineIndex: marker.lineIndex,
      top,
      bottom,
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
  markers: FavoriteMarker[]
  right: number
  onJump: (lineIndex: number) => void
}

export function FavoriteRail({
  markers,
  right,
  onJump,
}: FavoriteRailProps) {
  const railRef = useRef<HTMLDivElement>(null)
  const [railHeight, setRailHeight] = useState(0)
  const hasMarkers = markers.length > 0
  const groups = groupMarkers(markers, railHeight)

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
      {/* Each favorite drawn where it lies; the buttons below take clicks. */}
      {markers.map((marker) =>
        marker.kind === 'chapter' ? (
          <span
            key={marker.key}
            aria-hidden="true"
            className="bg-gold absolute left-1/2 h-0.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{ top: `${marker.top}%` }}
          />
        ) : (
          <span
            key={marker.key}
            aria-hidden="true"
            className="bg-love absolute left-1/2 w-1 -translate-x-1/2 rounded-full"
            style={{
              top: `${marker.top}%`,
              height: `max(${MIN_BAR_PX}px, ${marker.bottom - marker.top}%)`,
            }}
          />
        ),
      )}
      {groups.map((group) => (
        <button
          key={group.key}
          type="button"
          title={group.label}
          aria-label={group.label}
          className="pointer-events-auto absolute inset-x-0"
          style={{
            top: `${group.top}%`,
            height: `${group.bottom - group.top}%`,
          }}
          onClick={() => {
            onJump(group.lineIndex)
          }}
        />
      ))}
    </div>
  )
}
