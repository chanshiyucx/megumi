export const SHORTCUTS = {
  // Global — tab bar & layout
  toggleImmersive: 'Space',
  closeTab: 'KeyX',
  toggleSidebar: 'KeyS',
  toggleMiddlePanel: 'KeyD',
  prevTab: 'ArrowUp',
  nextTab: 'ArrowDown',

  // Reading — comic & book readers / library
  continueReading: 'KeyP',
  toggleViewMode: 'KeyB',
  toggleToc: 'KeyT',
  toggleItemDeleted: 'KeyC',
  toggleItemStarred: 'KeyV',
  toggleImageStarred: 'KeyM',

  // Image preview navigation
  prevImage: 'ArrowLeft',
  nextImage: 'ArrowRight',

  // Video player
  togglePlayback: 'Space',
  seekBackward: 'ArrowLeft',
  seekForward: 'ArrowRight',
  toggleFullscreen: 'KeyF',
  toggleMuted: 'KeyM',
} as const

export function isButtonLikeTarget(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest('button, a[href], [role="button"]'))
  )
}

export function shouldIgnoreShortcut(
  event: KeyboardEvent,
  { allowInDialog = false }: { allowInDialog?: boolean } = {},
) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  ) {
    return true
  }

  if (
    !allowInDialog &&
    typeof document !== 'undefined' &&
    document.querySelector('dialog[open]')
  ) {
    return true
  }

  const target = event.target
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('input, textarea, select') ||
    (target instanceof HTMLElement && target.isContentEditable),
  )
}
