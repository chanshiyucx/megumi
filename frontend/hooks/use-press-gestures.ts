import { useEffect, useRef, type PointerEvent } from 'react'

const DOUBLE_MS = 320 // max gap from first tap up to second tap down
const LONG_PRESS_MS = 500 // a press held this long is a long press, not a tap
const TAP_SLOP = 16 // a press may wiggle this much and still be a "tap"
const GAP_SLOP_MOUSE = 40 // mouse double-click distance tolerance
const GAP_SLOP_TOUCH = 56 // touch double-tap distance tolerance

export interface Press {
  pointerType: string
  x: number
  y: number
  target: EventTarget
}

interface PressGestures {
  onTap?: (press: Press) => void
  onDoubleTap?: (press: Press) => void
  // Touch and pen only: a mouse held down is still a click.
  onLongPress?: (press: Press) => void
}

// Spread onto a child that handles its own tap so the parent's don't fire.
export const stopPointerProps = {
  onPointerDown: (e: PointerEvent) => {
    e.stopPropagation()
  },
  onPointerUp: (e: PointerEvent) => {
    e.stopPropagation()
  },
}

function toPress(e: PointerEvent): Press {
  return {
    pointerType: e.pointerType,
    x: e.clientX,
    y: e.clientY,
    target: e.target,
  }
}

function isNonPrimaryMouseButton(e: PointerEvent) {
  return e.pointerType === 'mouse' && e.button !== 0
}

/**
 * Tap, double-tap and long press for mouse and touch. With both tap handlers
 * set, a tap waits `DOUBLE_MS` for a possible second one.
 */
export function usePressGestures({
  onTap,
  onDoubleTap,
  onLongPress,
}: PressGestures) {
  const down = useRef({
    active: false,
    x: 0,
    y: 0,
    time: 0,
    moved: false,
    isSecondTap: false,
  })
  const lastTap = useRef({ time: 0, x: 0, y: 0 })
  const tapTimer = useRef<number | null>(null)
  const longPressTimer = useRef<number | null>(null)
  const longPressed = useRef(false)

  const clearTap = () => {
    if (tapTimer.current !== null) {
      clearTimeout(tapTimer.current)
      tapTimer.current = null
    }
  }
  const clearLongPress = () => {
    if (longPressTimer.current !== null) {
      clearTimeout(longPressTimer.current)
      longPressTimer.current = null
    }
  }

  useEffect(
    () => () => {
      clearTap()
      clearLongPress()
    },
    [],
  )

  const onPointerDown = (e: PointerEvent) => {
    // A secondary finger (e.g. pinch-zoom) invalidates any in-progress tap.
    if (!e.isPrimary) {
      down.current.active = false
      down.current.isSecondTap = false
      lastTap.current = { time: 0, x: 0, y: 0 }
      clearTap()
      clearLongPress()
      longPressed.current = false
      return
    }
    if (isNonPrimaryMouseButton(e)) {
      clearLongPress()
      return
    }

    // Cancel any pending single tap as soon as a follow-up press lands so a
    // deliberate double-tap cannot misfire as a tap while the finger is down.
    clearTap()
    clearLongPress()
    longPressed.current = false

    const prev = lastTap.current
    const gapSlop = e.pointerType === 'touch' ? GAP_SLOP_TOUCH : GAP_SLOP_MOUSE
    const quick = prev.time > 0 && e.timeStamp - prev.time < DOUBLE_MS
    const near =
      Math.abs(e.clientX - prev.x) < gapSlop &&
      Math.abs(e.clientY - prev.y) < gapSlop
    const isSecondTap = Boolean(onDoubleTap && quick && near)

    down.current = {
      active: true,
      x: e.clientX,
      y: e.clientY,
      time: e.timeStamp,
      moved: false,
      isSecondTap,
    }

    if (onLongPress && e.pointerType !== 'mouse' && !isSecondTap) {
      const press = toPress(e)
      longPressTimer.current = window.setTimeout(() => {
        longPressTimer.current = null
        longPressed.current = true
        onLongPress(press)
      }, LONG_PRESS_MS)
    }
  }

  const onPointerMove = (e: PointerEvent) => {
    // pointermove reports button === -1 for mouse drags, so only check isPrimary.
    if (!down.current.active || !e.isPrimary) return
    if (
      Math.abs(e.clientX - down.current.x) > TAP_SLOP ||
      Math.abs(e.clientY - down.current.y) > TAP_SLOP
    ) {
      down.current.moved = true
      down.current.isSecondTap = false
      clearLongPress()
    }
  }

  const onPointerUp = (e: PointerEvent) => {
    if (!down.current.active || !e.isPrimary || isNonPrimaryMouseButton(e)) {
      return
    }
    const { x, y, time, moved, isSecondTap } = down.current
    down.current.active = false
    clearLongPress()

    if (longPressed.current) {
      longPressed.current = false
      lastTap.current = { time: 0, x: 0, y: 0 }
      return
    }
    if (
      moved ||
      Math.abs(e.clientX - x) > TAP_SLOP ||
      Math.abs(e.clientY - y) > TAP_SLOP
    ) {
      lastTap.current = { time: 0, x: 0, y: 0 }
      return
    }

    const press = toPress(e)
    if (onDoubleTap && isSecondTap) {
      clearTap()
      lastTap.current = { time: 0, x: 0, y: 0 }
      // Ignore a long-held second press (e.g. iOS save-image menu).
      if (e.timeStamp - time < LONG_PRESS_MS) onDoubleTap(press)
      return
    }

    if (e.pointerType !== 'mouse' && e.timeStamp - time >= LONG_PRESS_MS) {
      lastTap.current = { time: 0, x: 0, y: 0 }
      return
    }

    if (!onDoubleTap) {
      lastTap.current = { time: 0, x: 0, y: 0 }
      onTap?.(press)
      return
    }

    lastTap.current = { time: e.timeStamp, x: e.clientX, y: e.clientY }
    if (!onTap) return
    clearTap()
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null
      onTap(press)
    }, DOUBLE_MS)
  }

  const onPointerCancel = () => {
    down.current.active = false
    down.current.isSecondTap = false
    lastTap.current = { time: 0, x: 0, y: 0 }
    clearLongPress()
    longPressed.current = false
  }

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel }
}
