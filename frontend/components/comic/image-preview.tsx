import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useStarBurst } from '@/components/media-card/star-burst'
import { Button } from '@/components/ui/button'
import { usePressGestures } from '@/hooks/use-press-gestures'
import { SHORTCUTS } from '@/lib/shortcuts'
import type { Image, ImageTagWriter } from '@/types/library'
import { SingleImage } from './comic-image'
import { scheduleOriginal } from './lib/original-queue'

const SWIPE_THRESHOLD = 50
const WHEEL_THRESHOLD = 60
const WHEEL_IDLE_MS = 200
const WHEEL_RISE = 6

interface PageButtonProps {
  label: string
  disabled: boolean
  onClick: () => void
  children: ReactNode
}

// aria-disabled, not disabled: a disabled button drops focus out of the
// dialog, and its arrow keys with it.
function PageButton({ label, disabled, onClick, children }: PageButtonProps) {
  return (
    <Button
      aria-label={label}
      aria-disabled={disabled}
      className="aria-disabled:hover:bg-base h-8 w-8 aria-disabled:cursor-default aria-disabled:opacity-50"
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

interface ImagePreviewProps {
  comicId: string
  images: Image[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  onTags: ImageTagWriter
}

function ImagePreview({
  comicId,
  images,
  index,
  onIndexChange,
  onTags,
  onClose,
}: ImagePreviewProps) {
  const currentImage = images[index]
  const dialogRef = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const starBurst = useStarBurst()

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const opener = document.activeElement
    dialog.showModal()
    // showModal focuses the first button; start on close instead.
    closeRef.current?.focus()
    return () => {
      dialog.close()
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true })
    }
  }, [])

  const toggleStar = () => {
    if (!currentImage) return
    const starred = !currentImage.starred
    void onTags(comicId, currentImage.path, { starred })
    return starred
  }

  const goPrev = () => {
    if (index <= 0) return
    onIndexChange(index - 1)
  }
  const goNext = () => {
    if (index >= images.length - 1) return
    onIndexChange(index + 1)
  }

  const gestures = usePressGestures({
    onTap: onClose,
    onDoubleTap: (press) => {
      const starred = toggleStar()
      if (starred !== undefined) starBurst.show(press.x, press.y, starred)
    },
  })

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey
    )
      return

    switch (event.code) {
      case SHORTCUTS.prevImage:
        event.preventDefault()
        goPrev()
        break
      case SHORTCUTS.nextImage:
        event.preventDefault()
        goNext()
        break
      case SHORTCUTS.toggleImageStarred:
        if (!event.repeat) toggleStar()
        break
    }
  }

  const wheelRef = useRef({
    dx: 0,
    flipped: false,
    peak: 0,
    trough: 0,
    timer: 0,
  })
  const handleWheel = useEffectEvent((e: WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    // Also keeps the browser's own swipe from going back / forward in history.
    e.preventDefault()
    const wheel = wheelRef.current
    const step = Math.abs(e.deltaX)
    clearTimeout(wheel.timer)
    wheel.timer = window.setTimeout(() => {
      wheel.dx = 0
      wheel.flipped = false
    }, WHEEL_IDLE_MS)
    if (wheel.flipped) {
      const swipingAgain =
        wheel.trough <= wheel.peak / 2 && step >= wheel.trough * 2 + WHEEL_RISE
      if (!swipingAgain) {
        if (step > wheel.peak) {
          wheel.peak = step
          wheel.trough = step
        } else {
          wheel.trough = Math.min(wheel.trough, step)
        }
        return
      }
      wheel.dx = 0
      wheel.flipped = false
    }
    wheel.dx += e.deltaX
    if (Math.abs(wheel.dx) < WHEEL_THRESHOLD) return
    wheel.flipped = true
    wheel.peak = step
    wheel.trough = step
    // Positive deltaX (fingers moving left) goes to the next page.
    if (wheel.dx > 0) goNext()
    else goPrev()
  })

  // Not React's onWheel: that listener is passive and cannot preventDefault.
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const wheel = wheelRef.current
    dialog.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      dialog.removeEventListener('wheel', handleWheel)
      clearTimeout(wheel.timer)
    }
  }, [])

  // Neighbors' thumbnails load at once; their originals queue behind the
  // current one. Flipping on or closing drops the ones not started yet; the
  // started ones finish (the next page may be one) without holding a slot.
  useEffect(() => {
    const neighbors = [images[index + 1], images[index - 1], images[index + 2]]
    const cancels: (() => void)[] = []
    neighbors.forEach((neighbor, rank) => {
      if (!neighbor) return
      new window.Image().src = neighbor.thumbnail
      let started = false
      const job = scheduleOriginal(false, rank, () => {
        started = true
        const img = new window.Image()
        // Always async, so `job` is assigned by then.
        img.onload = img.onerror = () => {
          job.finish()
        }
        img.src = neighbor.url
      })
      cancels.push(() => {
        if (started) job.update(false, Infinity)
        else job.finish()
      })
    })
    return () => {
      for (const cancel of cancels) cancel()
    }
  }, [index, images])

  // Horizontal touch swipe flips pages; mostly vertical drags are ignored.
  const handleTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touchStartRef.current = { x: t.clientX, y: t.clientY }
  }
  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current
    touchStartRef.current = null
    if (!start) return

    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= Math.abs(dy)) return

    if (dx < 0) goNext()
    else goPrev()
  }

  if (!currentImage) return null

  return (
    <dialog
      ref={dialogRef}
      aria-label="图片预览"
      className="bg-base text-text fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-none"
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div className="flex h-full flex-col">
        <div
          className="relative min-h-0 flex-1 touch-manipulation"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={() => {
            touchStartRef.current = null
          }}
          {...gestures}
        >
          <SingleImage
            key={currentImage.path}
            comicId={comicId}
            image={currentImage}
            onTags={onTags}
          />
          {starBurst.node}
        </div>
        <div className="bg-base grid h-11 shrink-0 grid-cols-[1fr_auto_1fr] items-center border-t px-3">
          <div className="col-start-2 flex items-center gap-1">
            <PageButton label="上一页" disabled={index === 0} onClick={goPrev}>
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </PageButton>
            <span
              className="text-subtle min-w-16 text-center text-xs tabular-nums"
              role="status"
            >
              <span className="sr-only">
                第 {index + 1} 页，共 {images.length} 页
              </span>
              <span aria-hidden="true">
                {index + 1} / {images.length}
              </span>
            </span>
            <PageButton
              label="下一页"
              disabled={index === images.length - 1}
              onClick={goNext}
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </PageButton>
          </div>
          <Button
            ref={closeRef}
            aria-label="关闭图片预览"
            className="h-8 w-8 justify-self-end"
            onClick={onClose}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </dialog>
  )
}

interface ImagePreviewOverlayProps {
  comicId: string
  images: Image[]
  active: boolean
  // Index of the previewed page; < 0 keeps the overlay closed.
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  onTags: ImageTagWriter
}

export function ImagePreviewOverlay({
  comicId,
  images,
  active,
  index,
  onIndexChange,
  onClose,
  onTags,
}: ImagePreviewOverlayProps) {
  const isVisible = active && index >= 0 && Boolean(images[index])

  if (!isVisible) return null

  return (
    <ImagePreview
      comicId={comicId}
      images={images}
      index={index}
      onIndexChange={onIndexChange}
      onTags={onTags}
      onClose={onClose}
    />
  )
}
