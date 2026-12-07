import { useSyncExternalStore } from 'react'

// Below Tailwind's `md`; .98 sidesteps fractional-DPI rounding.
const PHONE_QUERY = '(max-width: 767.98px)'

let phoneMql: MediaQueryList | null = null

function getPhoneMql() {
  if (typeof window === 'undefined') return null
  return (phoneMql ??= window.matchMedia(PHONE_QUERY))
}

export function isPhoneViewport() {
  return getPhoneMql()?.matches ?? false
}

const getServerPhoneSnapshot = () => false

function subscribe(callback: () => void) {
  const mql = getPhoneMql()
  if (!mql) return () => {}
  mql.addEventListener('change', callback)
  return () => {
    mql.removeEventListener('change', callback)
  }
}

export function useIsPhone() {
  return useSyncExternalStore(
    subscribe,
    isPhoneViewport,
    getServerPhoneSnapshot,
  )
}
