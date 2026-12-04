import { useEffect, useEffectEvent } from 'react'
import { shouldIgnoreShortcut } from '@/lib/shortcuts'

export function useShortcuts(handler: (event: KeyboardEvent) => void) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!shouldIgnoreShortcut(event)) handler(event)
  })

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])
}
