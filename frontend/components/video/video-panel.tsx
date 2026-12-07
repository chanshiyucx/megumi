import { StepForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ReaderHeader, TagToggleButtons } from '@/components/ui/reader-header'
import { useShortcuts } from '@/hooks/use-shortcuts'
import { SHORTCUTS } from '@/lib/shortcuts'
import { cn } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useTabsStore } from '@/store/tabs'
import { LibraryType } from '@/types/library'
import { VideoPlayer } from './video-player'

interface VideoPanelProps {
  videoId: string
  className?: string
  readerVisible: boolean
  // Bumped by the list on every selection so the player starts playing.
  playRequest: number
}

export function VideoPanel({
  videoId,
  className,
  readerVisible,
  playRequest,
}: VideoPanelProps) {
  const activeTab = useTabsStore((state) => state.activeTab)
  const video = useLibraryStore((state) => state.videos[videoId])
  const updateVideoTags = useLibraryStore((state) => state.updateVideoTags)

  const openTab = () => {
    if (!video || activeTab === video.id) return
    useTabsStore.getState().addTab({
      type: LibraryType.video,
      id: video.id,
      title: video.title,
    })
  }

  useShortcuts((event) => {
    if (activeTab || !readerVisible || !video) return
    switch (event.code) {
      case SHORTCUTS.continueReading:
        openTab()
        break
      case SHORTCUTS.toggleItemDeleted:
        void updateVideoTags(video.id, { deleted: !video.deleted })
        break
      case SHORTCUTS.toggleItemStarred:
        void updateVideoTags(video.id, { starred: !video.starred })
        break
    }
  })

  return (
    <div className={cn('min-h-0 min-w-0 flex-1 flex-col', className)}>
      <ReaderHeader
        title={video?.title}
        actions={
          <>
            <Button
              className="h-6 w-6"
              onClick={openTab}
              title="在标签页中打开"
              aria-label="在标签页中打开"
            >
              <StepForward className="h-4 w-4" />
            </Button>
            {video && (
              <TagToggleButtons
                starred={video.starred}
                deleted={video.deleted}
                onToggleStarred={() =>
                  void updateVideoTags(video.id, { starred: !video.starred })
                }
                onToggleDeleted={() =>
                  void updateVideoTags(video.id, { deleted: !video.deleted })
                }
              />
            )}
          </>
        }
      />
      {video && (
        <VideoPlayer
          key={video.id}
          videoId={video.id}
          active={!activeTab && readerVisible}
          playRequest={playRequest}
        />
      )}
    </div>
  )
}
