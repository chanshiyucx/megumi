import fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createWriteQueue } from '@/lib/api'
import type {
  ParagraphFavorite,
  RemoteParagraphMutation,
} from '@/lib/remote-paragraphs'
import type { RemoteTabMutation } from '@/lib/remote-tabs'
import type { LibraryType } from '@/types/library'

// Every remote write is recorded instead of sent; tests decide which fail.
const remote = vi.hoisted(() => ({
  tabMutations: [] as RemoteTabMutation[],
  writeParagraphs: null as
    ((mutations: RemoteParagraphMutation[]) => Promise<void>) | null,
  failParagraphWrite: (): boolean => false,
  remoteParagraphs: {} as Record<string, ParagraphFavorite>,
}))

vi.mock('@/lib/remote-tabs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/remote-tabs')>()),
  queueRemoteTabMutation: (
    mutation: RemoteTabMutation | RemoteTabMutation[],
  ) => {
    remote.tabMutations.push(...[mutation].flat())
    return Promise.resolve()
  },
}))

vi.mock('@/lib/remote-paragraphs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/remote-paragraphs')>()),
  fetchRemoteParagraphs: () => Promise.resolve(remote.remoteParagraphs),
  queueRemoteParagraphMutations: (mutations: RemoteParagraphMutation[]) =>
    remote.writeParagraphs
      ? remote.writeParagraphs(mutations)
      : remote.failParagraphWrite()
        ? Promise.reject(new Error('write failed'))
        : Promise.resolve(),
}))

const { createDetailLoader } = await import('@/store/library')
const { useParagraphsStore } = await import('@/store/paragraphs')
const {
  getTabWriteSeq,
  hydrateTabsFromRemote,
  parseLegacyTabIds,
  useTabsStore,
} = await import('@/store/tabs')
const { mergePersistedUI, useUIStore } = await import('@/store/ui')

type Tab = { type: LibraryType; id: string; title: string }

/** Mirrors `applyTabPatch` in worker/src/index.ts. */
function applyOnWorker(tabIds: string[], mutation: RemoteTabMutation) {
  switch (mutation.operation) {
    case 'initialize':
      return [...mutation.tabIds]
    case 'open':
      return tabIds.includes(mutation.tabId) || tabIds.length >= 200
        ? tabIds
        : [...tabIds, mutation.tabId]
    case 'close':
      return tabIds.filter((id) => id !== mutation.tabId)
    case 'move': {
      const from = tabIds.indexOf(mutation.tabId)
      const to = tabIds.indexOf(mutation.overTabId)
      if (from === -1 || to === -1 || from === to) return tabIds
      const next = [...tabIds]
      const [id] = next.splice(from, 1)
      next.splice(to, 0, id)
      return next
    }
  }
}

const tabIdArb: fc.Arbitrary<string> = fc.constantFrom(
  'a',
  'b',
  'c',
  'd',
  'e',
  'f',
)
const tabActionArb = fc.oneof(
  fc.record({ kind: fc.constant('add' as const), id: tabIdArb }),
  fc.record({ kind: fc.constant('remove' as const), id: tabIdArb }),
  fc.record({
    kind: fc.constant('reorder' as const),
    id: tabIdArb,
    over: tabIdArb,
  }),
  fc.record({
    kind: fc.constant('activate' as const),
    id: fc.oneof(tabIdArb, fc.constant('')),
  }),
)

function resetTabs() {
  remote.tabMutations.length = 0
  useTabsStore.setState({ tabs: [], activeTab: '' })
}

