import { useMemo, useState } from 'react'
import { CoverGrid } from '@/components/media-card/cover-grid'
import { usePanelNav } from '@/hooks/use-panel-nav'
import { getOwn } from '@/lib/guards'
import { selectOrderedByTag } from '@/lib/library-queries'
import { cn, LIST_PANEL_CLASS } from '@/lib/style'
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
  const videoIds = useLibraryStore((state) =>
    getOwn(state.libraryVideos, selectedLibrary.id),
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
      <div className={cn(LIST_PANEL_CLASS, middleClass)}>
        <div className="bg-base text-subtle flex h-8 items-center justify-end border-b px-3 text-xs">
          <span>VIDEOS ({videos.length})</span>
        </div>
        <CoverGrid
          label="视频列表"
          items={videos}
          itemKey={(video) => video.id}
          renderItem={(video) => (
            <VideoCard
              video={video}
              isSelected={videoId === video.id}
              onClick={selectVideo}
              onTags={updateVideoTags}
            />
          )}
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
