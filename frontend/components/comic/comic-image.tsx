import { useEffect, useRef, useState } from 'react'
import { GridItem } from '@/components/media-card/grid-item'
import { TagOverlay } from '@/components/media-card/tag-overlay'
import { cn } from '@/lib/style'
import type { FileTags, Image } from '@/types/library'
import { useImageTags } from './hooks/use-image-tags'

// Retry delays for a failed page image; the thumbnail stays up meanwhile.
const RETRY_DELAYS_MS = [1000, 3000]

interface ImageProps {
  comicId: string
  image: Image
  onTags?: (id: string, imageKey: string, tags: FileTags) => Promise<void>
  onClick?: (index: number) => void
  isSelected?: boolean
  className?: string
  loading?: 'eager' | 'lazy'
  fetchPriority?: 'high' | 'low' | 'auto'
}

interface GridImageProps extends ImageProps {
  // Hover / long press reveals the star button and filename (page grid).
  revealTags?: boolean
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
  return (
    <GridItem
      className={className}
      title={image.filename}
      cover={image.thumbnail}
      starred={image.starred}
      isSelected={isSelected}
      revealTags={revealTags}
      loading={loading}
      onClick={() => onClick?.(image.index)}
      onStar={
        onTags &&
        (() => void onTags(comicId, image.path, { starred: !image.starred }))
      }
    />
  )
}

interface ProgressiveImageProps {
  image: Image
  loading?: 'eager' | 'lazy'
  fetchPriority?: 'high' | 'low' | 'auto'
}

function ProgressiveImage({
  image,
  loading = 'eager',
  fetchPriority,
}: ProgressiveImageProps) {
  const [loadedUrl, setLoadedUrl] = useState('')
  const isFullLoaded = loadedUrl === image.url
  const [attempt, setAttempt] = useState({ url: image.url, retries: 0 })
  const retries = attempt.url === image.url ? attempt.retries : 0
  const retryTimerRef = useRef<number | null>(null)

  // A retry belongs to one URL: a refresh that re-versions the page drops it.
  useEffect(
    () => () => {
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
    },
    [image.url],
  )

  return (
    <>
      <div
        aria-hidden="true"
        className="bg-overlay absolute inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: `url("${image.thumbnail}")` }}
      />
      <img
        // A new element requests the image again; the same one would not.
        key={`${image.url}#${retries}`}
        src={image.url}
        alt={image.filename}
        decoding="async"
        loading={loading}
        fetchPriority={fetchPriority}
        onLoad={() => {
          setLoadedUrl(image.url)
        }}
        onError={() => {
          if (retries >= RETRY_DELAYS_MS.length) return
          const url = image.url
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null
            setAttempt({ url, retries: retries + 1 })
          }, RETRY_DELAYS_MS[retries])
        }}
        className={cn(
          'absolute inset-0 block h-full w-full object-contain transition-opacity duration-100 [-webkit-touch-callout:default]',
          isFullLoaded ? 'opacity-100' : 'opacity-0',
        )}
      />
    </>
  )
}

export function SingleImage({ comicId, image, onTags }: ImageProps) {
  const { hoverProps, controls } = useImageTags(comicId, image, onTags)

  return (
    <figure
      className="flex h-full w-full items-center justify-center"
      style={{ containerType: 'size' }}
    >
      <div
        {...hoverProps}
        className="group relative"
        // Sized before load so thumbnail and full image stack in it.
        style={{
          aspectRatio: `${image.width} / ${image.height}`,
          width: `min(100cqw, calc(100cqh * ${image.width / image.height}))`,
        }}
      >
        <ProgressiveImage image={image} fetchPriority="high" />
        <TagOverlay layout="bar" {...controls} />
      </div>
    </figure>
  )
}

export function ScrollImage({
  comicId,
  image,
  onTags,
  className = 'h-full',
  loading = 'eager',
  fetchPriority,
}: ImageProps) {
  const { hoverProps, controls } = useImageTags(comicId, image, onTags)

  return (
    <figure
      className={cn('group relative shrink-0', className)}
      style={{
        aspectRatio: `${image.width} / ${image.height}`,
      }}
      {...hoverProps}
    >
      <ProgressiveImage
        image={image}
        loading={loading}
        fetchPriority={fetchPriority}
      />
      <TagOverlay layout="bar" {...controls} />
    </figure>
  )
}
