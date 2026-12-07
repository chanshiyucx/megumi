import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  createPressGestureMachine,
  DOUBLE_MS,
  LONG_PRESS_MS,
  TAP_SLOP,
  type PressPointerInput,
} from '@/hooks/use-press-gestures'

function createFakeTimers() {
  let nextId = 1
  const pending = new Map<number, { fn: () => void; at: number }>()
  let now = 0

  return {
    scheduler: {
      setTimeout(fn: () => void, delayMs: number) {
        const id = nextId++
        pending.set(id, { fn, at: now + delayMs })
        return id
      },
      clearTimeout(id: number) {
        pending.delete(id)
      },
    },
    advance(ms: number) {
      const target = now + ms
      while (true) {
        let nextEntry: [number, { fn: () => void; at: number }] | undefined
        for (const entry of pending) {
          if (
            entry[1].at <= target &&
            (!nextEntry || entry[1].at < nextEntry[1].at)
          ) {
            nextEntry = entry
          }
        }
        if (!nextEntry) break
        const [id, item] = nextEntry
        now = item.at
        pending.delete(id)
        item.fn()
      }
      now = target
    },
  }
}

function ptr(overrides: Partial<PressPointerInput> = {}): PressPointerInput {
  return {
    isPrimary: true,
    pointerId: 1,
    pointerType: 'touch',
    button: 0,
    clientX: 100,
    clientY: 100,
    timeStamp: 0,
    target: null,
    ...overrides,
  }
}

