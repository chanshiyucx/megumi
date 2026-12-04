import { memo, useImperativeHandle, type Ref } from 'react'
import { useStarBurst } from '@/components/media-card/star-burst'
import { usePressGestures, type Press } from '@/hooks/use-press-gestures'
import { cn } from '@/lib/style'
import type { Image, ImageTagWriter } from '@/types/library'
import { ScrollImage } from './comic-image'
import { useComicStrip } from './hooks/use-comic-strip'
import type { ComicStripOrientation, VisibleRange } from './lib/strip-layout'

export interface ComicStripHandle {
  // Last reported page, or the jump target.
  currentIndex: () => number
  jumpTo: (index?: number) => void
  step: (direction: 1 | -1) => void
}

interface ComicStripProps {
  ref?: Ref<ComicStripHandle>
  // On screen (front tab, or uncovered library): only then do its originals
  // load, so a hidden strip can't hold up the visible one's.
  active?: boolean
  comicId: string
  images: Image[]
  initialIndex?: number
  orientation?: ComicStripOrientation
  className?: string
  onCurrentIndexChange?: (index: number) => void
  onHover?: (index: number | null) => void
  onOpen?: (index: number) => void
  onTags: ImageTagWriter
}

interface StripPageProps {
  comicId: string
  image: Image
  orientation: ComicStripOrientation
  start: number
  width: number
  height: number
  urgent: boolean
  rank: number
  onHover?: (index: number | null) => void
  onTags: ImageTagWriter
}

// Pages ahead preload first; the nearest page behind comes after two ahead.
function preloadRank(index: number, range: VisibleRange) {
  if (index > range.inViewEnd) return index - range.inViewEnd
  if (index < range.inViewStart) return range.inViewStart - index + 2
  return 0
}

const StripPage = memo(function StripPage({
  comicId,
  image,
  orientation,
  start,
  width,
  height,
  urgent,
  rank,
  onHover,
  onTags,
}: StripPageProps) {
  return (
    <div
      data-page-index={image.index}
      className={cn(
        'absolute',
        orientation === 'horizontal' ? 'top-0 h-full' : 'left-0 w-full',
      )}
      style={{
        left: orientation === 'horizontal' ? start : 0,
        top: orientation === 'vertical' ? start : 0,
        width,
        height,
      }}
      onMouseEnter={() => onHover?.(image.index)}
      onMouseLeave={() => onHover?.(null)}
    >
      <ScrollImage
        comicId={comicId}
        image={image}
        className="h-full w-full"
        urgent={urgent}
        rank={rank}
        onTags={onTags}
      />
    </div>
  )
})

export function ComicStrip({
  ref,
  active = true,
  comicId,
  images,
  initialIndex = 0,
  orientation = 'horizontal',
  className,
  onCurrentIndexChange,
  onHover,
  onOpen,
  onTags,
}: ComicStripProps) {
  const starBurst = useStarBurst()
  const {
    containerRef,
    currentIndex,
    jumpTo,
    step,
    layout,
    onScroll,
    visibleRange,
    scrollingFast,
  } = useComicStrip({
    images,
    initialIndex,
    orientation,
    onCurrentIndexChange,
  })

  // Hidden, or flying past pages it may skip: no original starts.
  const canLoad = active && !scrollingFast

  useImperativeHandle(ref, () => ({ currentIndex, jumpTo, step }), [
    currentIndex,
    jumpTo,
    step,
  ])

  const pageOf = (press: Press) => {
    const page =
      press.target instanceof Element
        ? press.target.closest<HTMLElement>('[data-page-index]')
        : null
    return page ? images[Number(page.dataset.pageIndex)] : undefined
  }
  const gestures = usePressGestures({
    onTap: (press) => {
      const image = pageOf(press)
      if (image) onOpen?.(image.index)
    },
    onDoubleTap: (press) => {
      const image = pageOf(press)
      if (!image) return
      const starred = !image.starred
      void onTags(comicId, image.path, { starred })
      starBurst.show(press.x, press.y, starred)
    },
  })

  return (
    <div
      ref={containerRef}
      className={cn(
        'scrollbar-hide min-h-0 min-w-0 touch-manipulation',
        orientation === 'horizontal'
          ? 'overflow-x-auto overflow-y-hidden'
          : 'overflow-x-hidden overflow-y-auto',
        className,
      )}
      onScroll={onScroll}
      {...gestures}
    >
      <div
        className="relative"
        style={
          layout
            ? orientation === 'horizontal'
              ? { width: layout.totalSize, height: '100%' }
              : { width: '100%', height: layout.totalSize }
            : undefined
        }
      >
        {layout &&
          images
            .slice(visibleRange.start, visibleRange.end + 1)
            .map((image, offset) => {
              const page = layout.pages[visibleRange.start + offset]
              if (!page) return null

              return (
                <StripPage
                  key={image.path}
                  comicId={comicId}
                  image={image}
                  orientation={orientation}
                  start={page.start}
                  width={page.width}
                  height={page.height}
                  urgent={
                    canLoad &&
                    page.index >= visibleRange.inViewStart &&
                    page.index <= visibleRange.inViewEnd
                  }
                  rank={
                    canLoad ? preloadRank(page.index, visibleRange) : Infinity
                  }
                  onHover={onHover}
                  onTags={onTags}
                />
              )
            })}
      </div>
      {starBurst.node}
    </div>
  )
}
