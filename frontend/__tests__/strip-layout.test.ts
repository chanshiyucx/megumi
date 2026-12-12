import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createOriginalQueue } from '@/components/comic/lib/original-queue'
import {
  classifyTouchSwipe,
  createWheelFlipDetector,
  createWheelTailAbsorber,
  SWIPE_THRESHOLD,
  WHEEL_CLOSE_THRESHOLD,
} from '@/components/comic/lib/preview-gestures'
import {
  clamp,
  createLayout,
  getAnchoredOffset,
  getComicStripCurrentIndex,
  getJumpOffset,
  getStepOffset,
  getVisibleRange,
  MAX_RENDERED_PAGES,
  mergeVisibleRange,
  preloadRank,
  type ComicStripOrientation,
} from '@/components/comic/lib/strip-layout'
import type { Image } from '@/types/library'

const imageArb = (index: number) =>
  fc
    .record({
      width: fc.integer({ min: 0, max: 3000 }),
      height: fc.integer({ min: 0, max: 5000 }),
    })
    .map<Image>(({ width, height }) => ({
      path: `comic/page-${index}.jpg`,
      url: `https://example.com/${index}.jpg`,
      thumbnail: `https://example.com/t-${index}.webp`,
      filename: `${index}.jpg`,
      starred: false,
      width,
      height,
      index,
    }))

const imagesArb = fc
  .integer({ min: 1, max: 40 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => imageArb(i))))

const orientationArb = fc.constantFrom<ComicStripOrientation>(
  'horizontal',
  'vertical',
)

const layoutArb = fc
  .record({
    images: imagesArb,
    width: fc.integer({ min: 100, max: 1600 }),
    height: fc.integer({ min: 100, max: 1200 }),
    orientation: orientationArb,
  })
  .map(({ images, width, height, orientation }) => ({
    images,
    layout: createLayout(images, width, height, orientation)!,
  }))

function makeImage(index: number, width: number, height: number): Image {
  return {
    path: `p-${index}`,
    url: `u-${index}`,
    thumbnail: `t-${index}`,
    filename: `${index}.jpg`,
    starred: false,
    width,
    height,
    index,
  }
}

