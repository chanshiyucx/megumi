import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { BookImage, Clapperboard, LibraryBig, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { openMiddleOnPhone } from '@/hooks/use-panel-nav'
import { cn } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useUIStore } from '@/store/ui'
import {
  FAVORITES_LIBRARY_ID,
  LibraryType,
  type Library,
} from '@/types/library'
import { ThemeSwitcher } from './theme-switcher'

const LibraryIcon = {
  [LibraryType.book]: LibraryBig,
  [LibraryType.comic]: BookImage,
  [LibraryType.video]: Clapperboard,
}

const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 8 } }
const NAV_BUTTON_CLASS =
  'h-8 w-full justify-start gap-2 rounded-none px-4 transition-colors duration-300'

interface SortableLibraryItemProps {
  library: Library
  isSelected: boolean
  onSelect: (library: Library) => void
}

function SortableLibraryItem({
  library,
  isSelected,
  onSelect,
}: SortableLibraryItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: library.id })

  const style = {
    transform: transform
      ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
      : undefined,
    transition,
  }

  const Icon = LibraryIcon[library.type]

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'hover:bg-overlay group flex h-8 w-full items-center transition-colors',
        isSelected && 'bg-overlay text-love',
        isDragging && 'z-10 opacity-80',
      )}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`拖动排序 ${library.name}`}
        className="focus-visible:outline-love flex h-8 shrink-0 cursor-grab touch-none items-center pr-1 pl-4 focus-visible:outline-2 focus-visible:-outline-offset-2 active:cursor-grabbing"
      >
        <Icon aria-hidden="true" className="h-4 w-4" />
      </button>
      <Button
        aria-current={isSelected ? 'page' : undefined}
        className="h-8 min-w-0 flex-1 justify-start rounded-none bg-transparent pr-4 pl-1 text-inherit hover:bg-transparent"
        onClick={() => {
          onSelect(library)
        }}
      >
        <span className="truncate">{library.name}</span>
      </Button>
    </div>
  )
}

export function Sidebar() {
  const isSidebarCollapsed = useUIStore((s) => s.isSidebarCollapsed)
  const selectedLibraryId = useUIStore((s) => s.selectedLibraryId)
  const setSelectedLibraryId = useUIStore((s) => s.setSelectedLibraryId)

  const libraries = useLibraryStore((s) => s.libraries)
  const refreshCurrentResource = useLibraryStore(
    (s) => s.refreshCurrentResource,
  )
  const reorderLibrary = useLibraryStore((s) => s.reorderLibrary)

  const librariesList = Object.values(libraries).sort(
    (a, b) => a.sortOrder - b.sortOrder,
  )
  const libraryIds = librariesList.map((lib) => lib.id)

  const sensors = useSensors(useSensor(PointerSensor, POINTER_SENSOR_OPTIONS))

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = libraryIds.indexOf(String(active.id))
    const to = libraryIds.indexOf(String(over.id))
    if (from !== -1 && to !== -1)
      reorderLibrary(arrayMove(libraryIds, from, to))
  }

  const handleSelect = (library: Library) => {
    setSelectedLibraryId(library.id)
    openMiddleOnPhone()
  }

  const handleSelectFavorites = () => {
    setSelectedLibraryId(FAVORITES_LIBRARY_ID)
    openMiddleOnPhone()
  }

  return (
    <aside
      aria-label="库侧边栏"
      className={cn(
        'bg-base h-full min-h-0 w-full flex-col border-r md:w-56',
        isSidebarCollapsed ? 'hidden' : 'flex',
      )}
    >
      <ScrollArea
        orientation="vertical"
        aria-label="库列表"
        viewportClassName="min-h-0 flex-1"
      >
        <Button
          aria-current={
            selectedLibraryId === FAVORITES_LIBRARY_ID ? 'page' : undefined
          }
          className={cn(
            NAV_BUTTON_CLASS,
            selectedLibraryId === FAVORITES_LIBRARY_ID &&
              'bg-overlay text-love',
          )}
          onClick={handleSelectFavorites}
        >
          <Star className="h-4 w-4" />
          <span>收藏</span>
        </Button>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={libraryIds}
            strategy={verticalListSortingStrategy}
          >
            {librariesList.map((lib) => (
              <SortableLibraryItem
                key={lib.id}
                library={lib}
                isSelected={selectedLibraryId === lib.id}
                onSelect={handleSelect}
              />
            ))}
          </SortableContext>
        </DndContext>
      </ScrollArea>

      <div className="flex w-full shrink-0 items-center gap-2 p-4">
        <ThemeSwitcher onRefresh={() => void refreshCurrentResource()} />
      </div>
    </aside>
  )
}
