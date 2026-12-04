import { useSyncExternalStore } from 'react'

// Below Tailwind's `md`; .98 sidesteps fractional-DPI rounding.
const PHONE_QUERY = '(max-width: 767.98px)'

const getServerPhoneSnapshot = () => false

function subscribe(callback: () => void) {
  const mql = window.matchMedia(PHONE_QUERY)
  mql.addEventListener('change', callback)
  return () => {
    mql.removeEventListener('change', callback)
  }
}

export function useIsPhone() {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE_QUERY).matches,
    getServerPhoneSnapshot,
  )
}
