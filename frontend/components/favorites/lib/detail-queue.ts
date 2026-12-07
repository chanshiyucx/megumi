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
  hasPendingManual: (prefix: string) => boolean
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
  const runningKeys = new Set<string>()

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
    while (runningKeys.size < maxConcurrency) {
      const next = dequeue()
      if (!next) break
      runningKeys.add(next.key)
      const { key, run } = next
      void Promise.resolve()
        .then(run)
        .catch(() => {})
        .finally(() => {
          runningKeys.delete(key)
          pump()
        })
    }
  }

  return {
    enqueue(tasks) {
      for (const task of tasks) {
        if (runningKeys.has(task.key)) continue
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
    },

    clearPendingAuto(keys) {
      for (const key of keys) {
        const task = getPending(key)
        if (task && !task.manual) deletePending(key)
      }
    },

    hasPendingManual(prefix) {
      for (const bucket of buckets) {
        for (const task of bucket.values()) {
          if (task.manual && task.key.startsWith(prefix)) return true
        }
      }
      return false
    },

    getRunningCount: () => runningKeys.size,
    getPendingCount: () => buckets[0].size + buckets[1].size,
  }
}
