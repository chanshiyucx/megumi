import { useState } from 'react'
import { BookReader } from '@/components/book/book-reader'
import { ComicReader } from '@/components/comic/comic-reader'
import { VideoPlayer } from '@/components/video/video-player'
import { cn } from '@/lib/style'
import { useTabsStore, type Tab } from '@/store/tabs'
import { useUIStore } from '@/store/ui'
import { LibraryType } from '@/types/library'

// Recently used tabs kept mounted besides the front one; older ones unmount to
// free memory (iPad reloads heavy pages) and reopen at their saved position.
export const KEPT_BACKGROUND_TABS = 2

/**
 * Updates the MRU list of background-keepable (non-video, still-open) tab IDs.
 * Keeps at most `maxBackground` inactive tabs mounted in addition to `activeTab`.
 */
export function updateRecentTabs(
  previous: readonly string[],
  tabs: readonly Tab[],
  activeTab: string,
  maxBackground = KEPT_BACKGROUND_TABS,
): string[] {
  const keepable = new Set<string>()
  for (const tab of tabs) {
    if (tab.type !== LibraryType.video) keepable.add(tab.id)
  }

  const next: string[] = []
  const seen = new Set<string>()
  const activeKeepable = activeTab !== '' && keepable.has(activeTab)
  if (activeKeepable) {
    next.push(activeTab)
    seen.add(activeTab)
  }

  const limit = activeKeepable ? maxBackground + 1 : maxBackground
  for (const id of previous) {
    if (next.length >= limit) break
    if (!seen.has(id) && keepable.has(id)) {
      next.push(id)
      seen.add(id)
    }
  }
  return next
}

function sameIds(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

interface TabContentProps {
  tab: Tab
  isActive: boolean
  isImmersive: boolean
}

function TabContent({ tab, isActive, isImmersive }: TabContentProps) {
  const { type, id } = tab

  return (
    <div
      inert={!isActive}
      className={cn(
        'bg-surface fixed inset-0 z-100',
        // Not display: none; content-visibility keeps layout and scroll.
        !isActive &&
          'pointer-events-none invisible [content-visibility:hidden]',
        isImmersive ? 'top-0' : 'top-8',
      )}
    >
      {type === LibraryType.book ? (
        <BookReader bookId={id} surface="tab" />
      ) : type === LibraryType.comic ? (
        <ComicReader comicId={id} />
      ) : (
        <VideoPlayer videoId={id} active={isActive} />
      )}
    </div>
  )
}

export function TabArea() {
  const tabs = useTabsStore((s) => s.tabs)
  const activeTab = useTabsStore((s) => s.activeTab)
  const isImmersive = useUIStore((s) => s.isImmersive)
  // Most recently used keepable tabs first.
  const [recentTabs, setRecentTabs] = useState<string[]>([])

  const nextRecent = updateRecentTabs(recentTabs, tabs, activeTab)
  if (!sameIds(recentTabs, nextRecent)) {
    setRecentTabs(nextRecent)
  }

  const mountedSet = new Set(nextRecent)
  if (activeTab) mountedSet.add(activeTab)

  return (
    <>
      {tabs
        .filter((tab) => mountedSet.has(tab.id))
        .map((tab) => (
          <TabContent
            key={tab.id}
            tab={tab}
            isActive={tab.id === activeTab}
            isImmersive={isImmersive}
          />
        ))}
    </>
  )
}
