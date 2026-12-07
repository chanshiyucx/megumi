import { LoaderCircle, RotateCw } from 'lucide-react'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { GridItem } from '@/components/media-card/grid-item'
import { useMouseHover } from '@/components/media-card/hooks/use-tag-reveal'
import { TagOverlay } from '@/components/media-card/tag-overlay'
import { stopPointerProps } from '@/hooks/use-press-gestures'
import { cn } from '@/lib/style'
import type { Image, ImageTagWriter } from '@/types/library'
import { scheduleOriginal, type OriginalJob } from './lib/original-queue'

// Retry delays for a failed page image; the thumbnail stays up meanwhile.
const RETRY_DELAYS_MS = [1000, 3000]

interface ImageProps {
  comicId: string
  image: Image
  onTags?: ImageTagWriter
}

interface GridImageProps extends ImageProps {
  onClick: (index: number) => void
  isSelected?: boolean
  className?: string
  loading?: 'eager' | 'lazy'
  revealTags?: boolean
}

function useImageTags(comicId: string, image: Image, onTags?: ImageTagWriter) {
  const { hovered, hoverProps } = useMouseHover()
  const onStar = onTags
    ? () => {
        void onTags(comicId, image.path, { starred: !image.starred })
      }
    : undefined
  return {
    hoverProps,
    controls: {
      open: hovered,
      title: image.filename,
      starred: image.starred,
      onStar,
    },
  }
}

function safeDimensions(image: Image) {
  return {
    width: Math.max(1, image.width),
    height: Math.max(1, image.height),
  }
}

export function GridImage({
  comicId,
  image,
  onClick,
  isSelected,
  className,
  onTags,
  revealTags,
  loading,
}: GridImageProps) {
  const toggleStar = () => {
    void onTags?.(comicId, image.path, { starred: !image.starred })
  }

  return (
    <GridItem
      className={className}
      title={image.filename}
      cover={image.thumbnail}
      starred={image.starred}
      isSelected={isSelected}
      revealTags={revealTags}
      loading={loading}
      onClick={() => onClick(image.index)}
      onStar={onTags ? toggleStar : undefined}
    />
  )
}

interface OriginalImageProps {
  url: string
  alt: string
  urgent: boolean
  loaded: boolean
  onLoad: () => void
  onError: () => void
}

/**
 * One request for an original. The effect owns `src`: unmounting before the
 * load drops it, which cancels the download (a detached <img> would go on).
 */
function OriginalImage({
  url,
  alt,
  urgent,
  loaded,
  onLoad,
  onError,
}: OriginalImageProps) {
  const ref = useRef<HTMLImageElement>(null)
  const showCached = useEffectEvent(onLoad)

  useLayoutEffect(() => {
    const img = ref.current
    if (!img) return
    img.src = url
    if (img.complete && img.naturalWidth > 0) showCached()
    return () => {
      if (!img.complete) img.removeAttribute('src')
    }
  }, [url])

  return (
    <img
      ref={ref}
      alt={alt}
      decoding="async"
      fetchPriority={urgent ? 'high' : 'low'}
      onLoad={onLoad}
      onError={onError}
      className={cn(
        'absolute inset-0 block h-full w-full object-contain transition-opacity duration-100 [-webkit-touch-callout:default]',
        loaded ? 'opacity-100' : 'opacity-0',
      )}
    />
  )
}

interface ProgressiveImageProps {
  image: Image
  urgent?: boolean
  rank?: number
}