describe('tabs store model (local state ⇄ Worker convergence)', () => {
  beforeEach(resetTabs)

  it('keeps ids unique, activeTab valid, close picks right then left neighbour, and replays identically on the Worker', () => {
    fc.assert(
      fc.property(fc.array(tabActionArb, { maxLength: 60 }), (actions) => {
        resetTabs()
        let workerIds: string[] = []
        for (const action of actions) {
          const before = useTabsStore.getState()
          const seqBefore = getTabWriteSeq()
          const sentBefore = remote.tabMutations.length
          const store = useTabsStore.getState()
          switch (action.kind) {
            case 'add':
              store.addTab({ type: 'book', id: action.id, title: action.id })
              break
            case 'remove':
              store.removeTab(action.id)
              break
            case 'reorder':
              store.reorderTab(action.id, action.over)
              break
            case 'activate':
              // Callers only ever activate an open tab or the library ('').
              store.setActiveTab(
                before.tabs.some((tab) => tab.id === action.id)
                  ? action.id
                  : '',
              )
              break
          }
          const after = useTabsStore.getState()
          const ids = after.tabs.map((tab) => tab.id)

          expect(new Set(ids).size).toBe(ids.length)
          expect(after.activeTab === '' || ids.includes(after.activeTab)).toBe(
            true,
          )

          if (action.kind === 'remove' && before.activeTab === action.id) {
            const index = before.tabs.findIndex((tab) => tab.id === action.id)
            expect(after.activeTab).toBe(
              before.tabs[index + 1]?.id ?? before.tabs[index - 1]?.id ?? '',
            )
          }

          // A write sequence bump happens exactly when a mutation is sent.
          const sent = remote.tabMutations.slice(sentBefore)
          expect(getTabWriteSeq() - seqBefore).toBe(sent.length)
          for (const mutation of sent)
            workerIds = applyOnWorker(workerIds, mutation)
          expect(workerIds).toEqual(ids)
        }
      }),
    )
  })

  it('hydrate keeps resolvable ids in remote order and closes only the unresolvable ones', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(tabIdArb, { maxLength: 6 }),
        fc.uniqueArray(tabIdArb, { maxLength: 6 }),
        (remoteIds, known) => {
          resetTabs()
          const resolve = (id: string): Tab | undefined =>
            known.includes(id) ? { type: 'comic', id, title: id } : undefined
          hydrateTabsFromRemote(
            { tabIds: remoteIds, initialized: true },
            resolve,
          )

          const expected = remoteIds.filter((id) => known.includes(id))
          expect(useTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(
            expected,
          )
          expect(remote.tabMutations).toEqual(
            remoteIds
              .filter((id) => !known.includes(id))
              .map((tabId) => ({ operation: 'close', tabId })),
          )
        },
      ),
    )
  })

  it('hydrate after a concurrent local write keeps local order, only pruning removed items', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(tabIdArb, { minLength: 1, maxLength: 6 }),
        fc.uniqueArray(tabIdArb, { maxLength: 6 }),
        (localIds, known) => {
          resetTabs()
          const seq = getTabWriteSeq()
          for (const id of localIds) {
            useTabsStore.getState().addTab({ type: 'book', id, title: id })
          }
          const active = useTabsStore.getState().activeTab
          remote.tabMutations.length = 0
          hydrateTabsFromRemote(
            { tabIds: ['zzz'], initialized: true },
            (id) =>
              known.includes(id) ? { type: 'book', id, title: id } : undefined,
            seq,
          )
          const kept = localIds.filter((id) => known.includes(id))
          const state = useTabsStore.getState()
          expect(state.tabs.map((tab) => tab.id)).toEqual(kept)
          expect(state.activeTab).toBe(kept.includes(active) ? active : '')
          expect(remote.tabMutations).toEqual([])
        },
      ),
    )
  })

  it('hydrate after a concurrent local write refreshes changed titles without disturbing local order', () => {
    resetTabs()
    const seq = getTabWriteSeq()
    useTabsStore
      .getState()
      .addTab({ type: 'book', id: 'a', title: 'Old Title' })
    hydrateTabsFromRemote(
      { tabIds: ['other'], initialized: true },
      (id) =>
        id === 'a' ? { type: 'book', id: 'a', title: 'New Title' } : undefined,
      seq,
    )
    expect(useTabsStore.getState().tabs).toEqual([
      { type: 'book', id: 'a', title: 'New Title' },
    ])
  })

  it('parseLegacyTabIds keeps the first of each non-empty string id, in order', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            fc.record({
              id: fc.oneof(tabIdArb, fc.constant(''), fc.integer()),
            }),
            fc.anything(),
          ),
        ),
        (tabs) => {
          const ids = parseLegacyTabIds({ state: { tabs } })
          const expected: string[] = []
          for (const tab of tabs) {
            const id = (tab as { id?: unknown } | null)?.id
            if (typeof id === 'string' && id && !expected.includes(id))
              expected.push(id)
          }
          expect(ids).toEqual(expected)
        },
      ),
    )
    for (const junk of [
      null,
      1,
      'x',
      [],
      { state: null },
      { state: { tabs: {} } },
    ]) {
      expect(parseLegacyTabIds(junk)).toEqual([])
    }
  })
})