describe('press-gestures state machine (regression d2e4925)', () => {
  it('never fires both onTap and onDoubleTap under timer jitter or non-monotonic timestamps', () => {
    const timers = createFakeTimers()
    const events: string[] = []
    const machine = createPressGestureMachine(
      () => ({
        onTap: () => events.push('tap'),
        onDoubleTap: () => events.push('double'),
      }),
      timers.scheduler,
    )

    // Tap 1 at t=1000..1020
    machine.onPointerDown(ptr({ timeStamp: 1000 }))
    machine.onPointerUp(ptr({ timeStamp: 1020 }))
    timers.advance(DOUBLE_MS)
    expect(events).toEqual(['tap'])

    // Tap 2 arrives with hardware timeStamp 1330 (< 1020 + DOUBLE_MS)
    machine.onPointerDown(ptr({ timeStamp: 1330 }))
    machine.onPointerUp(ptr({ timeStamp: 1350 }))
    expect(events).toEqual(['tap'])
    timers.advance(DOUBLE_MS)
    expect(events).toEqual(['tap', 'tap'])

    // onDoubleTap-only mode: non-monotonic timestamp must not trigger double-tap
    const doubleEvents: string[] = []
    const doubleOnly = createPressGestureMachine(
      () => ({ onDoubleTap: () => doubleEvents.push('double') }),
      timers.scheduler,
    )
    doubleOnly.onPointerDown(ptr({ timeStamp: 500 }))
    doubleOnly.onPointerUp(ptr({ timeStamp: 510 }))
    doubleOnly.onPointerDown(ptr({ timeStamp: 400 }))
    doubleOnly.onPointerUp(ptr({ timeStamp: 410 }))
    expect(doubleEvents).toEqual([])
  })

  it('guards pinch-zoom, right-click, long-hold, move-return, pointerId, pen & dispose', () => {
    const timers = createFakeTimers()
    const events: string[] = []
    const machine = createPressGestureMachine(
      () => ({
        onTap: () => events.push('tap'),
        onDoubleTap: () => events.push('double'),
        onLongPress: () => events.push('long'),
      }),
      timers.scheduler,
    )

    // 1. Secondary finger cancels pending tap & double-tap
    machine.onPointerDown(ptr({ timeStamp: 10 }))
    machine.onPointerUp(ptr({ timeStamp: 20 }))
    machine.onPointerDown(
      ptr({ isPrimary: false, pointerId: 2, timeStamp: 50 }),
    )
    timers.advance(DOUBLE_MS)
    expect(events).toEqual([])

    // 2. Right-click cancels lastTap AND active left-down
    machine.onPointerDown(ptr({ pointerType: 'mouse', timeStamp: 100 }))
    machine.onPointerUp(ptr({ pointerType: 'mouse', timeStamp: 120 }))
    machine.onPointerDown(
      ptr({ pointerType: 'mouse', button: 2, timeStamp: 150 }),
    )
    machine.onPointerDown(ptr({ pointerType: 'mouse', timeStamp: 180 }))
    machine.onPointerUp(ptr({ pointerType: 'mouse', timeStamp: 200 }))
    expect(events).toEqual([])
    timers.advance(DOUBLE_MS)
    expect(events).toEqual(['tap'])

    events.length = 0
    machine.onPointerDown(ptr({ pointerType: 'mouse', timeStamp: 600 }))
    machine.onPointerDown(
      ptr({ pointerType: 'mouse', button: 2, timeStamp: 620 }),
    )
    machine.onPointerUp(ptr({ pointerType: 'mouse', timeStamp: 640 }))
    timers.advance(DOUBLE_MS)
    expect(events).toEqual([])

    // 3. Long-held second press does not fire double-tap
    machine.onPointerDown(ptr({ timeStamp: 1000 }))
    machine.onPointerUp(ptr({ timeStamp: 1020 }))
    machine.onPointerDown(ptr({ timeStamp: 1100 }))
    machine.onPointerUp(ptr({ timeStamp: 1100 + LONG_PRESS_MS }))
    timers.advance(DOUBLE_MS)
    expect(events).toEqual([])

    // 4. Moved past TAP_SLOP then returned does not fire tap
    machine.onPointerDown(ptr({ clientX: 100, clientY: 100, timeStamp: 2000 }))
    machine.onPointerMove(
      ptr({ clientX: 100 + TAP_SLOP + 5, clientY: 100, timeStamp: 2010 }),
    )
    machine.onPointerUp(ptr({ clientX: 100, clientY: 100, timeStamp: 2020 }))
    timers.advance(DOUBLE_MS)
    expect(events).toEqual([])

    // 5. Mismatched pointerId on move/up is ignored
    machine.onPointerDown(ptr({ pointerId: 7, timeStamp: 2500 }))
    machine.onPointerMove(
      ptr({ pointerId: 8, clientX: 200, clientY: 200, timeStamp: 2510 }),
    )
    machine.onPointerUp(ptr({ pointerId: 8, timeStamp: 2520 }))
    machine.onPointerUp(ptr({ pointerId: 7, timeStamp: 2530 }))
    timers.advance(DOUBLE_MS)
    expect(events).toEqual(['tap'])

    // 6. Pen long-press fires; mouse long-hold is still a click
    events.length = 0
    machine.onPointerDown(ptr({ pointerType: 'pen', timeStamp: 3000 }))
    timers.advance(LONG_PRESS_MS)
    machine.onPointerUp(ptr({ pointerType: 'pen', timeStamp: 3550 }))
    expect(events).toEqual(['long'])

    events.length = 0
    machine.onPointerDown(ptr({ pointerType: 'mouse', timeStamp: 4000 }))
    timers.advance(LONG_PRESS_MS + 50)
    machine.onPointerUp(ptr({ pointerType: 'mouse', timeStamp: 4550 }))
    timers.advance(DOUBLE_MS)
    expect(events).toEqual(['tap'])

    // 7. dispose() clears pending state & timers
    events.length = 0
    machine.onPointerDown(ptr({ timeStamp: 5000 }))
    machine.dispose()
    machine.onPointerUp(ptr({ timeStamp: 5010 }))
    timers.advance(LONG_PRESS_MS + DOUBLE_MS)
    expect(events).toEqual([])

    // 8. timeStamp === 0 double-tap works
    machine.onPointerDown(ptr({ timeStamp: 0 }))
    machine.onPointerUp(ptr({ timeStamp: 0 }))
    machine.onPointerDown(ptr({ timeStamp: 100 }))
    machine.onPointerUp(ptr({ timeStamp: 120 }))
    expect(events).toEqual(['double'])
  })

  it('property: random pointer streams respect cancel, right-click & single-fire invariants', () => {
    type Action =
      | {
          kind: 'down'
          x: number
          y: number
          dt: number
          isPrimary: boolean
          pointerId: number
          button: number
          pointerType: 'mouse' | 'touch' | 'pen'
        }
      | {
          kind: 'move'
          x: number
          y: number
          dt: number
          isPrimary: boolean
          pointerId: number
        }
      | {
          kind: 'up'
          x: number
          y: number
          dt: number
          isPrimary: boolean
          pointerId: number
          button: number
          pointerType: 'mouse' | 'touch' | 'pen'
        }
      | { kind: 'cancel' }
      | { kind: 'tick'; ms: number }

    const pType = fc.constantFrom<'mouse' | 'touch' | 'pen'>(
      'mouse',
      'touch',
      'pen',
    )
    const actionArb: fc.Arbitrary<Action> = fc.oneof(
      fc.record({
        kind: fc.constant('down' as const),
        x: fc.integer({ min: 80, max: 160 }),
        y: fc.integer({ min: 80, max: 160 }),
        dt: fc.integer({ min: 1, max: 700 }),
        isPrimary: fc.boolean(),
        pointerId: fc.constantFrom(1, 2),
        button: fc.constantFrom(0, 2),
        pointerType: pType,
      }),
      fc.record({
        kind: fc.constant('move' as const),
        x: fc.integer({ min: 50, max: 200 }),
        y: fc.integer({ min: 50, max: 200 }),
        dt: fc.integer({ min: 1, max: 100 }),
        isPrimary: fc.boolean(),
        pointerId: fc.constantFrom(1, 2),
      }),
      fc.record({
        kind: fc.constant('up' as const),
        x: fc.integer({ min: 80, max: 160 }),
        y: fc.integer({ min: 80, max: 160 }),
        dt: fc.integer({ min: 1, max: 700 }),
        isPrimary: fc.boolean(),
        pointerId: fc.constantFrom(1, 2),
        button: fc.constantFrom(0, 2),
        pointerType: pType,
      }),
      fc.constant({ kind: 'cancel' as const }),
      fc.record({
        kind: fc.constant('tick' as const),
        ms: fc.integer({ min: 10, max: 600 }),
      }),
    )

    fc.assert(
      fc.property(fc.array(actionArb, { maxLength: 40 }), (actions) => {
        const timers = createFakeTimers()
        let timeStamp = 0
        const fired: string[] = []
        const machine = createPressGestureMachine(
          () => ({
            onTap: () => fired.push('tap'),
            onDoubleTap: () => fired.push('double'),
            onLongPress: () => fired.push('long'),
          }),
          timers.scheduler,
        )

        for (const action of actions) {
          const before = fired.length
          if (action.kind === 'down') {
            timeStamp += action.dt
            machine.onPointerDown(
              ptr({
                clientX: action.x,
                clientY: action.y,
                isPrimary: action.isPrimary,
                pointerId: action.pointerId,
                button: action.button,
                pointerType: action.pointerType,
                timeStamp,
              }),
            )
            // Right-click or secondary finger must clear all pending timers.
            if (
              !action.isPrimary ||
              (action.pointerType === 'mouse' && action.button !== 0)
            ) {
              const afterClear = fired.length
              timers.advance(LONG_PRESS_MS + DOUBLE_MS)
              expect(fired.length).toBe(afterClear)
            }
          } else if (action.kind === 'move') {
            timeStamp += action.dt
            machine.onPointerMove(
              ptr({
                clientX: action.x,
                clientY: action.y,
                isPrimary: action.isPrimary,
                pointerId: action.pointerId,
                timeStamp,
              }),
            )
          } else if (action.kind === 'up') {
            timeStamp += action.dt
            machine.onPointerUp(
              ptr({
                clientX: action.x,
                clientY: action.y,
                isPrimary: action.isPrimary,
                pointerId: action.pointerId,
                button: action.button,
                pointerType: action.pointerType,
                timeStamp,
              }),
            )
          } else if (action.kind === 'cancel') {
            machine.onPointerCancel()
            const afterCancel = fired.length
            timers.advance(LONG_PRESS_MS + DOUBLE_MS)
            expect(fired.length).toBe(afterCancel)
          } else {
            timers.advance(action.ms)
          }
          expect(fired.length - before).toBeLessThanOrEqual(1)
        }
        machine.dispose()
      }),
    )
  })
})
