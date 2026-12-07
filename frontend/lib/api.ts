function getApiUrl() {
  return process.env.NEXT_PUBLIC_MEGUMI_TAGS_API_URL?.replace(/\/$/, '') ?? ''
}

export function isApiConfigured() {
  return getApiUrl() !== ''
}

export async function fetchJson(
  url: string,
  init?: RequestInit,
  allowMissing = false,
) {
  const response = await fetch(url, init)
  if (allowMissing && response.status === 404) return null
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return response.json() as Promise<unknown>
}

export async function apiRequest(path: string, init?: RequestInit) {
  const apiUrl = getApiUrl()
  if (!apiUrl) {
    throw new Error('NEXT_PUBLIC_MEGUMI_TAGS_API_URL is not configured')
  }
  return fetchJson(`${apiUrl}${path}`, init)
}

export function apiWrite(path: string, method: string, body: unknown) {
  return apiRequest(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function apiReadOptional(path: string) {
  const apiUrl = getApiUrl()
  if (!apiUrl) return null
  return fetchJson(`${apiUrl}${path}`, { cache: 'no-cache' }, true)
}

export function createWriteQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(write: () => Promise<T>): Promise<T> {
      const pending = tail.then(write)
      tail = pending.catch(() => undefined)
      return pending
    },
    async idle() {
      // Loop until no new writes were appended while waiting for the previous tail.
      while (true) {
        const current = tail
        await current
        if (tail === current) return
      }
    },
  }
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function getOwn<T>(
  record: Record<string, T>,
  key: string,
): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined
}
