import { useTabsStore } from '@/store/tabs'
import { LibraryArea } from './library-area'
import { Sidebar } from '@/components/sidebar/sidebar'
import { TabArea } from '@/components/tabs/tab-area'
import { TabNav } from '@/components/tabs/tab-nav'

export function AppLayout() {
  const hasActiveTab = useTabsStore((state) => Boolean(state.activeTab))

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden">
      <TabNav />

      <TabArea />

      <div inert={hasActiveTab} className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar />
        <LibraryArea />
      </div>
    </div>
  )
}
