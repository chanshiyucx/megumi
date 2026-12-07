import { useEffect, useEffectEvent, type RefObject } from 'react'

/** Calls `handler` on a primary pointer press outside `ref` while `enabled`. */
export function useClickOutside<T extends HTMLElement>(
  ref: RefObject<T | null>,
  handler: () => void,
  enabled = true,
) {
  const onOutside = useEffectEvent(handler)

  useEffect(() => {
    if (!enabled) return

    const handlePointerDown = (e: PointerEvent) => {
      if (!e.isPrimary) return
      const target = ref.current
      if (!target) return
      const inside = e.composedPath().includes(target)
      if (!inside) onOutside()
    }

    // Listen on window (not document) so React's document-delegated
    // onPointerDown stopPropagation() (e.g. TOC toggle buttons) blocks this.
    window.addEventListener('pointerdown', handlePointerDown)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [ref, enabled])
}
