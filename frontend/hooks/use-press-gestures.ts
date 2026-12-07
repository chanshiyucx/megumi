import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type PointerEvent,
  type TouchEvent,
} from 'react'

export const DOUBLE_MS = 320 // max gap from first tap up to second tap down
export const LONG_PRESS_MS = 500 // a press held this long is a long press, not a tap
export const TAP_SLOP = 16 // a press may wiggle this much and still be a "tap"
const GAP_SLOP_MOUSE = 40 // mouse double-click distance tolerance
const GAP_SLOP_TOUCH = 56 // touch double-tap distance tolerance

export interface Press {
  pointerType: string
  x: number
  y: number
  target: EventTarget | null
}

export interface PressPointerInput {
  isPrimary: boolean
  pointerId: number
  pointerType: string
  button: number
  clientX: number
  clientY: number
  timeStamp: number
  target: EventTarget | null
}

export interface PressGestureHandlers {
  onTap?: (press: Press) => void
  onDoubleTap?: (press: Press) => void
  // Touch and pen only: a mouse held down is still a click.
  onLongPress?: (press: Press) => void
}

export interface PressTimerScheduler {
  setTimeout: (fn: () => void, delayMs: number) => number
  clearTimeout: (id: number) => void
}

// Spread onto a child that handles its own tap so the parent's tap/swipe
// gestures don't fire. Deliberately lets pointerup and touchstart bubble so
// an existing parent press or pinch-zoom gesture still terminates cleanly.
export const stopPointerProps = {
  onPointerDown: (e: PointerEvent) => {
    e.stopPropagation()
  },
  onTouchEnd: (e: TouchEvent) => {
    e.stopPropagation()
  },
}

function toPress(e: PressPointerInput): Press {
  return {
    pointerType: e.pointerType,
    x: e.clientX,
    y: e.clientY,
    target: e.target,
  }
}

function isNonPrimaryMouseButton(e: PressPointerInput) {
  return e.pointerType === 'mouse' && e.button !== 0
}

/**
 * Pure, testable state machine for tap, double-tap and long-press gestures.
 * Invariants:
 * - A single tap sequence never fires both `onTap` and `onDoubleTap`.
 * - Secondary fingers (pinch-zoom), non-primary mouse buttons, pointer cancels,
 *   moved-then-returned pointers, and long-held presses never fire tap/double-tap.
 */
