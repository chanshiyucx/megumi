import { ArrowDownAZ, CalendarArrowDown, CalendarArrowUp } from 'lucide-react'
import { useMemo } from 'react'
import { CoverGrid } from '@/components/media-card/cover-grid'
import { Button } from '@/components/ui/button'
import { usePanelNav } from '@/hooks/use-panel-nav'
import { getOwn } from '@/lib/guards'
import { selectOrderedComicsForLibrary } from '@/lib/library-queries'
import { cn, LIST_PANEL_CLASS } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useUIStore } from '@/store/ui'
import type { ComicLibrarySortMode, Library } from '@/types/library'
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
  const comicIds = useLibraryStore((s) =>
    getOwn(s.libraryComics, selectedLibrary.id),
  )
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

  return (
    <div className="flex h-full w-full">
      <div className={cn(LIST_PANEL_CLASS, middleClass)}>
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
        <CoverGrid
          label="漫画列表"
          items={comics}
          itemKey={(comic) => comic.id}
          renderItem={(comic) => (
            <ComicCard
              comic={comic}
              isSelected={comicId === comic.id}
              onClick={handleSelectComic}
              onTags={updateComicTags}
            />
          )}
        />
      </div>

      <ComicPanel
        comicId={comicId}
        className={readerClass}
        readerVisible={readerVisible}
      />
    </div>
  )
}
