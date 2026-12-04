const API_URL =
  process.env.NEXT_PUBLIC_MEGUMI_TAGS_API_URL?.replace(/\/$/, '') ?? ''

export function isApiConfigured() {
  return API_URL !== ''
}

async function send(url: string, init?: RequestInit, allowMissing = false) {
  const response = await fetch(url, init)
  if (allowMissing && response.status === 404) return null
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return response.json() as Promise<unknown>
}

export async function apiRequest(path: string, init?: RequestInit) {
  if (!isApiConfigured()) {
    throw new Error('NEXT_PUBLIC_MEGUMI_TAGS_API_URL is not configured')
  }
  return send(`${API_URL}${path}`, init)
}

export function apiWrite(path: string, method: string, body: unknown) {
  return apiRequest(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export async function apiReadOptional(path: string) {
  if (!isApiConfigured()) return null
  return send(`${API_URL}${path}`, { cache: 'no-cache' }, true)
}

export function createWriteQueue() {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    run<T>(write: () => Promise<T>): Promise<T> {
      const pending = tail.then(write)
      tail = pending.catch(() => undefined)
      return pending
    },
    idle: () => tail.then(() => undefined),
  }
}
