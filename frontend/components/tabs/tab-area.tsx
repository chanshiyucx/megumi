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
const KEPT_BACKGROUND_TABS = 2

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
  // Most recently used first.
  const [recentTabs, setRecentTabs] = useState<string[]>([])

  if (activeTab && recentTabs[0] !== activeTab) {
    setRecentTabs([
      activeTab,
      ...recentTabs
        .filter((id) => id !== activeTab)
        .slice(0, KEPT_BACKGROUND_TABS),
    ])
  }

  return (
    <>
      {tabs
        .filter(
          (tab) =>
            tab.id === activeTab ||
            // A video stops and rewinds when it leaves the front anyway.
            (tab.type !== LibraryType.video && recentTabs.includes(tab.id)),
        )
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
