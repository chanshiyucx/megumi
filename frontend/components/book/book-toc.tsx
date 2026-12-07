import { Star } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useClickOutside } from '@/hooks/use-click-outside'
import { cn } from '@/lib/style'
import type { Chapter } from '@/types/library'

interface TableOfContentsProps {
  chapters: Chapter[]
  currentChapterLine?: number
  isCollapsed: boolean
  onSelect: (lineIndex: number) => void
  onToggleFavorite: (chapter: Chapter) => void
  onClose: () => void
}

export function TableOfContents({
  chapters,
  currentChapterLine,
  isCollapsed,
  onSelect,
  onToggleFavorite,
  onClose,
}: TableOfContentsProps) {
  const tocRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useClickOutside(tocRef, onClose, !isCollapsed)

  // Open at the current chapter; later progress doesn't move the list.
  useEffect(() => {
    if (isCollapsed) return
    scrollRef.current
      ?.querySelector('[data-active]')
      ?.scrollIntoView({ block: 'center' })
  }, [isCollapsed])

  return (
    <div
      ref={tocRef}
      inert={isCollapsed}
      className={cn(
        'bg-base absolute top-8 left-0 z-100 h-full w-64 transition-transform duration-300 ease-in-out',
        isCollapsed ? '-translate-x-full' : 'translate-x-0',
      )}
    >
      <ScrollArea ref={scrollRef} viewportClassName="h-full" className="pb-12">
        {chapters.map((chapter) => {
          const isFavorite = chapter.starred
          const isActiveLine = currentChapterLine === chapter.lineIndex
          return (
            <div
              key={chapter.lineIndex}
              data-active={isActiveLine || undefined}
              className="group hover:bg-overlay flex w-full items-center gap-2 px-4 text-sm"
            >
              <Button
                aria-current={isActiveLine ? 'location' : undefined}
                className={cn(
                  'min-w-0 flex-1 justify-start bg-transparent py-2',
                  isActiveLine && 'text-love',
                )}
                onClick={() => onSelect(chapter.lineIndex)}
              >
                <span className="truncate">{chapter.title}</span>
              </Button>
              <Button
                className={cn(
                  'h-7 w-7 shrink-0 bg-transparent transition-opacity focus-visible:opacity-100',
                  isFavorite
                    ? 'opacity-100'
                    : 'opacity-60 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100',
                )}
                title="收藏章节"
                aria-label={`收藏章节：${chapter.title}`}
                aria-pressed={isFavorite}
                onClick={() => onToggleFavorite(chapter)}
              >
                <Star
                  className={cn(
                    'h-4 w-4',
                    isFavorite && 'text-love fill-gold/80',
                  )}
                />
              </Button>
            </div>
          )
        })}
      </ScrollArea>
    </div>
  )
}
