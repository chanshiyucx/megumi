import { Star, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/style'
import { Button } from './button'

interface ReaderHeaderProps {
  title?: string
  actions?: ReactNode
  status?: ReactNode
  hidden?: boolean
}

export function ReaderHeader({
  title,
  actions,
  status,
  hidden = false,
}: ReaderHeaderProps) {
  return (
    <div
      className={cn(
        'bg-base text-subtle relative flex h-8 w-full shrink-0 items-center gap-2 overflow-hidden border-b px-3 text-xs',
        hidden && 'hidden',
      )}
    >
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
      <h3 className="min-w-0 flex-1 truncate text-left" title={title}>
        {title}
      </h3>
      {status && (
        <div className="flex shrink-0 gap-2 whitespace-nowrap">{status}</div>
      )}
    </div>
  )
}

interface TagToggleButtonsProps {
  starred: boolean
  deleted: boolean
  onToggleStarred: () => void
  onToggleDeleted: () => void
}

/** The delete and star toggles of a comic, book or video. */
export function TagToggleButtons({
  starred,
  deleted,
  onToggleStarred,
  onToggleDeleted,
}: TagToggleButtonsProps) {
  return (
    <>
      <Button
        className="h-6 w-6"
        title="标记删除"
        aria-label="标记删除"
        aria-pressed={deleted}
        onClick={onToggleDeleted}
      >
        <Trash2 className={cn('h-4 w-4', deleted && 'text-subtle/40')} />
      </Button>
      <Button
        className="h-6 w-6"
        title="标记收藏"
        aria-label="标记收藏"
        aria-pressed={starred}
        onClick={onToggleStarred}
      >
        <Star className={cn('h-4 w-4', starred && 'text-love fill-gold/80')} />
      </Button>
    </>
  )
}
