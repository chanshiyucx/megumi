'use client'

import { RefreshCw } from 'lucide-react'
import { useEffect, useEffectEvent, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useLibraryStore } from '@/store/library'
import { useParagraphsStore } from '@/store/paragraphs'
import { initializeProgressSync } from '@/store/progress'
import { initializeThemeSync } from '@/store/ui'
import { AppLayout } from './app-layout'

const AUTO_REFRESH_MIN_INTERVAL_MS = 60_000

export function App() {
  const loadStatus = useLibraryStore((state) => state.loadStatus)
  const loadError = useLibraryStore((state) => state.loadError)
  const hydrate = useLibraryStore((state) => state.hydrate)
  const refreshParagraphs = useParagraphsStore((state) => state.refresh)
  const lastAutoRefreshAtRef = useRef(0)

  const runRefresh = async () => {
    const [ok] = await Promise.all([hydrate(), refreshParagraphs()])
    if (ok) lastAutoRefreshAtRef.current = Date.now()
  }
  const refreshHydrate = useEffectEvent(runRefresh)

  useEffect(() => {
    const cleanupThemeSync = initializeThemeSync()
    const cleanupProgressSync = initializeProgressSync()
    let inflight: Promise<void> | null = null
    const refresh = () => {
      const now = Date.now()
      const last = lastAutoRefreshAtRef.current
      if (last && now - last < AUTO_REFRESH_MIN_INTERVAL_MS) {
        return inflight ?? Promise.resolve()
      }
      if (inflight) return inflight
      inflight = refreshHydrate().finally(() => {
        inflight = null
      })
      return inflight
    }
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }

    void refresh()
    window.addEventListener('focus', refreshWhenVisible)
    window.addEventListener('pageshow', refreshWhenVisible)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.removeEventListener('focus', refreshWhenVisible)
      window.removeEventListener('pageshow', refreshWhenVisible)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
      cleanupThemeSync()
      cleanupProgressSync()
    }
  }, [])

  if (loadStatus === 'idle' || loadStatus === 'loading') {
    return (
      <div
        role="status"
        aria-label="正在加载"
        className="bg-surface flex h-dvh w-screen items-center justify-center"
      >
        <Spinner size="large" />
      </div>
    )
  }

  if (loadStatus === 'failed') {
    return (
      <div className="bg-surface text-subtle flex h-dvh w-screen flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="max-w-lg text-sm">{loadError}</p>
        <Button className="gap-2 px-3" onClick={() => void runRefresh()}>
          <RefreshCw className="h-4 w-4" />
          重试
        </Button>
      </div>
    )
  }

  return <AppLayout />
}
