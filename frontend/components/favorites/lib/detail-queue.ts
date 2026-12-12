export type DetailPriority = 0 | 1

export interface DetailTask {
  key: string
  priority: DetailPriority
  manual?: boolean
  run: () => Promise<unknown>
}

export interface DetailQueue {
  enqueue: (tasks: readonly DetailTask[]) => void
  clearPendingAuto: (keys: ReadonlySet<string>) => void
  hasManualWork: (key: string) => boolean
  subscribe: (listener: () => void) => () => void
  getRunningCount: () => number
  getPendingCount: () => number
}

/**
 * Bounded two-tier priority queue (0 = active category, 1 = background).
 * Dequeue is O(1) via separate FIFO Maps per tier, with in-flight dedup and
 * preservation of manual retry tasks across auto-cleanup.
 */
export function createDetailQueue(maxConcurrency: number): DetailQueue {
  const buckets: [Map<string, DetailTask>, Map<string, DetailTask>] = [
    new Map(),
    new Map(),
  ]
  const running = new Map<string, DetailTask>()
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const listener of listeners) listener()
  }

  const getPending = (key: string) => buckets[0].get(key) ?? buckets[1].get(key)

  const deletePending = (key: string) => {
    buckets[0].delete(key)
    buckets[1].delete(key)
  }

  const dequeue = (): DetailTask | undefined => {
    for (const bucket of buckets) {
      const first = bucket.entries().next()
      if (!first.done) {
        const [key, task] = first.value
        bucket.delete(key)
        return task
      }
    }
    return undefined
  }

  const pump = () => {
    while (running.size < maxConcurrency) {
      const next = dequeue()
      if (!next) break
      const { key, run, manual } = next
      running.set(key, next)
      void Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(() => {
          running.delete(key)
          pump()
          if (manual) notify()
        })
    }
  }

  return {
    enqueue(tasks) {
      let touchedManual = false
      for (const task of tasks) {
        if (running.has(task.key)) continue
        if (task.manual) touchedManual = true
        const existing = getPending(task.key)
        if (existing) {
          const nextPriority: DetailPriority =
            existing.priority === 0 || task.priority === 0 ? 0 : 1
          const nextRun =
            !existing.manual || task.manual ? task.run : existing.run
          const nextManual = Boolean(existing.manual || task.manual)
          if (nextPriority !== existing.priority) {
            deletePending(task.key)
            buckets[nextPriority].set(task.key, {
              key: task.key,
              priority: nextPriority,
              manual: nextManual,
              run: nextRun,
            })
          } else {
            existing.run = nextRun
            existing.manual = nextManual
          }
        } else {
          buckets[task.priority].set(task.key, { ...task })
        }
      }
      pump()
      if (touchedManual) notify()
    },

    clearPendingAuto(keys) {
      for (const key of keys) {
        const task = getPending(key)
        if (task && !task.manual) deletePending(key)
      }
    },

    hasManualWork(key) {
      return Boolean(running.get(key)?.manual || getPending(key)?.manual)
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    getRunningCount: () => running.size,
    getPendingCount: () => buckets[0].size + buckets[1].size,
  }
}
