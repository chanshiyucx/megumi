import { SquareMenu } from 'lucide-react'
import { useEffect, useRef, useState, type TransitionEvent } from 'react'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { Button } from '@/components/ui/button'
import { ReaderHeader, TagToggleButtons } from '@/components/ui/reader-header'
import { RemoteProgressPrompt } from '@/components/ui/remote-progress-prompt'
import { useClickOutside } from '@/hooks/use-click-outside'
import { useIsPhone } from '@/hooks/use-is-phone'
import { cn } from '@/lib/style'
import { useUIStore } from '@/store/ui'
import type { Image } from '@/types/library'
import { GridImage } from './comic-image'
import { ComicImageListStatus } from './comic-image-list-status'
import { ComicStrip, type ComicStripHandle } from './comic-strip'
import { useComicReadingSession } from './hooks/use-comic-reading-session'
import { ImagePreviewOverlay } from './image-preview'

interface TableOfContentsProps {
  comicId: string
  images: Image[]
  currentIndex: number
  isCollapsed: boolean
  renderImages: boolean
  onSelect: (index: number) => void
  onClose: () => void
  onTransitionEnd: (e: TransitionEvent<HTMLDivElement>) => void
}

function TableOfContents({
  comicId,
  images,
  currentIndex,
  isCollapsed,
  renderImages,
  onSelect,
  onClose,
  onTransitionEnd,
}: TableOfContentsProps) {
  const listRef = useRef<VirtuosoHandle>(null)
  const tocRef = useRef<HTMLDivElement>(null)

  useClickOutside(tocRef, onClose, !isCollapsed)

  useEffect(() => {
    if (isCollapsed) return
    listRef.current?.scrollToIndex({ index: currentIndex, align: 'center' })
  }, [currentIndex, isCollapsed])

  return (
    <div
      ref={tocRef}
      inert={isCollapsed}
      className={cn(
        'bg-base absolute right-0 bottom-0 left-0 z-100 border-t',
        'transition-[transform,opacity] duration-300 ease-in-out',
        isCollapsed
          ? 'translate-y-full opacity-0'
          : 'translate-y-0 opacity-100',
      )}
      onTransitionEnd={onTransitionEnd}
    >
      {renderImages && (
        <div className="h-37.5">
          <Virtuoso
            ref={listRef}
            aria-label="漫画目录"
            // Horizontal Virtuoso sets no scroller height, unlike vertical.
            className="scrollbar-hide h-full"
            horizontalDirection
            minOverscanItemCount={1}
            data={images}
            computeItemKey={(_index, image) => image.path}
            initialTopMostItemIndex={{ index: currentIndex, align: 'center' }}
            itemContent={(_index, image) => (
              <GridImage
                className="w-25"
                comicId={comicId}
                image={image}
                loading="lazy"
                isSelected={currentIndex === image.index}
                onClick={onSelect}
              />
            )}
          />
        </div>
      )}
    </div>
  )
}

interface ComicReaderProps {
  comicId: string
}

export function ComicReader({ comicId }: ComicReaderProps) {
  const stripRef = useRef<ComicStripHandle>(null)
  const [isTocCollapsed, setTocCollapsed] = useState(true)
  const [renderTocImages, setRenderTocImages] = useState(false)
  const isImmersive = useUIStore((s) => s.isImmersive)
  const isPhone = useIsPhone()

  const handleCloseToc = () => {
    setTocCollapsed(true)
  }

  const toggleToc = () => {
    if (isTocCollapsed) setRenderTocImages(true)
    setTocCollapsed((prev) => !prev)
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
    toggleComicDeleted,
    toggleComicStarred,
    updateComicImageTags,
    remoteProgress,
    jumpToRemote,
    keepLocalPosition,
  } = useComicReadingSession({
    comicId,
    stripRef,
    surface: { kind: 'reader' },
    onToggleToc: toggleToc,
  })

  const handleTocTransitionEnd = (e: TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    if (isTocCollapsed) setRenderTocImages(false)
  }

  // Fallback unmount when transitionend never fires (e.g. reduced motion or
  // background tab switch during close).
  useEffect(() => {
    if (!isTocCollapsed || !renderTocImages) return
    const timer = window.setTimeout(() => {
      setRenderTocImages(false)
    }, 350)
    return () => {
      window.clearTimeout(timer)
    }
  }, [isTocCollapsed, renderTocImages])

  if (!comic) return null

  if (!images.length) {
    return (
      <div className="bg-surface flex h-full w-full flex-col overflow-hidden">
        <ReaderHeader title={comic.title} hidden={isImmersive} />

        <ComicImageListStatus status={comicImageStatus} onRetry={retryImages} />
      </div>
    )
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      <TableOfContents
        comicId={comicId}
        images={images}
        currentIndex={currentIndex}
        isCollapsed={isTocCollapsed}
        renderImages={renderTocImages}
        onSelect={jumpTo}
        onClose={handleCloseToc}
        onTransitionEnd={handleTocTransitionEnd}
      />
      <ReaderHeader
        title={comic.title}
        hidden={isImmersive}
        actions={
          <>
            <Button
              className="hover:bg-overlay h-6 w-6 bg-transparent"
              onClick={toggleToc}
              aria-label={isTocCollapsed ? '展开目录' : '收起目录'}
              aria-expanded={!isTocCollapsed}
              onPointerDown={(e) => {
                e.stopPropagation()
              }}
            >
              <SquareMenu className="h-4 w-4" />
            </Button>
            <TagToggleButtons
              starred={comic.starred}
              deleted={comic.deleted}
              onToggleStarred={toggleComicStarred}
              onToggleDeleted={toggleComicDeleted}
            />
          </>
        }
        status={`${currentIndex + 1} / ${images.length}`}
      />

      <div className="bg-surface flex h-0 flex-1 items-center justify-center overflow-hidden">
        <ComicStrip
          key={comicId}
          ref={stripRef}
          active={stripVisible}
          className="h-full w-full"
          comicId={comicId}
          images={images}
          initialIndex={currentIndex}
          orientation={isPhone ? 'vertical' : 'horizontal'}
          onCurrentIndexChange={trackStripIndex}
          onHover={setHoveredIndex}
          onOpen={setPreviewIndex}
          onTags={updateComicImageTags}
        />
      </div>

      {remoteProgress && (
        <RemoteProgressPrompt
          label={`第 ${remoteProgress.current + 1} / ${remoteProgress.total} 页`}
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
