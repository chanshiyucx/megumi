import { useEffect, useEffectEvent, type RefObject } from 'react'

/** Calls `handler` on a press outside `ref` while `enabled`. */
export function useClickOutside<T extends HTMLElement>(
  ref: RefObject<T | null>,
  handler: () => void,
  enabled = true,
) {
  const onOutside = useEffectEvent(handler)

  useEffect(() => {
    if (!enabled) return

    const handleMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside()
    }

    document.addEventListener('mousedown', handleMouseDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
    }
  }, [ref, enabled])
}
