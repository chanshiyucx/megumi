import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { useShortcuts } from '@/hooks/use-shortcuts'
import { getOwn } from '@/lib/guards'
import { createComicProgress } from '@/lib/progress'
import { SHORTCUTS } from '@/lib/shortcuts'
import { useLibraryStore } from '@/store/library'
import { useProgressStore, watchProgress } from '@/store/progress'
import { useTabsStore } from '@/store/tabs'
import type { ComicLibraryViewMode } from '@/store/ui'
import {
  LibraryType,
  type ComicImageStatus,
  type FileTags,
  type Image,
} from '@/types/library'
import type { ComicStripHandle } from '../comic-strip'

const EMPTY_ARRAY: Image[] = []

type StripRef = RefObject<ComicStripHandle | null>

type ComicTagTargetPolicy = 'reader' | 'library-grid' | 'library-scroll'

type ComicReadingSurface =
  | { kind: 'reader' }
  | {
      kind: 'library'
      readerVisible: boolean
      viewMode: ComicLibraryViewMode
      onToggleViewMode: () => void
    }

interface UseComicReadingSessionOptions {
  comicId: string
  stripRef: StripRef
  surface: ComicReadingSurface
  onToggleToc?: () => void
}

export function clampIndex(index: number, total: number) {
  return Math.max(0, Math.min(total - 1, index))
}

export function resolveTagTargetImage(
  policy: ComicTagTargetPolicy,
  images: readonly Image[],
  previewIndex: number,
  hoveredIndex: number | null,
  currentIndex: number,
) {
  if (previewIndex >= 0) return images[previewIndex]
  if (policy === 'library-grid') return undefined
  return images[hoveredIndex ?? currentIndex]
}