describe('strip-layout properties', () => {
  it('packs pages contiguously with positive sizes even for 0-dim images', () => {
    fc.assert(
      fc.property(layoutArb, ({ layout, images }) => {
        expect(layout.pages).toHaveLength(images.length)
        expect(layout.pages[0].start).toBe(0)
        for (let i = 0; i < layout.pages.length; i += 1) {
          const p = layout.pages[i]
          expect(p.width).toBeGreaterThanOrEqual(1)
          expect(p.height).toBeGreaterThanOrEqual(1)
          expect(p.size).toBeGreaterThanOrEqual(1)
          expect(p.end).toBe(p.start + p.size)
          if (i > 0) expect(p.start).toBe(layout.pages[i - 1].end)
        }
        expect(layout.totalSize).toBe(layout.pages.at(-1)!.end)
      }),
    )
  })

  it('keeps currentIndex in bounds and preserves unclamped jump targets', () => {
    fc.assert(
      fc.property(
        layoutArb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        ({ layout }, frac) => {
          const maxOffset = Math.max(0, layout.totalSize - layout.viewportSize)
          const offset = frac * maxOffset
          const idx = getComicStripCurrentIndex(layout, offset)
          expect(idx).toBeGreaterThanOrEqual(0)
          expect(idx).toBeLessThan(layout.pages.length)

          // Doc 002: single-viewport comic at 0 must not snap to last page.
          if (layout.totalSize <= layout.viewportSize) {
            expect(getComicStripCurrentIndex(layout, 0)).toBe(0)
          }

          const targetIdx = Math.min(
            layout.pages.length - 1,
            Math.floor(frac * layout.pages.length),
          )
          const page = layout.pages[targetIdx]
          const jumpOffset = getJumpOffset(layout, targetIdx)
          if (
            page.start < maxOffset &&
            jumpOffset + layout.viewportSize < layout.totalSize - 2
          ) {
            expect(getComicStripCurrentIndex(layout, jumpOffset)).toBe(
              targetIdx,
            )
          }
        },
      ),
    )
  })

  it('enforces strict progress on getStepOffset in both orientations', () => {
    fc.assert(
      fc.property(
        layoutArb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        ({ layout }, frac, direction) => {
          const maxOffset = Math.max(0, layout.totalSize - layout.viewportSize)
          const offset = Math.round(frac * maxOffset)
          const next = getStepOffset(layout, offset, direction)
          if (next === null) return
          expect(next).toBeGreaterThanOrEqual(0)
          expect(next).toBeLessThanOrEqual(maxOffset)
          if (direction > 0) expect(next).toBeGreaterThan(offset)
          else expect(next).toBeLessThan(offset)
        },
      ),
    )
  })

  it('walks backward through tall pages and lands cleanly on 0 for near-viewport pages', () => {
    const tall = createLayout(
      [makeImage(0, 400, 1500), makeImage(1, 400, 800)],
      400,
      800,
      'vertical',
    )!
    expect(getStepOffset(tall, 1500, -1)).toBe(700)
    expect(getStepOffset(tall, 700, -1)).toBe(0)
    expect(getStepOffset(tall, 1500, 1)).toBeNull()

    // Page of height viewportSize + 2 (within EDGE_SLOP) must land at 0, not 2.
    const nearViewport = createLayout(
      [makeImage(0, 400, 802), makeImage(1, 400, 800)],
      400,
      800,
      'vertical',
    )!
    expect(getStepOffset(nearViewport, 802, -1)).toBe(0)
  })

  it('keeps visibleRange bounded and mergeVisibleRange idempotent', () => {
    fc.assert(
      fc.property(
        layoutArb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        ({ layout }, frac, direction) => {
          const maxOffset = Math.max(0, layout.totalSize - layout.viewportSize)
          const offset = frac * maxOffset
          const range = getVisibleRange(layout, offset, direction)
          expect(range.start).toBeGreaterThanOrEqual(0)
          expect(range.start).toBeLessThanOrEqual(range.inViewStart)
          expect(range.inViewStart).toBeLessThanOrEqual(range.inViewEnd)
          expect(range.inViewEnd).toBeLessThanOrEqual(range.end)
          expect(range.end).toBeLessThan(layout.pages.length)

          const inViewCount = range.inViewEnd - range.inViewStart + 1
          const renderedCount = range.end - range.start + 1
          expect(renderedCount).toBeLessThanOrEqual(
            Math.max(MAX_RENDERED_PAGES, inViewCount),
          )
          expect(mergeVisibleRange(range, range)).toBeNull()
          for (let i = range.inViewStart; i <= range.inViewEnd; i += 1) {
            expect(preloadRank(i, range)).toBe(0)
          }
        },
      ),
    )
  })

  it('anchors offsets as identity and monotonically for arbitrary fractions', () => {
    fc.assert(
      fc.property(
        imagesArb,
        fc.integer({ min: 200, max: 1200 }),
        fc.integer({ min: 200, max: 1000 }),
        fc.integer({ min: 200, max: 1200 }),
        fc.integer({ min: 200, max: 1000 }),
        orientationArb,
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (images, w1, h1, w2, h2, orientation, r1, r2) => {
          const from = createLayout(images, w1, h1, orientation)!
          const to = createLayout(images, w2, h2, orientation)!
          const fromMax = Math.max(0, from.totalSize - from.viewportSize)
          const toMax = Math.max(0, to.totalSize - to.viewportSize)
          const [f1, f2] = r1 <= r2 ? [r1, r2] : [r2, r1]

          const sample = Math.round(fromMax * f1)
          expect(getAnchoredOffset(from, from, sample)).toBe(
            clamp(sample, 0, fromMax),
          )

          const a = getAnchoredOffset(from, to, Math.round(fromMax * f1))
          const b = getAnchoredOffset(from, to, Math.round(fromMax * f2))
          expect(a).toBeGreaterThanOrEqual(0)
          expect(b).toBeLessThanOrEqual(toMax)
          expect(a).toBeLessThanOrEqual(b)
        },
      ),
    )
  })
})

