import { Grid2x2, Rows2, StepForward } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { CoverGrid } from '@/components/media-card/cover-grid'
import { Button } from '@/components/ui/button'
import { ReaderHeader, TagToggleButtons } from '@/components/ui/reader-header'
import { RemoteProgressPrompt } from '@/components/ui/remote-progress-prompt'
import { cn } from '@/lib/style'
import { useUIStore } from '@/store/ui'
import type { JumpRequest } from '@/types/library'
import { GridImage } from './comic-image'
import { ComicImageListStatus } from './comic-image-list-status'
import { ComicStrip, type ComicStripHandle } from './comic-strip'
import { useComicReadingSession } from './hooks/use-comic-reading-session'
import { ImagePreviewOverlay } from './image-preview'

interface ComicPanelProps {
  comicId: string
  className?: string
  readerVisible: boolean
  jumpRequest?: JumpRequest
}

export function ComicPanel({
  comicId,
  className,
  readerVisible,
  jumpRequest,
}: ComicPanelProps) {
  const stripRef = useRef<ComicStripHandle>(null)
  const handledJumpRef = useRef(0)
  // The grid ignores scrollToIndex before measuring, so a jump remounts it.
  const [gridStart, setGridStart] = useState<JumpRequest | null>(null)

  const viewMode = useUIStore((s) => s.comicLibraryViewMode)
  const setViewMode = useUIStore((s) => s.setComicLibraryViewMode)

  const toggleViewMode = () => {
    setViewMode(viewMode === 'grid' ? 'scroll' : 'grid')
  }

  const {
    comic,
    images,
    comicImageStatus,
    retryImages,
    currentIndex,
    previewIndex,
    setPreviewIndex,
    previewActive,
    stripVisible,
    jumpTo,
    trackStripIndex,
    setHoveredIndex,
    closePreview,
    continueReading,
    toggleComicDeleted,
    toggleComicStarred,
    updateComicImageTags,
    remoteLabel,
    jumpToRemote,
    keepLocalPosition,
  } = useComicReadingSession({
    comicId,
    stripRef,
    surface: {
      kind: 'library',
      readerVisible,
      viewMode,
      onToggleViewMode: toggleViewMode,
    },
  })

  const applyJump = useEffectEvent((request: JumpRequest) => {
    handledJumpRef.current = request.seq
    jumpTo(request.index)
    setGridStart(request)
  })

  useEffect(() => {
    if (!jumpRequest || jumpRequest.id !== comicId) return
    if (handledJumpRef.current === jumpRequest.seq || !images.length) return
    applyJump(jumpRequest)
  }, [comicId, images.length, jumpRequest])

  const gridStartForComic = gridStart?.id === comicId ? gridStart : null
  const hasImages = images.length > 0

  return (
    <div className={cn('relative min-h-0 flex-1 flex-col', className)}>
      <ReaderHeader
        title={comic?.title}
        actions={
          <>
            <Button
              className="h-6 w-6"
              onClick={toggleViewMode}
              title={viewMode === 'grid' ? '原图预览' : '网格模式'}
              aria-label={
                viewMode === 'grid' ? '切换为原图预览' : '切换为网格模式'
              }
            >
              {viewMode === 'grid' ? (
                <Rows2 className="h-4 w-4" />
              ) : (
                <Grid2x2 className="h-4 w-4" />
              )}
            </Button>
            <Button
              className="h-6 w-6"
              onClick={continueReading}
              title="继续阅读"
              aria-label="继续阅读"
            >
              <StepForward className="h-4 w-4" />
            </Button>
            {comic && (
              <TagToggleButtons
                starred={comic.starred}
                deleted={comic.deleted}
                onToggleStarred={toggleComicStarred}
                onToggleDeleted={toggleComicDeleted}
              />
            )}
          </>
        }
        status={hasImages ? `${currentIndex + 1} / ${images.length}` : null}
      />
      {comic && !hasImages && (
        <ComicImageListStatus status={comicImageStatus} onRetry={retryImages} />
      )}
      {comic && hasImages && viewMode === 'grid' && (
        <CoverGrid
          key={`${comicId}:${gridStartForComic?.seq ?? 0}`}
          label="图片列表"
          items={images}
          itemKey={(image) => image.path}
          initialIndex={currentIndex}
          listClassName="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))]"
          renderItem={(image) => (
            <GridImage
              comicId={comicId}
              image={image}
              isSelected={currentIndex === image.index}
              revealTags
              onClick={setPreviewIndex}
              onTags={updateComicImageTags}
            />
          )}
        />
      )}
      {comic && hasImages && viewMode === 'scroll' && (
        <ComicStrip
          key={comicId}
          ref={stripRef}
          active={stripVisible}
          className="h-0 flex-auto"
          comicId={comicId}
          images={images}
          initialIndex={currentIndex}
          orientation="vertical"
          onCurrentIndexChange={trackStripIndex}
          onHover={setHoveredIndex}
          onOpen={setPreviewIndex}
          onTags={updateComicImageTags}
        />
      )}

      {remoteLabel && viewMode === 'scroll' && (
        <RemoteProgressPrompt
          label={remoteLabel}
          onJump={jumpToRemote}
          onDismiss={keepLocalPosition}
        />
      )}

      <ImagePreviewOverlay
        comicId={comicId}
        images={images}
        active={previewActive}
        index={previewIndex}
        onIndexChange={setPreviewIndex}
        onClose={closePreview}
        onTags={updateComicImageTags}
      />
    </div>
  )
}
