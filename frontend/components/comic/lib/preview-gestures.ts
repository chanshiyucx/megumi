export const SWIPE_THRESHOLD = 50
export const WHEEL_THRESHOLD = 60
export const WHEEL_IDLE_MS = 200
export const WHEEL_RISE = 6

export type TouchSwipeAction = 'next' | 'prev' | 'close' | null

/**
 * Horizontal swipe flips pages; downward swipe closes preview.
 * Upward swipe is ignored.
 */
export function classifyTouchSwipe(dx: number, dy: number): TouchSwipeAction {
  if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
    return dx < 0 ? 'next' : 'prev'
  }
  if (dy >= SWIPE_THRESHOLD && dy > Math.abs(dx)) {
    return 'close'
  }
  return null
}

/**
 * Stateful detector for trackpad horizontal swipes and horizontal wheel ticks.
 * Allows flipping again while previous trackpad momentum decays, accepts
 * genuine direction reversals without letting 1px opposite-sign noise unlock
 * a double-flip in the original direction, and handles discrete wheel notches.
 */
export function createWheelFlipDetector() {
  let dx = 0
  let reverseDx = 0
  let flipped = false
  let lastSign = 0
  let peak = 0
  let trough = 0

  const reset = () => {
    dx = 0
    reverseDx = 0
    flipped = false
    lastSign = 0
    peak = 0
    trough = 0
  }

  return {
    reset,
    feed(
      deltaX: number,
      deltaY: number,
      deltaMode = 0,
    ): 'next' | 'prev' | null {
      if (Math.abs(deltaX) <= Math.abs(deltaY) || deltaX === 0) return null
      const sign = Math.sign(deltaX)
      const step = Math.abs(deltaX)

      // Discrete line/page wheel ticks (mouse tilt/horizontal wheel) flip directly.
      if (deltaMode !== 0) {
        reset()
        return sign > 0 ? 'next' : 'prev'
      }

      if (flipped) {
        if (lastSign !== 0 && sign !== lastSign) {
          // Track opposite-sign movement separately so a 1px bounce tick
          // cannot drop the momentum lock for the original direction.
          reverseDx += deltaX
          if (Math.abs(reverseDx) < WHEEL_THRESHOLD) return null
          lastSign = sign
          reverseDx = 0
          peak = step
          trough = step
          return sign > 0 ? 'next' : 'prev'
        }
        reverseDx = 0
        const swipingAgain =
          trough <= peak / 2 && step >= trough * 2 + WHEEL_RISE
        if (!swipingAgain) {
          if (step > peak) {
            peak = step
            trough = step
          } else {
            trough = Math.min(trough, step)
          }
          return null
        }
        dx = 0
        flipped = false
      }

      dx += deltaX
      if (Math.abs(dx) < WHEEL_THRESHOLD) return null
      flipped = true
      lastSign = Math.sign(dx)
      reverseDx = 0
      peak = step
      trough = step
      // Positive deltaX (fingers moving left) goes to the next page.
      return dx > 0 ? 'next' : 'prev'
    },
  }
}