function ProgressiveImage({
  image,
  urgent = true,
  rank = 0,
}: ProgressiveImageProps) {
  const url = image.url
  const [startedUrl, setStartedUrl] = useState('')
  const [loadedUrl, setLoadedUrl] = useState('')
  const [failedUrl, setFailedUrl] = useState('')
  const [attempt, setAttempt] = useState({ url, retries: 0 })
  // Bumped by every retry, which queues the original again.
  const [round, setRound] = useState(0)
  const retries = attempt.url === url ? attempt.retries : 0
  const retryTimerRef = useRef<number | null>(null)
  const jobRef = useRef<OriginalJob | null>(null)
  // Tracks synchronous cached loads from child OriginalImage's useLayoutEffect
  // so our scheduling useEffect never leaks a zombie urgent job into the queue.
  const loadedUrlRef = useRef('')

  const started = urgent || startedUrl === url
  const loaded = loadedUrl === url
  const failed = failedUrl === url

  const schedule = useEffectEvent(() =>
    scheduleOriginal(urgent, rank, () => {
      setStartedUrl(url)
    }),
  )

  // One job per URL and retry round: a refresh that re-versions the page
  // starts over.
  useEffect(() => {
    if (loadedUrlRef.current === url) return
    const job = schedule()
    jobRef.current = job
    return () => {
      job.finish()
      jobRef.current = null
      loadedUrlRef.current = ''
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
    }
  }, [url, round])

  useEffect(() => {
    jobRef.current?.update(urgent, rank)
  }, [urgent, rank])

  const markLoaded = () => {
    loadedUrlRef.current = url
    setLoadedUrl(url)
    jobRef.current?.finish()
    jobRef.current = null
  }

  const requeue = (nextRetries: number) => {
    loadedUrlRef.current = ''
    setStartedUrl('')
    setAttempt({ url, retries: nextRetries })
    setRound((value) => value + 1)
  }

  // The slot is freed at once: nothing downloads while a retry waits.
  const handleError = () => {
    jobRef.current?.finish()
    jobRef.current = null
    if (retries >= RETRY_DELAYS_MS.length) {
      setFailedUrl(url)
      return
    }
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null
      requeue(retries + 1)
    }, RETRY_DELAYS_MS[retries])
  }

  const retry = () => {
    setFailedUrl('')
    requeue(0)
  }

  return (
    <>
      <div
        aria-hidden="true"
        className="bg-overlay absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url("${image.thumbnail}")` }}
      />
      {started && !failed && (
        <OriginalImage
          // A new element requests the image again; the same one would not.
          key={`${url}#${retries}`}
          url={url}
          alt={image.filename}
          urgent={urgent}
          loaded={loaded}
          onLoad={markLoaded}
          onError={handleError}
        />
      )}
      {urgent && started && !loaded && !failed && (
        <div
          role="status"
          aria-label="原图加载中"
          className="animate-delayed-fade-in pointer-events-none absolute bottom-2 left-2 z-10 rounded-full bg-black/50 p-1.5 text-white"
        >
          <LoaderCircle className="h-4 w-4 animate-spin" />
        </div>
      )}
      {failed && (
        <button
          type="button"
          className="absolute bottom-2 left-2 z-10 flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-xs text-white"
          {...stopPointerProps}
          onClick={(event) => {
            event.stopPropagation()
            retry()
          }}
        >
          <RotateCw className="h-3.5 w-3.5" />
          原图加载失败，重试
        </button>
      )}
    </>
  )
}

export function SingleImage({ comicId, image, onTags }: ImageProps) {
  const { hoverProps, controls } = useImageTags(comicId, image, onTags)
  const { width, height } = safeDimensions(image)

  return (
    <figure
      className="flex h-full w-full items-center justify-center"
      style={{ containerType: 'size' }}
    >
      <div
        {...hoverProps}
        className="group relative"
        style={{
          aspectRatio: `${width} / ${height}`,
          width: `min(100cqw, calc(100cqh * ${width / height}))`,
        }}
      >
        <ProgressiveImage image={image} />
        <TagOverlay layout="bar" {...controls} />
      </div>
    </figure>
  )
}

interface ScrollImageProps extends ImageProps {
  className?: string
  urgent?: boolean
  rank?: number
}

export function ScrollImage({
  comicId,
  image,
  onTags,
  className = 'h-full',
  urgent,
  rank,
}: ScrollImageProps) {
  const { hoverProps, controls } = useImageTags(comicId, image, onTags)
  const { width, height } = safeDimensions(image)

  return (
    <figure
      className={cn('group relative shrink-0', className)}
      style={{
        aspectRatio: `${width} / ${height}`,
      }}
      {...hoverProps}
    >
      <ProgressiveImage image={image} urgent={urgent} rank={rank} />
      <TagOverlay layout="bar" {...controls} />
    </figure>
  )
}
