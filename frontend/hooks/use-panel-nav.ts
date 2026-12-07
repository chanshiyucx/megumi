import { cn } from '@/lib/style'
import { useUIStore } from '@/store/ui'
import { isPhoneViewport, useIsPhone } from './use-is-phone'

export function openMiddleOnPhone() {
  if (!isPhoneViewport()) return
  const ui = useUIStore.getState()
  ui.setSidebarCollapsed(true)
  ui.setMiddleCollapsed(false)
}

export function openReaderOnPhone() {
  if (!isPhoneViewport()) return
  useUIStore.getState().setMiddleCollapsed(true)
}

export function usePanelNav() {
  const isPhone = useIsPhone()
  const isSidebarCollapsed = useUIStore((s) => s.isSidebarCollapsed)
  const isMiddleCollapsed = useUIStore((s) => s.isMiddleCollapsed)

  const readerVisible = !isPhone || (isSidebarCollapsed && isMiddleCollapsed)

  const middleClass = cn(
    isSidebarCollapsed && !isMiddleCollapsed ? 'flex' : 'hidden',
    isMiddleCollapsed ? 'md:hidden' : 'md:flex',
  )
  const readerClass = cn(
    isSidebarCollapsed && isMiddleCollapsed ? 'flex' : 'hidden',
    'md:flex',
  )

  return {
    readerVisible,
    middleClass,
    readerClass,
    openMiddle: openMiddleOnPhone,
    openReader: openReaderOnPhone,
  }
}