export function useComicReadingSession({
  comicId,
  stripRef,
  surface,
  onToggleToc,
}: UseComicReadingSessionOptions) {
  const comic = useLibraryStore((s) => getOwn(s.comics, comicId))
  const comicImages = useLibraryStore((s) => comic && s.comicImages[comic.id])
  const images = comicImages?.images ?? EMPTY_ARRAY
  const comicImageStatus: ComicImageStatus = comicImages?.status ?? 'idle'
  const getComicImages = useLibraryStore((s) => s.getComicImages)
  const updateComicTags = useLibraryStore((s) => s.updateComicTags)
  const updateComicImageTags = useLibraryStore((s) => s.updateComicImageTags)
  const activeTab = useTabsStore((s) => s.activeTab)

  const updateComicProgress = useProgressStore((s) => s.updateComicProgress)
  const progress = useProgressStore((s) => comic && s.comics[comic.id])
  const remoteProgress = useProgressStore(
    (s) => comic && s.remote.comics[comic.id],
  )
  const acceptRemote = useProgressStore((s) => s.acceptRemote)
  const dismissRemote = useProgressStore((s) => s.dismissRemote)
  const savedIndex = progress?.current ?? 0
  // On screen (front tab, or uncovered library): remote positions are
  // offered, not applied.
  const stripVisible =
    surface.kind === 'reader'
      ? activeTab === comicId
      : surface.readerVisible && surface.viewMode === 'scroll' && !activeTab
  const tagTargetPolicy: ComicTagTargetPolicy =
    surface.kind === 'reader'
      ? 'reader'
      : surface.viewMode === 'grid'
        ? 'library-grid'
        : 'library-scroll'
  const previewActive =
    surface.kind === 'reader'
      ? activeTab === comicId
      : !activeTab && surface.readerVisible

  // Key preview index by comicId and reset on comic change so A -> B -> A
  // never reopens a stale preview.
  const [previewState, setPreviewState] = useState({ comicId, index: -1 })
  if (previewState.comicId !== comicId) {
    setPreviewState({ comicId, index: -1 })
  }
  const previewIndex =
    previewState.comicId === comicId ? previewState.index : -1
  const setPreviewIndex = useCallback(
    (index: number) => setPreviewState({ comicId, index }),
    [comicId],
  )

  const currentIndex = images.length
    ? clampIndex(savedIndex, images.length)
    : savedIndex
  const currentIndexRef = useRef(currentIndex)
  const hoveredIndexRef = useRef<number | null>(null)

  useLayoutEffect(() => {
    currentIndexRef.current = currentIndex
  }, [currentIndex])

  useEffect(() => {
    hoveredIndexRef.current = null
  }, [comicId])

  useEffect(() => {
    if (!stripVisible) return
    return watchProgress('comics', comicId)
  }, [comicId, stripVisible])

  const comicPath = comic?.path
  useEffect(() => {
    if (!comicPath || comicImageStatus !== 'idle') return
    void getComicImages(comicId)
  }, [comicId, comicImageStatus, comicPath, getComicImages])

  const retryImages = () => void getComicImages(comicId)

  // A strip coming back into view stays put unless the position changed
  // elsewhere meanwhile.
  useLayoutEffect(() => {
    if (!stripVisible || !images.length) return
    const strip = stripRef.current
    if (strip && strip.currentIndex() !== currentIndexRef.current) {
      strip.jumpTo(currentIndexRef.current)
    }
  }, [comicId, images.length, stripRef, stripVisible])

  const saveIndex = (index: number) => {
    if (!comic || !images.length) return
    updateComicProgress(comic.id, createComicProgress(index, images.length))
  }

  useEffect(() => {
    if (!comic || !images.length) return
    const nextIndex = clampIndex(savedIndex, images.length)
    if (nextIndex === savedIndex) return
    updateComicProgress(comic.id, createComicProgress(nextIndex, images.length))
  }, [comic, images.length, savedIndex, updateComicProgress])

  const jumpTo = (index?: number) => {
    if (!comic || !images.length) return

    const nextIndex = clampIndex(
      index ?? currentIndexRef.current,
      images.length,
    )
    saveIndex(nextIndex)
    stripRef.current?.jumpTo(nextIndex)
  }

  const trackStripIndex = (index: number) => {
    if (!stripVisible) return
    saveIndex(index)
  }

  const jumpToRemote = () => {
    if (!remoteProgress) return
    acceptRemote('comics', comicId)
    jumpTo(remoteProgress.current)
  }

  const keepLocalPosition = () => {
    dismissRemote('comics', comicId)
  }

  // Stable identity preserves memo(StripPage) across page transitions.
  const setHoveredIndex = useCallback((index: number | null) => {
    hoveredIndexRef.current = index
  }, [])

  const updateTargetImageTags = (tagsFor: (image: Image) => FileTags) => {
    if (!comic) return
    const targetImage = resolveTagTargetImage(
      tagTargetPolicy,
      images,
      previewIndex,
      hoveredIndexRef.current,
      currentIndex,
    )
    if (!targetImage) return
    void updateComicImageTags(comic.id, targetImage.path, tagsFor(targetImage))
  }

  const toggleTargetImageStarred = () => {
    updateTargetImageTags((image) => ({ starred: !image.starred }))
  }

  const toggleComicDeleted = () => {
    if (!comic) return
    void updateComicTags(comic.id, { deleted: !comic.deleted })
  }

  const toggleComicStarred = () => {
    if (!comic) return
    void updateComicTags(comic.id, { starred: !comic.starred })
  }

  const continueReading = () => {
    if (!comic || activeTab === comic.id) return
    useTabsStore.getState().addTab({
      type: LibraryType.comic,
      id: comic.id,
      title: comic.title,
    })
  }

  const closePreview = () => {
    if (previewIndex >= 0 && images.length) {
      const nextIndex = clampIndex(previewIndex, images.length)
      saveIndex(nextIndex)
      if (stripVisible) stripRef.current?.jumpTo(nextIndex)
    }
    setPreviewIndex(-1)
  }

  // ←/→ step one page (the preview handles its own keys). Auto-repeat is
  // ignored: chained steps on a moving target jitter and overshoot.
  const stepStrip = (e: KeyboardEvent) => {
    e.preventDefault()
    if (previewIndex >= 0 || e.repeat) return
    stripRef.current?.step(e.code === SHORTCUTS.nextImage ? 1 : -1)
  }

  useShortcuts((e) => {
    if (!comic || !previewActive) return

    switch (e.code) {
      case SHORTCUTS.toggleToc:
        if (surface.kind === 'reader') onToggleToc?.()
        break
      case SHORTCUTS.continueReading:
        if (surface.kind === 'library') continueReading()
        break
      case SHORTCUTS.toggleViewMode:
        if (surface.kind === 'library') surface.onToggleViewMode()
        break
      case SHORTCUTS.toggleItemDeleted:
        toggleComicDeleted()
        break
      case SHORTCUTS.toggleItemStarred:
        toggleComicStarred()
        break
      case SHORTCUTS.toggleImageStarred:
        toggleTargetImageStarred()
        break
      case SHORTCUTS.prevImage:
      case SHORTCUTS.nextImage:
        if (stripVisible) stepStrip(e)
        break
    }
  })

  return {
    comic,
    images,
    comicImageStatus,
    retryImages,
    currentIndex,
    previewIndex,
    setPreviewIndex,
    previewActive,
    stripVisible,
    jumpTo,
    trackStripIndex,
    setHoveredIndex,
    closePreview,
    continueReading,
    // Where another device is, e.g. "第 12 / 40 页".
    remoteLabel: remoteProgress
      ? `第 ${remoteProgress.current + 1} / ${remoteProgress.total} 页`
      : undefined,
    jumpToRemote,
    keepLocalPosition,
    toggleComicDeleted,
    toggleComicStarred,
    updateComicImageTags,
  }
}