export function createPressGestureMachine(
  getHandlers: () => PressGestureHandlers,
  timers: PressTimerScheduler,
) {
  const down = {
    active: false,
    pointerId: -1,
    x: 0,
    y: 0,
    time: 0,
    moved: false,
    isSecondTap: false,
  }
  const lastTap = {
    valid: false,
    pointerType: '',
    time: 0,
    x: 0,
    y: 0,
  }
  let tapTimer: number | null = null
  let longPressTimer: number | null = null
  let longPressed = false

  const resetLastTap = () => {
    lastTap.valid = false
    lastTap.pointerType = ''
    lastTap.time = 0
    lastTap.x = 0
    lastTap.y = 0
  }

  const clearTap = () => {
    if (tapTimer !== null) {
      timers.clearTimeout(tapTimer)
      tapTimer = null
    }
  }

  const clearLongPress = () => {
    if (longPressTimer !== null) {
      timers.clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }

  const cancelAll = () => {
    down.active = false
    down.isSecondTap = false
    resetLastTap()
    clearTap()
    clearLongPress()
    longPressed = false
  }

  return {
    onPointerDown(e: PressPointerInput) {
      if (!e.isPrimary || isNonPrimaryMouseButton(e)) {
        cancelAll()
        return
      }

      // Cancel any pending single tap as soon as a follow-up press lands so a
      // deliberate double-tap cannot misfire as a tap while the finger is down.
      clearTap()
      clearLongPress()
      longPressed = false

      const handlers = getHandlers()
      const gapSlop =
        e.pointerType === 'touch' ? GAP_SLOP_TOUCH : GAP_SLOP_MOUSE
      const gap = e.timeStamp - lastTap.time
      const quick =
        lastTap.valid &&
        lastTap.pointerType === e.pointerType &&
        gap >= 0 &&
        gap < DOUBLE_MS
      const near =
        Math.abs(e.clientX - lastTap.x) < gapSlop &&
        Math.abs(e.clientY - lastTap.y) < gapSlop
      const isSecondTap = Boolean(handlers.onDoubleTap && quick && near)

      down.active = true
      down.pointerId = e.pointerId
      down.x = e.clientX
      down.y = e.clientY
      down.time = e.timeStamp
      down.moved = false
      down.isSecondTap = isSecondTap

      if (handlers.onLongPress && e.pointerType !== 'mouse' && !isSecondTap) {
        const press = toPress(e)
        longPressTimer = timers.setTimeout(() => {
          longPressTimer = null
          longPressed = true
          getHandlers().onLongPress?.(press)
        }, LONG_PRESS_MS)
      }
    },

    onPointerMove(e: PressPointerInput) {
      // pointermove reports button === -1 for mouse drags, so only check isPrimary.
      if (!down.active || !e.isPrimary || e.pointerId !== down.pointerId) return
      if (
        Math.abs(e.clientX - down.x) > TAP_SLOP ||
        Math.abs(e.clientY - down.y) > TAP_SLOP
      ) {
        down.moved = true
        down.isSecondTap = false
        clearLongPress()
      }
    },

    onPointerUp(e: PressPointerInput) {
      if (
        !down.active ||
        !e.isPrimary ||
        e.pointerId !== down.pointerId ||
        isNonPrimaryMouseButton(e)
      ) {
        return
      }
      const { x, y, time, moved, isSecondTap } = down
      down.active = false
      clearLongPress()

      if (longPressed) {
        longPressed = false
        resetLastTap()
        return
      }
      if (
        moved ||
        Math.abs(e.clientX - x) > TAP_SLOP ||
        Math.abs(e.clientY - y) > TAP_SLOP
      ) {
        resetLastTap()
        return
      }

      const handlers = getHandlers()
      const press = toPress(e)
      if (handlers.onDoubleTap && isSecondTap) {
        clearTap()
        resetLastTap()
        // Ignore a long-held second press (e.g. iOS save-image menu).
        if (e.timeStamp - time < LONG_PRESS_MS) handlers.onDoubleTap(press)
        return
      }

      if (e.pointerType !== 'mouse' && e.timeStamp - time >= LONG_PRESS_MS) {
        resetLastTap()
        return
      }

      if (!handlers.onDoubleTap) {
        resetLastTap()
        handlers.onTap?.(press)
        return
      }

      lastTap.valid = true
      lastTap.pointerType = e.pointerType
      lastTap.time = e.timeStamp
      lastTap.x = e.clientX
      lastTap.y = e.clientY

      if (!handlers.onTap) return
      clearTap()
      tapTimer = timers.setTimeout(() => {
        tapTimer = null
        // Clear lastTap when single-tap fires so a jittery follow-up tap can
        // never trigger onDoubleTap after onTap already fired.
        resetLastTap()
        getHandlers().onTap?.(press)
      }, DOUBLE_MS)
    },

    onPointerCancel() {
      cancelAll()
    },

    dispose() {
      cancelAll()
    },
  }
}

/**
 * Tap, double-tap and long press for mouse and touch. With both tap handlers
 * set, a tap waits `DOUBLE_MS` for a possible second one.
 */
export function usePressGestures({
  onTap,
  onDoubleTap,
  onLongPress,
}: PressGestureHandlers) {
  const handlersRef = useRef<PressGestureHandlers>({
    onTap,
    onDoubleTap,
    onLongPress,
  })
  useLayoutEffect(() => {
    handlersRef.current = { onTap, onDoubleTap, onLongPress }
  })

  const machineRef = useRef<ReturnType<
    typeof createPressGestureMachine
  > | null>(null)

  useEffect(
    () => () => {
      machineRef.current?.dispose()
    },
    [],
  )

  return useMemo(() => {
    // Not `??=`: the React Compiler can't compile it yet.
    const getMachine = () => {
      if (!machineRef.current) {
        machineRef.current = createPressGestureMachine(
          () => handlersRef.current,
          {
            setTimeout: (fn, delayMs) => window.setTimeout(fn, delayMs),
            clearTimeout: (id) => window.clearTimeout(id),
          },
        )
      }
      return machineRef.current
    }

    return {
      onPointerDown: (e: PointerEvent) => getMachine().onPointerDown(e),
      onPointerMove: (e: PointerEvent) => getMachine().onPointerMove(e),
      onPointerUp: (e: PointerEvent) => getMachine().onPointerUp(e),
      onPointerCancel: () => getMachine().onPointerCancel(),
    }
  }, [])
}
