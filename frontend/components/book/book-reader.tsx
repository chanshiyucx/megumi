import { useMemo } from 'react'
import { SquareMenu, StepForward } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ReaderHeader, TagToggleButtons } from '@/components/ui/reader-header'
import { RemoteProgressPrompt } from '@/components/ui/remote-progress-prompt'
import { Spinner } from '@/components/ui/spinner'
import type { Chapter, JumpRequest } from '@/types/library'
import { getBookImageBaseUrl } from './book-line'
import { BookText } from './book-text'
import { TableOfContents } from './book-toc'
import { useBookReadingSession } from './hooks/use-book-reading-session'

const EMPTY_CHAPTERS: Chapter[] = []

interface BookReaderProps {
  bookId: string
  surface: 'library' | 'tab'
  // Whether the library's reader column is on screen (phones hide it).
  readerVisible?: boolean
  showReading?: boolean
  jumpRequest?: JumpRequest
}

export function BookReader({
  bookId,
  surface,
  readerVisible = true,
  showReading = false,
  jumpRequest,
}: BookReaderProps) {
  const {
    book,
    lines,
    percent,
    chapters,
    currentChapter,
    isLoading,
    loadProgress,
    loadError,
    retryLoad,
    isTocCollapsed,
    bookTextRef,
    closeToc,
    toggleToc,
    jumpTo,
    trackTopLine,
    continueReading,
    toggleBookDeleted,
    toggleBookStarred,
    toggleChapterStarred,
    remoteProgress,
    jumpToRemote,
    keepLocalPosition,
    starredLines,
    toggleLines,
  } = useBookReadingSession({ bookId, surface, readerVisible, jumpRequest })

  const favoriteChapters = useMemo(
    () => chapters?.filter((chapter) => chapter.starred) ?? EMPTY_CHAPTERS,
    [chapters],
  )

  if (!book) return null

  if (!lines.length) {
    return (
      <div className="bg-surface text-subtle flex h-full w-full flex-col items-center justify-center gap-3">
        {isLoading ? (
          <div
            role="status"
            aria-label="正在加载正文"
            className="flex flex-col items-center gap-3"
          >
            <Spinner size="large" />
            {loadProgress > 0 && (
              <span className="text-xs tabular-nums">{loadProgress}%</span>
            )}
          </div>
        ) : loadError ? (
          <>
            <p role="status" className="text-sm">
              正文加载失败
            </p>
            <Button className="h-7 px-3" onClick={retryLoad}>
              重试
            </Button>
          </>
        ) : (
          <p role="status" className="text-sm">
            暂无正文
          </p>
        )}
      </div>
    )
  }

  const imageBaseUrl = getBookImageBaseUrl(book.path)
  const heading = currentChapter?.title || book.title

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      {chapters && chapters.length > 0 && (
        <TableOfContents
          chapters={chapters}
          currentChapterLine={currentChapter?.lineIndex}
          isCollapsed={isTocCollapsed}
          onSelect={jumpTo}
          onToggleFavorite={toggleChapterStarred}
          onClose={closeToc}
        />
      )}

      <ReaderHeader
        title={heading}
        actions={
          <>
            <Button
              className="hover:bg-overlay h-6 w-6 bg-transparent"
              onClick={toggleToc}
              onPointerDown={(e) => {
                e.stopPropagation()
              }}
              title={isTocCollapsed ? '展开目录' : '收起目录'}
              aria-label={isTocCollapsed ? '展开目录' : '收起目录'}
              aria-expanded={!isTocCollapsed}
              disabled={!chapters?.length}
            >
              <SquareMenu className="h-4 w-4" />
            </Button>
            {showReading && (
              <Button
                className="h-6 w-6"
                onClick={continueReading}
                title="继续阅读"
                aria-label="继续阅读"
              >
                <StepForward className="h-4 w-4" />
              </Button>
            )}
            <TagToggleButtons
              starred={book.starred}
              deleted={book.deleted}
              onToggleStarred={toggleBookStarred}
              onToggleDeleted={toggleBookDeleted}
            />
          </>
        }
        status={
          isLoading ? (
            <span className="tabular-nums">
              {loadProgress > 0 ? `${loadProgress}%` : '刷新中'}
            </span>
          ) : loadError ? (
            <Button className="h-6 px-2 text-xs" onClick={retryLoad}>
              刷新失败，重试
            </Button>
          ) : percent > 0 ? (
            <span>{percent}%</span>
          ) : null
        }
      />

      <BookText
        key={bookId}
        imageBaseUrl={imageBaseUrl}
        ref={bookTextRef}
        lines={lines}
        onTopLineChange={trackTopLine}
        starredLines={starredLines}
        onToggleLines={toggleLines}
        favoriteChapters={favoriteChapters}
        onJump={jumpTo}
      />

      {remoteProgress && (
        <RemoteProgressPrompt
          label={[
            remoteProgress.currentChapterTitle,
            `${Math.round(remoteProgress.percent)}%`,
          ]
            .filter(Boolean)
            .join(' · ')}
          onJump={jumpToRemote}
          onDismiss={keepLocalPosition}
        />
      )}
    </div>
  )
}
