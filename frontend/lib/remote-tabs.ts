import { apiRequest, apiWrite, createWriteQueue } from '@/lib/api'

export interface RemoteTabs {
  version: 1
  tabIds: string[]
  initialized: boolean
  updatedAt?: string
}

export type RemoteTabMutation =
  | { operation: 'open'; tabId: string }
  | { operation: 'close'; tabId: string }
  | { operation: 'move'; tabId: string; overTabId: string }
  | { operation: 'initialize'; tabIds: string[] }

const EMPTY_REMOTE_TABS: RemoteTabs = {
  version: 1,
  tabIds: [],
  initialized: false,
}

const writes = createWriteQueue()

function normalizeRemoteTabs(value: unknown): RemoteTabs {
  if (!value || typeof value !== 'object') return EMPTY_REMOTE_TABS
  const source = value as Partial<RemoteTabs>
  const seen = new Set<string>()
  const tabIds: string[] = []

  if (Array.isArray(source.tabIds)) {
    for (const valueId of source.tabIds) {
      if (typeof valueId !== 'string') continue
      const tabId = valueId.trim()
      if (!tabId || seen.has(tabId)) continue
      seen.add(tabId)
      tabIds.push(tabId)
    }
  }

  return {
    version: 1,
    tabIds,
    initialized: source.initialized === true,
    updatedAt:
      typeof source.updatedAt === 'string' ? source.updatedAt : undefined,
  }
}

// Mutations go out in order; a read waits for them.
export function queueRemoteTabMutation(
  mutation: RemoteTabMutation | RemoteTabMutation[],
) {
  return writes.run(async () =>
    normalizeRemoteTabs(await apiWrite('/tabs', 'PATCH', mutation)),
  )
}

export async function fetchRemoteTabs(): Promise<RemoteTabs> {
  await writes.idle()
  return normalizeRemoteTabs(await apiRequest('/tabs', { cache: 'no-cache' }))
}
