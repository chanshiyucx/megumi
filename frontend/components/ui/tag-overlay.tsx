import { TagButton } from '@/components/ui/tag-button'
import { TagIcon } from '@/components/ui/tag-icon'
import { cn } from '@/lib/style'

interface TagOverlayProps {
  open: boolean
  title?: string
  starred: boolean
  // Covers (comics, videos) only: pages carry no delete tag.
  deleted?: boolean
  onStar?: () => void
  onDelete?: () => void
  // Collapses the reveal after a tag is toggled.
  onClose?: () => void
  // 'bar' overlays a top bar (title | star) on a full-size page;
  // 'card' pins the icons to the top corners with the title as a bottom caption.
  layout: 'bar' | 'card'
}

const SIZE = {
  bar: { button: 'h-9 w-9', icon: 'h-6 w-6' },
  card: { button: 'h-7 w-7', icon: 'h-5 w-5' },
}

/**
 * Tag controls overlaid on an image (grid, strip, preview). Active tags always
 * show; `open` also reveals inactive icons and the title.
 */
export function TagOverlay({
  open,
  title,
  starred,
  deleted = false,
  onStar,
  onDelete,
  onClose,
  layout,
}: TagOverlayProps) {
  if (!open && !starred && !deleted) return null

  const size = SIZE[layout]
  const corner = layout === 'card'
  const toggle = (fn: () => void) => () => {
    fn()
    onClose?.()
  }

  const trash = (open || deleted) && onDelete && (
    <TagButton
      aria-label="标记删除"
      aria-pressed={deleted}
      className={cn(size.button, corner ? 'absolute top-0 left-0' : 'shrink-0')}
      onClick={toggle(onDelete)}
    >
      <TagIcon kind="trash" active={deleted} className={size.icon} />
    </TagButton>
  )
  const star = (open || starred) && onStar && (
    <TagButton
      aria-label="标记收藏"
      aria-pressed={starred}
      className={cn(
        size.button,
        corner ? 'absolute top-0 right-0' : 'shrink-0',
      )}
      onClick={toggle(onStar)}
    >
      <TagIcon kind="star" active={starred} className={size.icon} />
    </TagButton>
  )

  const titleClass = 'truncate text-center font-bold text-white text-shadow-md'

  if (corner) {
    return (
      <>
        {trash}
        {star}
        {open && title && (
          <div
            className={cn(
              'absolute inset-x-0 bottom-0 px-1 pb-1 text-xs',
              titleClass,
            )}
          >
            {title}
          </div>
        )}
      </>
    )
  }

  return (
    // Taps on the empty bar fall through to the image.
    <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center gap-3 p-0.5">
      {trash}
      <span className={cn('min-w-0 flex-1', titleClass)}>{open && title}</span>
      {star}
    </div>
  )
}
