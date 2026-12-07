import { GridItem } from '@/components/media-card/grid-item'
import type { TagWriter, Video } from '@/types/library'
import { formatClock } from './lib/format-clock'

interface VideoCardProps {
  video: Video
  isSelected: boolean
  onClick: (id: string) => void
  onTags: TagWriter
}

export function VideoCard({
  video,
  isSelected,
  onClick,
  onTags,
}: VideoCardProps) {
  return (
    <GridItem
      title={video.title}
      cover={video.cover}
      duration={
        video.durationMs > 0
          ? formatClock(Math.round(video.durationMs / 1000))
          : undefined
      }
      starred={video.starred}
      deleted={video.deleted}
      isSelected={isSelected}
      onClick={() => onClick(video.id)}
      onStar={() => void onTags(video.id, { starred: !video.starred })}
      onDelete={() => void onTags(video.id, { deleted: !video.deleted })}
    />
  )
}
