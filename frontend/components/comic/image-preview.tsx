import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
} from 'react'
import { useStarBurst } from '@/components/media-card/star-burst'
import { usePressGestures } from '@/hooks/use-press-gestures'
import { SHORTCUTS, shouldIgnoreShortcut } from '@/lib/shortcuts'
import type { Image, ImageTagWriter } from '@/types/library'
import { SingleImage } from './comic-image'
import { scheduleOriginal } from './lib/original-queue'
import {
  classifyTouchSwipe,
  createWheelFlipDetector,
  createWheelTailAbsorber,
  WHEEL_IDLE_MS,
} from './lib/preview-gestures'

function isZoomed() {
  return (window.visualViewport?.scale ?? 1) > 1.01
}

function absorbClosingWheelMomentum(initialStep: number) {
  const shouldAbsorb = createWheelTailAbsorber(initialStep)
  let timer = 0

  const cleanup = () => {
    clearTimeout(timer)
    window.removeEventListener('wheel', onWheel, true)
    window.removeEventListener('pointerdown', cleanup, true)
    window.removeEventListener('keydown', cleanup, true)
  }

  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || !shouldAbsorb(e.deltaX, e.deltaY, e.deltaMode)) {
      cleanup()
      return
    }
    e.preventDefault()
    clearTimeout(timer)
    timer = window.setTimeout(cleanup, WHEEL_IDLE_MS)
  }

  window.addEventListener('wheel', onWheel, { passive: false, capture: true })
  window.addEventListener('pointerdown', cleanup, { capture: true })
  window.addEventListener('keydown', cleanup, { capture: true })
  timer = window.setTimeout(cleanup, WHEEL_IDLE_MS)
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
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const starBurst = useStarBurst()

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const opener = document.activeElement
    dialog.showModal()
    // showModal would focus the image's tag buttons; hold focus on the dialog.
    dialog.focus()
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

  // Preview never closes on tap (swipe down or Esc closes), so double-tapping
  // to star can never misfire as closing.
  const gestures = usePressGestures({
    onDoubleTap: (press) => {
      const starred = toggleStar()
      if (starred !== undefined) starBurst.show(press.x, press.y, starred)
    },
  })

  const handleKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (shouldIgnoreShortcut(event.nativeEvent, { allowInDialog: true })) return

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
    detector: createWheelFlipDetector(),
    timer: 0,
  })
  const handleWheel = useEffectEvent((e: WheelEvent) => {
    // Skip pinch-zoom (ctrlKey) and zoomed-in panning so browser gestures work.
    if (e.ctrlKey || isZoomed()) return
    // Keeps browser history swipe and background page scroll from firing.
    e.preventDefault()
    const wheel = wheelRef.current
    clearTimeout(wheel.timer)
    wheel.timer = window.setTimeout(() => {
      wheel.detector.reset()
    }, WHEEL_IDLE_MS)
    const action = wheel.detector.feed(e.deltaX, e.deltaY, e.deltaMode)
    if (action === 'next') goNext()
    else if (action === 'prev') goPrev()
    else if (action === 'close') {
      absorbClosingWheelMomentum(-e.deltaY)
      onClose()
    }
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

  // Depend on neighbor URLs (not the `images` array reference) so starring a
  // page never cancels and restarts neighbor preloads.
  const next1 = images[index + 1]
  const prev1 = images[index - 1]
  const next2 = images[index + 2]
  const next1Url = next1?.url ?? ''
  const next1Thumb = next1?.thumbnail ?? ''
  const prev1Url = prev1?.url ?? ''
  const prev1Thumb = prev1?.thumbnail ?? ''
  const next2Url = next2?.url ?? ''
  const next2Thumb = next2?.thumbnail ?? ''

  // Neighbors' thumbnails load at once; their originals queue behind the
  // current one. Flipping on or closing drops the ones not started yet; the
  // started ones finish (the next page may be one) without holding a slot.
  useEffect(() => {
    const neighbors = [
      { url: next1Url, thumbnail: next1Thumb },
      { url: prev1Url, thumbnail: prev1Thumb },
      { url: next2Url, thumbnail: next2Thumb },
    ]
    const cancels: (() => void)[] = []
    neighbors.forEach((neighbor, rank) => {
      if (!neighbor.url) return
      if (neighbor.thumbnail) new window.Image().src = neighbor.thumbnail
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
  }, [next1Url, next1Thumb, prev1Url, prev1Thumb, next2Url, next2Thumb])

  // Horizontal touch swipe flips pages; downward swipe closes preview.
  // Skip swipe actions while the page is pinch-zoomed so panning works.
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || isZoomed()) {
      touchStartRef.current = null
      return
    }
    if (e.target instanceof Element && e.target.closest('button')) {
      touchStartRef.current = null
      return
    }
    const t = e.touches[0]
    touchStartRef.current = { x: t.clientX, y: t.clientY }
  }
  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length > 1) touchStartRef.current = null
  }
  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current
    touchStartRef.current = null
    if (!start || isZoomed()) return

    const t = e.changedTouches[0]
    const action = classifyTouchSwipe(t.clientX - start.x, t.clientY - start.y)
    if (action === 'next') goNext()
    else if (action === 'prev') goPrev()
    else if (action === 'close') onClose()
  }

  if (!currentImage) return null

  return (
    <dialog
      ref={dialogRef}
      aria-label="图片预览"
      tabIndex={-1}
      className="bg-base text-text fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-none outline-none"
      onKeyDown={handleKeyDown}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        className="relative h-full w-full touch-manipulation"
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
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