describe('original-queue properties', () => {
  it('enforces maxPreloads, urgent preemption, strict rank order, and update()', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            urgent: fc.boolean(),
            rank: fc.oneof(
              fc.integer({ min: 0, max: 20 }),
              fc.constant(Infinity),
            ),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        (specs) => {
          const microtasks: (() => void)[] = []
          const flush = () => {
            while (microtasks.length) microtasks.shift()!()
          }
          const maxPreloads = 2
          const queue = createOriginalQueue(maxPreloads, (fn) =>
            microtasks.push(fn),
          )

          const startedPreloadRanks: number[] = []
          let runningUrgent = 0
          let runningPreloads = 0
          const handles: {
            job: ReturnType<typeof queue.schedule>
            urgent: boolean
            rank: number
            started: boolean
            finished: boolean
          }[] = []

          specs.forEach((spec) => {
            const record = {
              job: null as unknown as ReturnType<typeof queue.schedule>,
              urgent: spec.urgent,
              rank: spec.rank,
              started: false,
              finished: false,
            }
            record.job = queue.schedule(spec.urgent, spec.rank, () => {
              record.started = true
              if (record.urgent) {
                runningUrgent += 1
              } else {
                expect(runningUrgent).toBe(0)
                startedPreloadRanks.push(record.rank)
                if (record.rank !== Infinity) {
                  runningPreloads += 1
                  expect(runningPreloads).toBeLessThanOrEqual(maxPreloads)
                }
              }
            })
            handles.push(record)
          })

          flush()
          for (const h of handles) {
            if (h.urgent && !h.finished) {
              h.finished = true
              if (h.started) runningUrgent -= 1
              h.job.finish()
              h.job.finish()
              flush()
            }
          }
          let progress = true
          while (progress) {
            progress = false
            for (const h of handles) {
              if (h.started && !h.finished) {
                h.finished = true
                if (!h.urgent && h.rank !== Infinity) runningPreloads -= 1
                h.job.finish()
                flush()
                progress = true
              }
            }
          }
          // Non-urgent preloads must have started in non-decreasing rank order.
          for (let i = 1; i < startedPreloadRanks.length; i += 1) {
            expect(startedPreloadRanks[i]).toBeGreaterThanOrEqual(
              startedPreloadRanks[i - 1],
            )
          }
          for (const h of handles) {
            if (!h.urgent && h.rank === Infinity) {
              expect(h.started).toBe(false)
              h.job.finish()
            } else {
              expect(h.started).toBe(true)
            }
          }
          expect(queue.size()).toBe(0)
        },
      ),
    )

    // Verify job.update() promotes held Infinity job and frees running slot.
    const tasks: (() => void)[] = []
    const flush = () => {
      while (tasks.length) tasks.shift()!()
    }
    const queue = createOriginalQueue(1, (fn) => tasks.push(fn))
    const log: string[] = []
    const j1 = queue.schedule(false, 1, () => log.push('j1'))
    const j2 = queue.schedule(false, Infinity, () => log.push('j2'))
    flush()
    expect(log).toEqual(['j1'])
    j1.update(false, Infinity) // Running j1 releases its slot
    j2.update(false, 0) // Held j2 becomes runnable
    flush()
    expect(log).toEqual(['j1', 'j2'])
    j1.finish()
    j2.finish()
    expect(queue.size()).toBe(0)
  })
})

