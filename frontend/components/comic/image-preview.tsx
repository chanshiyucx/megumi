import { X } from 'lucide-react'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from 'react'
import { useStarBurst } from '@/components/media-card/star-burst'
import { Button } from '@/components/ui/button'
import { usePressGestures } from '@/hooks/use-press-gestures'
import { SHORTCUTS } from '@/lib/shortcuts'
import type { FileTags, Image } from '@/types/library'
import { SingleImage } from './comic-image'

const SWIPE_THRESHOLD = 50
// A trackpad swipe flips once its horizontal scroll reaches this. The rest of
// the gesture (momentum) is ignored until WHEEL_IDLE_MS of quiet, or until
// the delta rises again after fading (WHEEL_RISE), which means a new swipe.
const WHEEL_THRESHOLD = 60
const WHEEL_IDLE_MS = 200
const WHEEL_RISE = 6

interface ImagePreviewProps {
  comicId: string
  images: Image[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  onTags: (id: string, imageKey: string, tags: FileTags) => Promise<void>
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
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const starBurst = useStarBurst()

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const opener = document.activeElement
    dialog.showModal()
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
        wheel.trough <= wheel.peak / 2 &&
        step >= wheel.trough * 2 + WHEEL_RISE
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

  // Preload two pages ahead and one back, thumbnails first.
  useEffect(() => {
    if (index < 0) return
    const neighbors = [images[index + 1], images[index + 2], images[index - 1]]
    for (const key of ['thumbnail', 'url'] as const) {
      for (const neighbor of neighbors) {
        if (!neighbor) continue
        const img = new window.Image()
        img.src = neighbor[key]
      }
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
      <Button
        aria-label="关闭图片预览"
        className="bg-base/90 absolute right-3 bottom-3 z-20 h-8 w-8 shadow"
        onClick={onClose}
      >
        <X className="h-5 w-5" />
      </Button>
      <div
        className="relative flex h-full w-full touch-manipulation flex-col"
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
  onTags: (id: string, imageKey: string, tags: FileTags) => Promise<void>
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
