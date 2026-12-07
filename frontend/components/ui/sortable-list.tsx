import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  restrictToHorizontalAxis,
  restrictToVerticalAxis,
} from '@dnd-kit/modifiers'
import {
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import type { ReactNode } from 'react'

// A press must travel this far to start a drag, so clicks still click.
const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 8 } }

const AXIS = {
  horizontal: {
    modifiers: [restrictToHorizontalAxis],
    strategy: horizontalListSortingStrategy,
  },
  vertical: {
    modifiers: [restrictToVerticalAxis],
    strategy: verticalListSortingStrategy,
  },
}

interface SortableListProps {
  axis: keyof typeof AXIS
  ids: string[]
  // `id` was dropped over `overId`; never called for a drop in place.
  onMove: (id: string, overId: string) => void
  children: ReactNode
}

/** Drag-to-reorder along one axis; items render with `useSortableItem`. */
export function SortableList({
  axis,
  ids,
  onMove,
  children,
}: SortableListProps) {
  const sensors = useSensors(useSensor(PointerSensor, POINTER_SENSOR_OPTIONS))
  const { modifiers, strategy } = AXIS[axis]

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id)
      onMove(String(active.id), String(over.id))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={modifiers}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={ids} strategy={strategy}>
        {children}
      </SortableContext>
    </DndContext>
  )
}

/** `useSortable` plus the inline style that moves the item while dragging. */
export function useSortableItem(id: string) {
  const { transform, transition, ...sortable } = useSortable({ id })
  const style = {
    transform: transform
      ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
      : undefined,
    transition,
  }
  return { ...sortable, style }
}