describe('preview-gestures properties (regression b7e1583 & d2e4925)', () => {
  it('handles momentum decay, -1 jitter resistance, reversal, reset, and discrete ticks', () => {
    const detector = createWheelFlipDetector()
    // Vertical dominance & zero delta ignored
    expect(detector.feed(0, 0)).toBeNull()
    expect(detector.feed(10, 20)).toBeNull()

    // First swipe to next
    expect(detector.feed(35, 0)).toBeNull()
    expect(detector.feed(35, 0)).toBe('next')

    // Single -1 opposite-sign jitter during momentum must NOT unlock same-dir flip
    expect(detector.feed(-1, 0)).toBeNull()
    expect(detector.feed(25, 0)).toBeNull()
    expect(detector.feed(22, 0)).toBeNull()
    expect(detector.feed(18, 0)).toBeNull()

    // Momentum decays to 5 -> new rise > 5*2 + 6 flips again
    expect(detector.feed(5, 0)).toBeNull()
    expect(detector.feed(40, 0)).toBeNull()
    expect(detector.feed(40, 0)).toBe('next')

    // Genuine opposite-direction swipe (>= 60) flips immediately to prev
    expect(detector.feed(-35, 0)).toBeNull()
    expect(detector.feed(-35, 0)).toBe('prev')

    // reset() clears lock cleanly
    detector.reset()
    expect(detector.feed(65, 0)).toBe('next')

    // Discrete wheel notch (deltaMode = 1) flips every notch
    expect(detector.feed(3, 0, 1)).toBe('next')
    expect(detector.feed(-3, 0, 1)).toBe('prev')
  })

  it('closes on trackpad two-finger swipe down while guarding upward, diagonal, and discrete ticks', () => {
    const detector = createWheelFlipDetector()

    // Upward swipe (deltaY > 0 under natural scrolling) is ignored
    expect(detector.feed(0, 50)).toBeNull()
    expect(detector.feed(0, 50)).toBeNull()

    // Discrete vertical wheel notches (deltaMode = 1) never close
    expect(detector.feed(0, -100, 1)).toBeNull()

    // Partial downward swipe interrupted by upward movement resets accumulator
    expect(detector.feed(0, -(WHEEL_CLOSE_THRESHOLD - 20))).toBeNull()
    expect(detector.feed(0, 10)).toBeNull()
    expect(detector.feed(0, -30)).toBeNull()

    // Partial downward swipe interrupted by horizontal movement resets accumulator
    detector.reset()
    expect(detector.feed(0, -(WHEEL_CLOSE_THRESHOLD - 10))).toBeNull()
    expect(detector.feed(20, -5)).toBeNull()
    expect(detector.feed(0, -20)).toBeNull()

    // Diagonal tie (|deltaX| === |deltaY|) does not accumulate close
    detector.reset()
    expect(detector.feed(50, -50)).toBeNull()
    expect(detector.feed(50, -50)).toBeNull()

    // Genuine trackpad two-finger swipe down (negative deltaY) closes
    detector.reset()
    expect(detector.feed(4, -30)).toBeNull()
    expect(detector.feed(-3, -30)).toBeNull()
    expect(detector.feed(2, -(WHEEL_CLOSE_THRESHOLD - 60))).toBe('close')

    // After closing, state resets cleanly
    expect(detector.feed(0, -20)).toBeNull()

    // Vertical swiping resets uncommitted horizontal dx so slight drift can't flip
    detector.reset()
    expect(detector.feed(40, 0)).toBeNull()
    expect(detector.feed(5, 30)).toBeNull()
    expect(detector.feed(30, 0)).toBeNull()
  })

  it('absorbs decaying swipe-down momentum tail and releases on fresh gestures', () => {
    const shouldAbsorb = createWheelTailAbsorber(30)

    // Still accelerating to peak, then decaying tail -> absorbed
    expect(shouldAbsorb(0, -40)).toBe(true)
    expect(shouldAbsorb(2, -25)).toBe(true)
    expect(shouldAbsorb(1, -12)).toBe(true)
    expect(shouldAbsorb(0, -5)).toBe(true)

    // Sharp re-acceleration after decaying below half peak -> new gesture
    expect(shouldAbsorb(0, -20)).toBe(false)

    // Reversal, horizontal, or discrete wheel immediately releases
    const absorber2 = createWheelTailAbsorber(20)
    expect(absorber2(0, 5)).toBe(false)
    expect(absorber2(15, -10)).toBe(false)
    expect(absorber2(0, -20, 1)).toBe(false)
  })

  it('classifies horizontal, downward, upward, and diagonal touch swipes', () => {
    expect(classifyTouchSwipe(-60, 10)).toBe('next')
    expect(classifyTouchSwipe(60, 10)).toBe('prev')
    expect(classifyTouchSwipe(10, 60)).toBe('close')
    expect(classifyTouchSwipe(50, 50)).toBeNull() // diagonal tie ignored

    fc.assert(
      fc.property(
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: -500, max: 500 }),
        (dx, dy) => {
          const action = classifyTouchSwipe(dx, dy)
          if (Math.abs(dx) >= SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
            expect(action).toBe(dx < 0 ? 'next' : 'prev')
          } else if (dy >= SWIPE_THRESHOLD && dy > Math.abs(dx)) {
            expect(action).toBe('close')
          } else {
            expect(action).toBeNull()
          }
        },
      ),
    )
  })
})