describe('createDetailLoader (forced refresh supersedes in-flight loads)', () => {
  it('commits only the newest request per id, settles every caller, and dedups unforced calls', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            id: fc.constantFrom('x', 'y'),
            force: fc.boolean(),
            fail: fc.boolean(),
          }),
          { minLength: 1, maxLength: 12 },
        ),
        fc.func(fc.integer()),
        async (calls, order) => {
          const load = createDetailLoader<number>(() => -1)
          const pending: { resolve: () => void; seq: number }[] = []
          const committed = new Map<string, number>()
          const failed = new Map<string, number>()
          const newest = new Map<string, { seq: number; fail: boolean }>()
          const callers: Promise<number>[] = []
          let seq = 0

          for (const call of calls) {
            const mySeq = ++seq
            let started = false
            callers.push(
              load(call.id, call.force, {
                start: () => {
                  started = true
                  newest.set(call.id, { seq: mySeq, fail: call.fail })
                },
                fetch: () =>
                  new Promise<number>((resolve, reject) => {
                    pending.push({
                      seq: mySeq,
                      resolve: () =>
                        call.fail ? reject(new Error('boom')) : resolve(mySeq),
                    })
                  }),
                commit: (value) => committed.set(call.id, value),
                fail: () => failed.set(call.id, mySeq),
              }),
            )
            // An unforced call joins a load already in flight for the id.
            if (!call.force && !started) {
              expect(newest.has(call.id)).toBe(true)
            }
          }

          // Settle fetches in an arbitrary order.
          const queue = [...pending].sort((a, b) => order(a.seq) - order(b.seq))
          for (const item of queue) {
            item.resolve()
            await Promise.resolve()
            await Promise.resolve()
          }
          const results = await Promise.all(callers)
          expect(results).toHaveLength(calls.length)

          for (const [id, latest] of newest) {
            if (latest.fail) {
              expect(failed.get(id)).toBe(latest.seq)
              expect(committed.has(id)).toBe(false)
            } else {
              expect(committed.get(id)).toBe(latest.seq)
              expect(failed.has(id)).toBe(false)
            }
          }
        },
      ),
    )
  })
})

const paragraph = (id: string, text = id): ParagraphFavorite => ({
  id,
  bookTitle: 'book',
  text,
  lineIndex: 0,
  lineCount: 1,
  createdAt: '2026-01-01T00:00:00.000Z',
})

