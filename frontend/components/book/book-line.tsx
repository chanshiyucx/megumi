import { memo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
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
  index: number
  starred?: boolean
  // Neighbouring lines also favorited: the wash runs on into them.
  starredBefore?: boolean
  starredAfter?: boolean
}

/** Isolated so text-only lines (99%+ of a book) allocate zero state hooks. */
function BookImageLine({ imageUrl, alt }: { imageUrl: string; alt: string }) {
  const [loadedImageUrl, setLoadedImageUrl] = useState<string | null>(null)
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  // Bumped by a retry: a new <img> requests the picture again.
  const [attempt, setAttempt] = useState(0)
  const loaded = loadedImageUrl === imageUrl

  return (
    <figure className={cn(LINE_MEASURE_CLASS, 'pr-6 pb-4 pl-4')}>
      {failedImageUrl === imageUrl ? (
        <div className="bg-overlay text-subtle flex h-32 flex-col items-center justify-center gap-2 rounded-sm text-sm">
          <span role="status">插图加载失败</span>
          <Button
            className="h-7 px-3"
            onClick={() => {
              setFailedImageUrl(null)
              setAttempt((value) => value + 1)
            }}
          >
            重试
          </Button>
        </div>
      ) : (
        <div
          className={cn(
            'flex items-center justify-center',
            // Hold room until the picture loads to reduce layout shift.
            !loaded && 'bg-overlay min-h-[50vh] rounded-sm',
          )}
        >
          <img
            key={attempt}
            src={imageUrl}
            alt={alt}
            className="max-h-[75vh] max-w-full rounded-sm object-contain"
            loading="lazy"
            decoding="async"
            onLoad={() => setLoadedImageUrl(imageUrl)}
            onError={() => setFailedImageUrl(imageUrl)}
          />
          {!loaded && (
            <span
              role="status"
              aria-label="插图加载中"
              className="animate-delayed-fade-in"
            >
              <Spinner />
            </span>
          )}
        </div>
      )}
    </figure>
  )
}

// Explicit memo: a favorite toggle rebuilds the list; only changed lines
// re-render.
export const BookLine = memo(function BookLine({
  imageBaseUrl,
  line,
  index,
  starred,
  starredBefore,
  starredAfter,
}: BookLineProps) {
  const imageFilename = parseBookImageFilename(line)
  if (imageBaseUrl && imageFilename) {
    const imageUrl = new URL(
      encodeURIComponent(imageFilename),
      imageBaseUrl,
    ).toString()
    return <BookImageLine imageUrl={imageUrl} alt={imageFilename} />
  }

  return (
    <p
      data-line-index={index}
      className={cn(
        LINE_MEASURE_CLASS,
        'text-text pr-6 pb-4 pl-4 font-serif leading-relaxed wrap-break-word whitespace-pre-wrap',
        // A faint wash behind the text, unlike the rail's solid bars. It
        // reaches a little past the text on every side (into pl-4, pr-6 and
        // pb-4) and runs on unbroken into favorited neighbours.
        starred &&
          'before:bg-love/20 relative isolate before:absolute before:right-4 before:left-2 before:-z-10',
        starred &&
          (starredBefore
            ? 'before:top-0'
            : 'before:-top-1.5 before:rounded-t-md'),
        starred &&
          (starredAfter
            ? 'before:bottom-0'
            : 'before:bottom-2.5 before:rounded-b-md'),
      )}
    >
      {line}
    </p>
  )
})
