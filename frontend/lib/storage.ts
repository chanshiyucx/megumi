// localStorage that never throws: SSR, private mode and quota errors are
// logged and treated as an empty store.

export function readStorage(key: string): unknown {
  if (typeof window === 'undefined') return undefined
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as unknown) : undefined
  } catch (error) {
    console.error(`Failed to read ${key}:`, error)
    return undefined
  }
}

export function writeStorage(key: string, value: unknown) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (error) {
    console.error(`Failed to save ${key}:`, error)
  }
}

export function removeStorage(key: string) {
  if (typeof window === 'undefined') return
  try {
    localStorage.removeItem(key)
  } catch {
    // Restricted storage contexts.
  }
}