describe('paragraphs store optimistic writes', () => {
  it('sends an undo triggered by a store subscriber after the original write', async () => {
    const entry = paragraph('p1')
    useParagraphsStore.setState({ paragraphs: { p1: entry }, missing: {} })
    const operations: RemoteParagraphMutation['operation'][] = []
    const queue = createWriteQueue()
    remote.writeParagraphs = ([mutation]) =>
      queue.run(async () => {
        operations.push(mutation.operation)
      })
    let restored: Promise<void> | undefined
    const unsubscribe = useParagraphsStore.subscribe(({ paragraphs }) => {
      if (paragraphs.p1) return
      unsubscribe()
      restored = useParagraphsStore.getState().addParagraphs([entry])
    })
    try {
      await useParagraphsStore.getState().removeParagraphs([entry.id])
      await restored
      expect(operations).toEqual(['remove', 'add'])
      expect(useParagraphsStore.getState().paragraphs.p1).toEqual(entry)
    } finally {
      unsubscribe()
      remote.writeParagraphs = null
    }
  })

  it.each([true, false])(
    'keeps the recomputed missing flag until the restore settles (success: %s)',
    async (restoreSucceeds) => {
      const entry = paragraph('p1')
      useParagraphsStore.setState({
        paragraphs: { p1: entry },
        missing: { p1: true },
      })
      const removeResult = Promise.withResolvers<void>()
      const restoreResult = Promise.withResolvers<void>()
      const queue = createWriteQueue()
      remote.writeParagraphs = ([mutation]) =>
        queue.run(() =>
          mutation.operation === 'remove'
            ? removeResult.promise
            : restoreResult.promise,
        )
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const store = useParagraphsStore.getState()
      const removing = store.removeParagraphs([entry.id])
      const restoring = store.addParagraphs([entry])
      store.setMissing({ p1: true })
      try {
        removeResult.resolve()
        await removing
        expect(useParagraphsStore.getState().missing.p1).toBe(true)
      } finally {
        if (restoreSucceeds) restoreResult.resolve()
        else restoreResult.reject(new Error('restore failed'))
        await restoring
        remote.writeParagraphs = null
        errorSpy.mockRestore()
      }
      expect(useParagraphsStore.getState().paragraphs.p1).toEqual(
        restoreSucceeds ? entry : undefined,
      )
      expect(useParagraphsStore.getState().missing.p1).toBe(
        restoreSucceeds ? true : undefined,
      )
    },
  )

  it('keeps a refresh that lands while a write is in flight', async () => {
    const mine = paragraph('p1')
    const theirs = paragraph('p2')
    useParagraphsStore.setState({ paragraphs: {}, missing: {} })
    const write = Promise.withResolvers<void>()
    remote.writeParagraphs = () => write.promise
    const adding = useParagraphsStore.getState().addParagraphs([mine])
    try {
      // Another device added p2; the server has not applied p1 yet.
      remote.remoteParagraphs = { p2: theirs }
      await useParagraphsStore.getState().refresh()
      expect(useParagraphsStore.getState().paragraphs).toEqual({
        p1: mine,
        p2: theirs,
      })
    } finally {
      write.resolve()
      await adding
      remote.writeParagraphs = null
      remote.remoteParagraphs = {}
    }
    expect(useParagraphsStore.getState().paragraphs).toEqual({
      p1: mine,
      p2: theirs,
    })
  })

  it('lets a ready subscriber act on the freshly loaded paragraphs', async () => {
    const entry = paragraph('p1')
    useParagraphsStore.setState({ status: 'idle', paragraphs: {}, missing: {} })
    remote.remoteParagraphs = { p1: entry }
    const write = vi.fn(async () => {})
    remote.writeParagraphs = write
    let removing: Promise<void> | undefined
    const unsubscribe = useParagraphsStore.subscribe((state, previous) => {
      if (state.status === 'ready' && previous.status !== 'ready') {
        removing = state.removeParagraphs([entry.id])
      }
    })
    try {
      await useParagraphsStore.getState().refresh()
      await removing
      expect(write).toHaveBeenCalledExactlyOnceWith([
        { operation: 'remove', id: entry.id },
      ])
      expect(useParagraphsStore.getState().paragraphs).toEqual({})
    } finally {
      unsubscribe()
      remote.writeParagraphs = null
      remote.remoteParagraphs = {}
    }
  })

  it('ends exactly at the model of the writes the Worker accepted (sequential)', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const idArb: fc.Arbitrary<string> = fc.constantFrom(
      'p1',
      'p2',
      'p3',
      'toString',
      '__proto__',
    )
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.record({
              kind: fc.constantFrom('add', 'remove', 'update', 'missing'),
              ids: fc.array(idArb, { minLength: 1, maxLength: 4 }),
              text: fc.constantFrom('one', 'two'),
              fail: fc.boolean(),
            }),
            { maxLength: 25 },
          ),
          async (ops) => {
            useParagraphsStore.setState({
              paragraphs: {},
              missing: {},
              status: 'ready',
            })
            const model = new Map<string, ParagraphFavorite>()
            const missing = new Set<string>()
            for (const op of ops) {
              remote.failParagraphWrite = () => op.fail
              const store = useParagraphsStore.getState()
              if (op.kind === 'missing') {
                for (const id of op.ids) missing.add(id)
                store.setMissing(
                  Object.fromEntries(op.ids.map((id) => [id, true])),
                )
                continue
              }
              const entries = op.ids.map((id) => paragraph(id, op.text))
              if (op.kind === 'add') await store.addParagraphs(entries)
              if (op.kind === 'remove') await store.removeParagraphs(op.ids)
              if (op.kind === 'update') await store.updateParagraphs(entries)
              if (op.fail) continue
              for (const entry of entries) {
                // The Worker's add is idempotent: an existing id is kept.
                if (op.kind === 'add' && !model.has(entry.id)) {
                  model.set(entry.id, entry)
                }
                if (op.kind === 'update' && model.has(entry.id)) {
                  model.set(entry.id, entry)
                }
                if (op.kind === 'remove' && model.delete(entry.id)) {
                  missing.delete(entry.id)
                }
              }
            }
            const state = useParagraphsStore.getState()
            expect(new Map(Object.entries(state.paragraphs))).toEqual(model)
            expect(new Set(Object.keys(state.missing))).toEqual(missing)
          },
        ),
      )
    } finally {
      remote.failParagraphWrite = () => false
      errorSpy.mockRestore()
    }
  })

  it('replays overlapping writes after a request fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const idArb = fc.constantFrom('p1', 'p2', 'p3')
    try {
      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.record({
              kind: fc.constantFrom('add', 'remove', 'update'),
              ids: fc.array(idArb, { minLength: 1, maxLength: 3 }),
              text: fc.constantFrom('v1', 'v2', 'v3'),
              fail: fc.boolean(),
            }),
            { minLength: 2, maxLength: 15 },
          ),
          async (ops) => {
            useParagraphsStore.setState({
              paragraphs: {},
              missing: {},
              status: 'ready',
            })
            const queue = createWriteQueue()
            const workerModel = new Map<string, ParagraphFavorite>()
            let failNext = false

            remote.writeParagraphs = (mutations) => {
              const shouldFail = failNext
              return queue.run(async () => {
                if (shouldFail) throw new Error('network blip')
                for (const m of mutations) {
                  if (m.operation === 'remove') {
                    workerModel.delete(m.id)
                    continue
                  }
                  const previous = workerModel.get(m.paragraph.id)
                  if (m.operation === 'add' && !previous) {
                    workerModel.set(m.paragraph.id, m.paragraph)
                  }
                  if (m.operation === 'update' && previous) {
                    workerModel.set(m.paragraph.id, {
                      ...m.paragraph,
                      createdAt: previous.createdAt,
                    })
                  }
                }
              })
            }

            // Fire all writes concurrently without awaiting between them.
            const store = useParagraphsStore.getState()
            const inFlight = ops.map((op) => {
              failNext = op.fail
              const entries = op.ids.map((id) => paragraph(id, op.text))
              if (op.kind === 'add') return store.addParagraphs(entries)
              if (op.kind === 'remove') return store.removeParagraphs(op.ids)
              return store.updateParagraphs(entries)
            })

            await Promise.all(inFlight)
            expect(
              new Map(Object.entries(useParagraphsStore.getState().paragraphs)),
            ).toEqual(workerModel)
          },
        ),
        { numRuns: 150 },
      )
    } finally {
      remote.writeParagraphs = null
      errorSpy.mockRestore()
    }
  })
})

