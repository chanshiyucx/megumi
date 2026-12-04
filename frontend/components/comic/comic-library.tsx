import { ArrowDownAZ, CalendarArrowDown, CalendarArrowUp } from 'lucide-react'
import { useMemo } from 'react'
import { VirtuosoGrid } from 'react-virtuoso'
import { COVER_GRID_CLASS } from '@/components/media-card/grid-item'
import { Button } from '@/components/ui/button'
import { usePanelNav } from '@/hooks/use-panel-nav'
import { selectOrderedComicsForLibrary } from '@/lib/library-queries'
import { cn, LIST_COLUMN_CLASS } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useUIStore } from '@/store/ui'
import type { Comic, ComicLibrarySortMode, Library } from '@/types/library'
import { ComicCard } from './comic-card'
import { ComicPanel } from './comic-panel'

const NEXT_SORT_MODE: Record<ComicLibrarySortMode, ComicLibrarySortMode> = {
  'created-asc': 'created-desc',
  'created-desc': 'title',
  title: 'created-asc',
}

interface ComicLibraryProps {
  selectedLibrary: Library
}

export function ComicLibrary({ selectedLibrary }: ComicLibraryProps) {
  const { readerVisible, middleClass, readerClass, openReader } = usePanelNav()

  const sortMode = useUIStore((s) => s.comicLibrarySortMode)
  const setSortMode = useUIStore((s) => s.setComicLibrarySortMode)
  const setNavStatus = useUIStore((s) => s.setNavStatus)
  const updateComicTags = useLibraryStore((s) => s.updateComicTags)

  const comicId = useUIStore(
    (s) => s.navStatus[selectedLibrary.id]?.comicId ?? '',
  )
  const comicIds = useLibraryStore((s) => s.libraryComics[selectedLibrary.id])
  const comicsById = useLibraryStore((s) => s.comics)
  const comics = useMemo(
    () => selectOrderedComicsForLibrary(comicIds, comicsById, sortMode),
    [comicIds, comicsById, sortMode],
  )

  const cycleSortMode = () => {
    setSortMode(NEXT_SORT_MODE[sortMode])
  }

  const handleSelectComic = (id: string) => {
    if (id !== comicId) {
      setNavStatus(selectedLibrary.id, { comicId: id })
    }
    openReader()
  }

  const renderComicCard = (_index: number, comic: Comic) => (
    <ComicCard
      comic={comic}
      isSelected={comicId === comic.id}
      onClick={handleSelectComic}
      onTags={updateComicTags}
    />
  )

  return (
    <div className="flex h-full w-full">
      <div
        className={cn(
          'min-h-0 flex-col border-r',
          LIST_COLUMN_CLASS,
          middleClass,
        )}
      >
        <div className="bg-base text-subtle flex h-8 items-center justify-between border-b px-3 text-xs">
          <Button
            aria-label="切换漫画排序"
            className="h-6 w-6"
            onClick={cycleSortMode}
          >
            {sortMode === 'created-asc' ? (
              <CalendarArrowDown className="h-4 w-4" />
            ) : sortMode === 'created-desc' ? (
              <CalendarArrowUp className="h-4 w-4" />
            ) : (
              <ArrowDownAZ className="h-4 w-4" />
            )}
          </Button>
          <span>COMICS ({comics.length})</span>
        </div>
        <div aria-label="漫画列表" className="contents">
          <VirtuosoGrid
            className="flex-1"
            data={comics}
            computeItemKey={(_index, item) => item.id}
            itemContent={renderComicCard}
            listClassName={COVER_GRID_CLASS}
            increaseViewportBy={600}
          />
        </div>
      </div>

      <ComicPanel
        comicId={comicId}
        className={readerClass}
        readerVisible={readerVisible}
      />
    </div>
  )
}
