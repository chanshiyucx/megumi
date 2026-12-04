import { GridItem } from '@/components/media-card/grid-item'
import { useProgressStore } from '@/store/progress'
import type { Comic, FileTags } from '@/types/library'

interface ComicCardProps {
  comic: Comic
  isSelected: boolean
  onClick: (id: string) => void
  onTags: (id: string, tags: FileTags) => Promise<void>
}

export function ComicCard({
  comic,
  isSelected,
  onClick,
  onTags,
}: ComicCardProps) {
  const progress = useProgressStore((s) => s.comics[comic.id])

  return (
    <GridItem
      title={comic.title}
      cover={comic.cover}
      starred={comic.starred}
      deleted={comic.deleted}
      isSelected={isSelected}
      progress={progress}
      onClick={() => {
        onClick(comic.id)
      }}
      onStar={() => void onTags(comic.id, { starred: !comic.starred })}
      onDelete={() => void onTags(comic.id, { deleted: !comic.deleted })}
    />
  )
}
