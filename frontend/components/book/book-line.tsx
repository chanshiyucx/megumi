import { memo, useState } from 'react'
import { cn } from '@/lib/style'

const BOOK_IMAGE_LINE_PATTERN = /^\s*\[\]\(([^/\\]+)\)\s*$/
// Caps lines at ~60 CJK characters (plus pl-4 pr-6) for a readable measure.
const LINE_MEASURE_CLASS = 'mx-auto w-full max-w-[calc(60em+2.5rem)]'

export function parseBookImageFilename(line: string): string | null {
  const filename = BOOK_IMAGE_LINE_PATTERN.exec(line)?.[1].trim()
  if (!filename || filename.includes('..')) return null
  return filename
}

export function getBookImageBaseUrl(bookUrl: string): string | null {
  try {
    return new URL('images/', bookUrl).toString()
  } catch {
    return null
  }
}

interface BookLineProps {
  imageBaseUrl: string | null
  line: string
  index?: number
  starred?: boolean
}

// Explicit memo: a favorite toggle rebuilds the list; only changed lines
// re-render.
export const BookLine = memo(function BookLine({
  imageBaseUrl,
  line,
  index,
  starred,
}: BookLineProps) {
  const imageFilename = parseBookImageFilename(line)
  const imageUrl =
    imageBaseUrl && imageFilename
      ? new URL(encodeURIComponent(imageFilename), imageBaseUrl).toString()
      : null
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(null)

  if (imageUrl && failedImageUrl !== imageUrl) {
    return (
      <figure
        className={cn(
          LINE_MEASURE_CLASS,
          'pr-6 pb-4 pl-4',
          // Reserve room until the picture loads to reduce layout shift.
          loadedImageUrl !== imageUrl && 'min-h-[50vh]',
        )}
      >
        <img
          src={imageUrl}
          alt={imageFilename ?? '小说插图'}
          className="mx-auto max-h-[75vh] max-w-full rounded-sm object-contain"
          loading="lazy"
          decoding="async"
          onLoad={() => setLoadedImageUrl(imageUrl)}
          onError={() => setFailedImageUrl(imageUrl)}
        />
      </figure>
    )
  }

  return (
    <p
      data-line-index={index}
      className={cn(
        LINE_MEASURE_CLASS,
        'text-text pr-6 pb-4 pl-4 font-serif leading-relaxed wrap-break-word whitespace-pre-wrap',
        starred &&
          'decoration-love/70 underline decoration-1 underline-offset-[0.3em]',
      )}
    >
      {line}
    </p>
  )
})
