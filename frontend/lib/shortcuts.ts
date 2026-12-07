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

export function shouldIgnoreShortcut(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return true
  }

  const target = event.target
  if (!(target instanceof Element)) return false
  return Boolean(
    target.closest('input, textarea, select, dialog[open]') ||
    (target instanceof HTMLElement && target.isContentEditable),
  )
}