describe('persisted UI state', () => {
  const persistedKeys = [
    'isSidebarCollapsed',
    'isMiddleCollapsed',
    'isImmersive',
    'theme',
    'comicLibraryViewMode',
    'comicLibrarySortMode',
    'selectedLibraryId',
    'navStatus',
    'favoritesNav',
  ] as const

  it('round-trips valid state, is idempotent, and only ever yields valid values', () => {
    const current = useUIStore.getState()
    fc.assert(
      fc.property(
        fc.record({
          isSidebarCollapsed: fc.boolean(),
          isMiddleCollapsed: fc.boolean(),
          isImmersive: fc.boolean(),
          theme: fc.constantFrom('light', 'dark'),
          comicLibraryViewMode: fc.constantFrom('grid', 'scroll'),
          comicLibrarySortMode: fc.constantFrom(
            'created-asc',
            'created-desc',
            'title',
          ),
          selectedLibraryId: fc.option(fc.string(), { nil: null }),
          navStatus: fc.dictionary(
            fc.string(),
            fc.record(
              { comicId: fc.string(), bookId: fc.string() },
              { requiredKeys: [] },
            ),
          ),
          favoritesNav: fc.record({
            category: fc.constantFrom(
              'comic',
              'image',
              'book',
              'chapter',
              'paragraph',
              'video',
            ),
            imageKey: fc.string(),
          }),
        }),
        fc.anything(),
        (valid, junk) => {
          const merged = mergePersistedUI(valid, current)
          for (const key of persistedKeys)
            expect(merged[key]).toEqual(valid[key])

          const fuzzed = mergePersistedUI(junk, current)
          expect(mergePersistedUI(fuzzed, current)).toEqual(fuzzed)
          expect(['light', 'dark']).toContain(fuzzed.theme)
          expect(typeof fuzzed.isImmersive).toBe('boolean')
          expect(
            fuzzed.selectedLibraryId === null ||
              typeof fuzzed.selectedLibraryId === 'string',
          ).toBe(true)
          // Actions are never replaced by persisted data.
          expect(fuzzed.setTheme).toBe(current.setTheme)
        },
      ),
    )
  })

  it('keeps a library id of "__proto__" as an own key', () => {
    const persisted: unknown = JSON.parse(
      '{"navStatus":{"__proto__":{"comicId":"x"},"a":{"bookId":"y"}}}',
    )
    const { navStatus } = mergePersistedUI(persisted, useUIStore.getState())
    expect(Object.getPrototypeOf(navStatus)).toBe(Object.prototype)
    expect(Object.entries(navStatus)).toEqual([
      ['__proto__', { comicId: 'x' }],
      ['a', { bookId: 'y' }],
    ])
  })
})
