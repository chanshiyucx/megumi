// Over HTTP/2 every request shares the bandwidth, so originals are scheduled
// instead of all starting at once: pages in view load at once, preloads wait
// until those are done and then run a few at a time, lowest rank first. A
// preload ranked Infinity is held until its rank drops; one already running
// finishes but no longer takes a slot, as nothing waits on it.
const DEFAULT_MAX_PRELOADS = 2

interface Job {
  urgent: boolean
  rank: number
  running: boolean
  start: () => void
}

export interface OriginalJob {
  update: (urgent: boolean, rank: number) => void
  finish: () => void
}

export function createOriginalQueue(
  maxPreloads = DEFAULT_MAX_PRELOADS,
  defer: (fn: () => void) => void = queueMicrotask,
) {
  const jobs = new Set<Job>()
  let pumpQueued = false

  function run(job: Job) {
    job.running = true
    job.start()
  }

  // Deferred to a microtask: pages mount in DOM order, so a page above the
  // viewport would otherwise take a slot before the pages in view register.
  function schedulePump() {
    if (pumpQueued) return
    pumpQueued = true
    defer(() => {
      pumpQueued = false
      pump()
    })
  }

  function pump() {
    let preloads = 0
    for (const job of jobs) {
      if (!job.running) continue
      if (job.urgent) return
      if (job.rank !== Infinity) preloads += 1
    }
    const slots = maxPreloads - preloads
    if (slots <= 0) return

    const waiting = [...jobs]
      .filter((job) => !job.running && job.rank !== Infinity)
      .sort((a, b) => a.rank - b.rank)
    for (const job of waiting.slice(0, slots)) {
      run(job)
    }
  }

  return {
    schedule(urgent: boolean, rank: number, start: () => void): OriginalJob {
      const job: Job = { urgent, rank, running: false, start }
      jobs.add(job)
      if (urgent) run(job)
      else schedulePump()

      return {
        update: (nextUrgent, nextRank) => {
          if (!jobs.has(job)) return
          job.urgent = nextUrgent
          job.rank = nextRank
          if (nextUrgent && !job.running) run(job)
          schedulePump()
        },
        finish: () => {
          if (jobs.delete(job)) schedulePump()
        },
      }
    },
    size: () => jobs.size,
  }
}

const defaultQueue = createOriginalQueue()

export function scheduleOriginal(
  urgent: boolean,
  rank: number,
  start: () => void,
): OriginalJob {
  return defaultQueue.schedule(urgent, rank, start)
}
