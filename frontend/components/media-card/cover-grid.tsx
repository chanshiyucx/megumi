import type { ReactNode } from 'react'
import { VirtuosoGrid } from 'react-virtuoso'

// Three columns on iPad, four on desktop; phones fit as many 128px as possible.
export const COVER_GRID_CLASS =
  'grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] md:grid-cols-3 min-[87.5rem]:grid-cols-4'

interface CoverGridProps<T> {
  label: string
  items: readonly T[]
  itemKey: (item: T) => string
  renderItem: (item: T) => ReactNode
  listClassName?: string
  initialIndex?: number
}

/** A virtualized grid of covers or page thumbnails filling its column. */
export function CoverGrid<T>({
  label,
  items,
  itemKey,
  renderItem,
  listClassName = COVER_GRID_CLASS,
  initialIndex,
}: CoverGridProps<T>) {
  return (
    <VirtuosoGrid
      aria-label={label}
      className="flex-1"
      data={items}
      computeItemKey={(_index, item) => itemKey(item)}
      itemContent={(_index, item) => renderItem(item)}
      initialTopMostItemIndex={initialIndex}
      listClassName={listClassName}
      increaseViewportBy={600}
    />
  )
}
