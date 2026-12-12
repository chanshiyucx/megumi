import { create } from 'zustand'
import { isPlainObject } from '@/lib/guards'
import {
  queueRemoteTabMutation,
  type RemoteTabMutation,
  type RemoteTabs,
} from '@/lib/remote-tabs'
import { readStorage, removeStorage } from '@/lib/storage'
import type { LibraryType } from '@/types/library'

export interface Tab {
  type: LibraryType
  id: string
  title: string
}

interface TabsState {
  tabs: Tab[]
  activeTab: string
  addTab: (tab: Tab) => void
  removeTab: (tabId: string) => void
  reorderTab: (tabId: string, overTabId: string) => void
  setActiveTab: (tabId: string) => void
}

const LEGACY_TABS_STORAGE_KEY = 'megumi-tabs'
// Matches Worker MAX_TABS so legacy migration never fails with HTTP 400.
const MAX_REMOTE_TABS = 200

let localWriteSeq = 0

export function getTabWriteSeq() {
  return localWriteSeq
}

function syncRemoteTabs(mutation: RemoteTabMutation | RemoteTabMutation[]) {
  void queueRemoteTabMutation(mutation).catch((error) => {
    console.error('Failed to sync tabs:', error)
  })
}

/** Tab ids from the zustand `persist` value written before tabs synced. */
export function parseLegacyTabIds(stored: unknown) {
  if (!isPlainObject(stored) || !isPlainObject(stored.state)) return []
  if (!Array.isArray(stored.state.tabs)) return []

  const tabIds = new Set<string>()
  for (const value of stored.state.tabs) {
    if (!isPlainObject(value)) continue
    const id = value.id
    if (typeof id === 'string' && id) tabIds.add(id)
  }
  return [...tabIds]
}

function readLegacyTabIds() {
  return parseLegacyTabIds(readStorage(LEGACY_TABS_STORAGE_KEY))
}

function clearLegacyTabs() {
  removeStorage(LEGACY_TABS_STORAGE_KEY)
}

export function hydrateTabsFromRemote(
  remoteTabs: RemoteTabs,
  resolveTab: (tabId: string) => Tab | undefined,
  expectedSeq?: number,
) {
  if (expectedSeq !== undefined && expectedSeq !== localWriteSeq) {
    // Keep concurrent local tab mutations, but still prune removed items and
    // refresh titles from the updated catalog.
    useTabsStore.setState((state) => {
      const validTabs = state.tabs
        .map((tab) => resolveTab(tab.id))
        .filter((tab): tab is Tab => Boolean(tab))
      const unchanged =
        validTabs.length === state.tabs.length &&
        validTabs.every(
          (tab, i) =>
            tab.id === state.tabs[i].id &&
            tab.title === state.tabs[i].title &&
            tab.type === state.tabs[i].type,
        )
      if (unchanged) return state
      return {
        tabs: validTabs,
        activeTab: validTabs.some((tab) => tab.id === state.activeTab)
          ? state.activeTab
          : '',
      }
    })
    return
  }

  const legacyTabIds = remoteTabs.initialized ? [] : readLegacyTabIds()
  const sourceIds = legacyTabIds.length ? legacyTabIds : remoteTabs.tabIds
  const resolved: Tab[] = []
  const invalidRemoteIds: string[] = []

  for (const tabId of sourceIds) {
    const tab = resolveTab(tabId)
    if (tab) resolved.push(tab)
    else if (remoteTabs.initialized) invalidRemoteIds.push(tabId)
  }

  const tabs = legacyTabIds.length
    ? resolved.slice(0, MAX_REMOTE_TABS)
    : resolved

  useTabsStore.setState((state) => ({
    tabs,
    activeTab: tabs.some((tab) => tab.id === state.activeTab)
      ? state.activeTab
      : '',
  }))

  if (legacyTabIds.length) {
    const tabIds = tabs.map((tab) => tab.id)
    if (!tabIds.length) {
      clearLegacyTabs()
      return
    }
    void queueRemoteTabMutation({ operation: 'initialize', tabIds })
      .then(clearLegacyTabs)
      .catch((error) => {
        console.error('Failed to migrate local tabs:', error)
      })
    return
  }

  if (remoteTabs.initialized) clearLegacyTabs()
  if (invalidRemoteIds.length) {
    syncRemoteTabs(
      invalidRemoteIds.map((tabId) => ({ operation: 'close', tabId })),
    )
  }
}

export const useTabsStore = create<TabsState>()((set, get) => ({
  tabs: [],
  activeTab: '',
  addTab: (newTab) => {
    const exists = get().tabs.some((tab) => tab.id === newTab.id)
    if (exists) {
      set({ activeTab: newTab.id })
      return
    }
    localWriteSeq += 1
    set((state) => ({
      tabs: [...state.tabs, newTab],
      activeTab: newTab.id,
    }))
    syncRemoteTabs({ operation: 'open', tabId: newTab.id })
  },
  removeTab: (tabId) => {
    const { tabs, activeTab } = get()
    const index = tabs.findIndex((tab) => tab.id === tabId)
    if (index === -1) return

    localWriteSeq += 1
    const nextActive =
      activeTab === tabId
        ? (tabs[index + 1]?.id ?? tabs[index - 1]?.id ?? '')
        : activeTab
    set({
      tabs: tabs.toSpliced(index, 1),
      activeTab: nextActive,
    })
    syncRemoteTabs({ operation: 'close', tabId })
  },
  reorderTab: (tabId, overTabId) => {
    const { tabs } = get()
    const oldIndex = tabs.findIndex((tab) => tab.id === tabId)
    const newIndex = tabs.findIndex((tab) => tab.id === overTabId)
    if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return

    localWriteSeq += 1
    const nextTabs = [...tabs]
    const [tab] = nextTabs.splice(oldIndex, 1)
    nextTabs.splice(newIndex, 0, tab)
    set({ tabs: nextTabs })
    syncRemoteTabs({ operation: 'move', tabId, overTabId })
  },
  setActiveTab: (tabId) => set({ activeTab: tabId }),
}))
