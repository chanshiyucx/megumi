import { apiReadOptional, apiWrite, createWriteQueue } from '@/lib/api'
import { isPlainObject } from '@/lib/guards'

export interface RemoteTabs {
  tabIds: string[]
  initialized: boolean
}

export type RemoteTabMutation =
  | { operation: 'open'; tabId: string }
  | { operation: 'close'; tabId: string }
  | { operation: 'move'; tabId: string; overTabId: string }
  | { operation: 'initialize'; tabIds: string[] }

const EMPTY_REMOTE_TABS: RemoteTabs = {
  tabIds: [],
  initialized: false,
}

const writes = createWriteQueue()

export function normalizeRemoteTabs(value: unknown): RemoteTabs {
  if (!isPlainObject(value)) return EMPTY_REMOTE_TABS
  const seen = new Set<string>()
  const tabIds: string[] = []

  if (Array.isArray(value.tabIds)) {
    for (const valueId of value.tabIds) {
      if (typeof valueId !== 'string') continue
      const tabId = valueId.trim()
      if (!tabId || seen.has(tabId)) continue
      seen.add(tabId)
      tabIds.push(tabId)
    }
  }

  return {
    tabIds,
    initialized: value.initialized === true,
  }
}

// Mutations go out in order; a read waits for them.
export function queueRemoteTabMutation(
  mutation: RemoteTabMutation | RemoteTabMutation[],
) {
  return writes.run(async () => {
    await apiWrite('/tabs', 'PATCH', mutation)
  })
}

export async function fetchRemoteTabs(): Promise<RemoteTabs | null> {
  await writes.idle()
  const raw = await apiReadOptional('/tabs')
  return raw === null ? null : normalizeRemoteTabs(raw)
}
