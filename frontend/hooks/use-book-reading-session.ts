import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { BookTextHandle } from '@/components/layout/book-reader'
import { useParagraphFavorites } from '@/hooks/use-paragraph-favorites'
import { createBookProgress } from '@/lib/progress'
import { parseBook } from '@/lib/scanner'
import { SHORTCUTS, shouldIgnoreShortcut } from '@/lib/shortcuts'
import { useLibraryStore } from '@/store/library'
import { useProgressStore, watchProgress } from '@/store/progress'
import { useTabsStore } from '@/store/tabs'
import {
  LibraryType,
  type BookContent,
  type Chapter,
  type JumpRequest,
} from '@/types/library'

const EMPTY_LINES: string[] = []

interface BookData {
  bookId: string
  content: BookContent
}

interface UseBookReadingSessionOptions {
  bookId: string
  surface: 'library' | 'tab'
  readerVisible: boolean
  // Moves the reader to a line once that book's content is loaded.
  jumpRequest?: JumpRequest
}

export function useBookReadingSession({
  bookId,
  surface,
  readerVisible,
  jumpRequest,
}: UseBookReadingSessionOptions) {
  const bookTextRef = useRef<BookTextHandle>(null)
  const [isTocCollapsed, setTocCollapsed] = useState(true)
  const [bookData, setBookData] = useState<BookData | null>(null)
  const [loadState, setLoadState] = useState<{
    path: string
    status: 'loading' | 'ready' | 'failed'
    percent: number
  }>()
  const [retry, setRetry] = useState(0)

  const book = useLibraryStore((s) => s.books[bookId])
  const updateBookTags = useLibraryStore((s) => s.updateBookTags)
  const updateBookChapterTags = useLibraryStore((s) => s.updateBookChapterTags)
  const getBookChapters = useLibraryStore((s) => s.getBookChapters)
  const bookRefreshToken = useLibraryStore(
    (s) => s.bookRefreshTokens[bookId] ?? 0,
  )
  const activeTab = useTabsStore((s) => s.activeTab)
  const addTab = useTabsStore((s) => s.addTab)
  const setActiveTab = useTabsStore((s) => s.setActiveTab)

  const path = book?.path
  const content = bookData?.bookId === bookId ? bookData.content : null
  const currentLoad = path && loadState?.path === path ? loadState : undefined
  const isLoading = !currentLoad || currentLoad.status === 'loading'
  const loadError = currentLoad?.status === 'failed'
  const chapters = book?.chapters.length ? book.chapters : content?.chapters
  const lines = content?.lines ?? EMPTY_LINES

  const updateBookProgress = useProgressStore((s) => s.updateBookProgress)
  // Only what the header and TOC show is subscribed to: the position itself
  // changes with every line scrolled past.
  const currentChapter = useProgressStore((s) => {
    const line = s.books[bookId]?.current ?? 0
    return chapters?.findLast((chapter) => chapter.lineIndex <= line)
  })
  const percent = useProgressStore((s) =>
    Math.round(s.books[bookId]?.percent ?? 0),
  )
  const remoteProgress = useProgressStore((s) => s.remote.books[bookId])
  const acceptRemote = useProgressStore((s) => s.acceptRemote)
  const dismissRemote = useProgressStore((s) => s.dismissRemote)
  // The reader is on screen: the tab in front, or the library with no tab
  // over it. Another device's newer position is then offered, not applied.
  const showsPosition =
    surface === 'tab' ? activeTab === bookId : readerVisible && !activeTab

  const refreshTokenRef = useRef({ bookId, token: bookRefreshToken, retry })
  const handledJumpRef = useRef(0)
  // The line the text has at the top, last reported or jumped to, and the
  // loaded text it is a line of.
  const shownRef = useRef<{ content: BookContent; line: number } | null>(null)

  const jumpTo = (targetIndex?: number) => {
    if (!book || !content?.lines.length || !showsPosition) return

    // Read the store, not this render: a jump request and the restore after
    // loading run in the same commit, and the restore must aim where the
    // jump just moved the progress rather than where it was before.
    const saved = useProgressStore.getState().books[bookId]?.current ?? 0
    const index = Math.max(0, Math.min(targetIndex ?? saved, lines.length - 1))
    const newProgress = createBookProgress(
      index,
      content.lines.length,
      chapters ?? [],
    )
    updateBookProgress(book.id, newProgress)
    shownRef.current = { content, line: index }
    bookTextRef.current?.scrollToLine(index)
  }
  const jumpToFn = useEffectEvent(jumpTo)

  const paragraphFavorites = useParagraphFavorites(book, content)
  const resolveJump = useEffectEvent((request: JumpRequest) => {
    if (!request.paragraphId) return request.index
    return paragraphFavorites.lineOf(request.paragraphId)
  })

  useEffect(() => {
    if (!jumpRequest || jumpRequest.id !== bookId) return
    if (
      handledJumpRef.current === jumpRequest.seq ||
      !lines.length ||
      !showsPosition
    )
      return
    // A paragraph jump waits until favorites are loaded and matched; one whose
    // paragraph is gone from the text is dropped.
    if (jumpRequest.paragraphId && !paragraphFavorites.ready) return
    handledJumpRef.current = jumpRequest.seq
    const index = resolveJump(jumpRequest)
    if (index !== undefined) jumpToFn(index)
  }, [
    bookId,
    lines.length,
    jumpRequest,
    paragraphFavorites.ready,
    showsPosition,
  ])

  useEffect(() => {
    if (!path) return

    const previousRefresh = refreshTokenRef.current
    const force =
      previousRefresh.bookId === bookId &&
      (bookRefreshToken > previousRefresh.token ||
        retry > previousRefresh.retry)
    refreshTokenRef.current = { bookId, token: bookRefreshToken, retry }

    let cancelled = false
    const load = async () => {
      setLoadState({ path, status: 'loading', percent: 0 })
      try {
        const [data, chapters] = await Promise.all([
          parseBook(path, {
            force,
            onProgress: (percent) => {
              if (!cancelled) setLoadState({ path, status: 'loading', percent })
            },
          }),
          getBookChapters(bookId, { force }),
        ])
        if (cancelled) return
        setBookData({ bookId, content: { lines: data.lines, chapters } })
        setLoadState({ path, status: 'ready', percent: 100 })
      } catch (error) {
        if (cancelled) return
        console.error('Failed to load book:', error)
        setLoadState({ path, status: 'failed', percent: 0 })
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [bookId, path, bookRefreshToken, getBookChapters, retry])

  useEffect(() => {
    if (!showsPosition) return
    return watchProgress('books', bookId)
  }, [bookId, showsPosition])

  // A text just loaded opens at the saved line. One coming back into view is
  // still where it was left, to the pixel; aiming at the saved line again
  // would drop the part of it scrolled past, so it moves only if the position
  // changed meanwhile: read in another tab or the library, or taken from
  // another device while out of view.
  useLayoutEffect(() => {
    if (!showsPosition || !content?.lines.length) return
    const shown = shownRef.current
    const saved = useProgressStore.getState().books[bookId]?.current ?? 0
    if (shown?.content !== content || shown.line !== saved) jumpToFn()
  }, [bookId, content, showsPosition])

  const trackTopLine = (lineIndex: number) => {
    if (!book || !content?.lines.length || !showsPosition) return

    shownRef.current = { content, line: lineIndex }
    const newProgress = createBookProgress(
      lineIndex,
      content.lines.length,
      chapters ?? [],
    )
    updateBookProgress(book.id, newProgress)
  }

  const jumpToRemote = () => {
    if (!remoteProgress || !content?.lines.length || !showsPosition) return
    acceptRemote('books', bookId)
    jumpTo(remoteProgress.current)
  }

  const keepLocalPosition = () => {
    dismissRemote('books', bookId)
  }

  const closeToc = () => {
    setTocCollapsed(true)
  }

  const toggleToc = () => {
    if (!content?.chapters.length) return
    setTocCollapsed((prev) => !prev)
  }

  const continueReading = () => {
    if (!book || activeTab === book.id) return
    addTab({
      type: LibraryType.book,
      id: book.id,
      title: book.title,
    })
    setActiveTab(book.id)
  }

  const toggleBookDeleted = () => {
    if (!book) return
    void updateBookTags(book.id, { deleted: !book.deleted })
  }

  const toggleBookStarred = () => {
    if (!book) return
    void updateBookTags(book.id, { starred: !book.starred })
  }

  const toggleChapterStarred = (chapter: Chapter) => {
    void updateBookChapterTags(bookId, chapter.lineIndex, {
      starred: !chapter.starred,
    })
  }

  const handleKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (shouldIgnoreShortcut(e)) return
    if (!book) return
    if (!showsPosition) return

    switch (e.code) {
      case SHORTCUTS.toggleToc:
        toggleToc()
        break
      case SHORTCUTS.toggleItemDeleted:
        toggleBookDeleted()
        break
      case SHORTCUTS.toggleItemStarred:
        toggleBookStarred()
        break
      case SHORTCUTS.continueReading:
        continueReading()
        break
    }
  })

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  return {
    book,
    lines,
    percent,
    chapters,
    currentChapter,
    isLoading,
    loadError,
    loadProgress: currentLoad?.percent ?? 0,
    retryLoad: () => setRetry((attempt) => attempt + 1),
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
    remoteProgress: showsPosition && lines.length ? remoteProgress : undefined,
    jumpToRemote,
    keepLocalPosition,
    starredLines: paragraphFavorites.starredLines,
    toggleLines: paragraphFavorites.toggleLines,
  }
}
