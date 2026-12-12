// Runtime checks for values read from the network or local storage.

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** `record[key]` for own keys only, so "__proto__" or "constructor" never leak. */
export function getOwn<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

/** Defines `record[key] = value` as an own property, even when `key` is "__proto__". */
export function setOwn<K extends string, T>(
  record: Partial<Record<K, T>>,
  key: K,
  value: T,
) {
  if (key === '__proto__') {
    Object.defineProperty(record, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    })
  } else {
    record[key] = value
  }
}

export function exists<T>(value: T | undefined): value is T {
  return value !== undefined
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

export function isPositiveFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** Copies the string-valued `keys` of `source` into a new object. */
export function pickStrings<K extends string>(
  source: Record<string, unknown>,
  keys: readonly K[],
): Partial<Record<K, string>> {
  const result: Partial<Record<K, string>> = {}
  for (const key of keys) {
    const value = source[key]
    if (typeof value === 'string') result[key] = value
  }
  return result
}

/** The items of `byId` named by `ids`, in order, skipping unknown ids. */
export function pickById<T>(
  ids: readonly string[] | undefined,
  byId: Record<string, T>,
): T[] {
  return (ids ?? []).map((id) => getOwn(byId, id)).filter(exists)
}
