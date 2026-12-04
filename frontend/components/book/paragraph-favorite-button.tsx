import { Star } from 'lucide-react'
import { cn } from '@/lib/style'

interface ParagraphFavoriteButtonProps {
  x: number
  y: number
  docked: boolean
  count: number
  allStarred: boolean
  onToggle: () => void
}

export function ParagraphFavoriteButton({
  x,
  y,
  docked,
  count,
  allStarred,
  onToggle,
}: ParagraphFavoriteButtonProps) {
  const label = allStarred ? '取消收藏' : '收藏'
  return (
    <button
      type="button"
      className={cn(
        'bg-base text-text absolute z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-sm border whitespace-nowrap shadow-md',
        docked
          ? 'bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 px-4 py-2 text-sm'
          : '-mt-2 -translate-y-full px-3 py-1.5 text-xs',
      )}
      style={docked ? undefined : { left: x, top: y }}
      // Keep the selection alive on desktop; the click uses captured lines.
      onPointerDown={(e) => {
        e.preventDefault()
      }}
      onClick={onToggle}
    >
      <Star
        className={cn('h-3.5 w-3.5', allStarred && 'text-love fill-gold/80')}
      />
      {count > 1 ? `${label} ${count} 段` : label}
    </button>
  )
}
