import { useMemo, useState } from 'react'
import { VirtuosoGrid } from 'react-virtuoso'
import { COVER_GRID_CLASS } from '@/components/media-card/grid-item'
import { usePanelNav } from '@/hooks/use-panel-nav'
import { selectOrderedByTag } from '@/lib/library-queries'
import { cn, LIST_COLUMN_CLASS } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useUIStore } from '@/store/ui'
import type { Library } from '@/types/library'
import { VideoCard } from './video-card'
import { VideoPanel } from './video-panel'

interface VideoLibraryProps {
  selectedLibrary: Library
}

export function VideoLibrary({ selectedLibrary }: VideoLibraryProps) {
  const { readerVisible, middleClass, readerClass, openReader } = usePanelNav()
  const [playRequest, setPlayRequest] = useState(0)
  const setNavStatus = useUIStore((state) => state.setNavStatus)
  const videoId = useUIStore(
    (state) => state.navStatus[selectedLibrary.id]?.videoId ?? '',
  )
  const videoIds = useLibraryStore(
    (state) => state.libraryVideos[selectedLibrary.id],
  )
  const videosById = useLibraryStore((state) => state.videos)
  const videos = useMemo(
    () => selectOrderedByTag(videoIds, videosById),
    [videoIds, videosById],
  )
  const updateVideoTags = useLibraryStore((state) => state.updateVideoTags)

  const selectVideo = (id: string) => {
    if (id !== videoId) setNavStatus(selectedLibrary.id, { videoId: id })
    setPlayRequest((request) => request + 1)
    openReader()
  }

  return (
    <div className="flex h-full w-full">
      <div
        className={cn(
          'min-h-0 flex-col border-r',
          LIST_COLUMN_CLASS,
          middleClass,
        )}
      >
        <div className="bg-base text-subtle flex h-8 items-center justify-end border-b px-3 text-xs">
          <span>VIDEOS ({videos.length})</span>
        </div>
        <VirtuosoGrid
          aria-label="视频列表"
          className="flex-1"
          data={videos}
          computeItemKey={(_index, item) => item.id}
          itemContent={(_index, item) => (
            <VideoCard
              video={item}
              isSelected={videoId === item.id}
              onClick={selectVideo}
              onTags={updateVideoTags}
            />
          )}
          listClassName={COVER_GRID_CLASS}
          increaseViewportBy={600}
        />
      </div>

      <VideoPanel
        videoId={videoId}
        className={readerClass}
        readerVisible={readerVisible}
        playRequest={playRequest}
      />
    </div>
  )
}
