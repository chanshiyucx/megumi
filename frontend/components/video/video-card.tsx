import { GridItem } from '@/components/media-card/grid-item'
import type { FileTags, Video } from '@/types/library'

function formatDuration(durationMs: number) {
  const seconds = Math.max(0, Math.round(durationMs / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = seconds % 60
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
    : `${minutes}:${String(remainder).padStart(2, '0')}`
}

interface VideoCardProps {
  video: Video
  isSelected: boolean
  onClick: (id: string) => void
  onTags: (id: string, tags: FileTags) => Promise<void>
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
      duration={formatDuration(video.durationMs)}
      starred={video.starred}
      deleted={video.deleted}
      isSelected={isSelected}
      onClick={() => onClick(video.id)}
      onStar={() => void onTags(video.id, { starred: !video.starred })}
      onDelete={() => void onTags(video.id, { deleted: !video.deleted })}
    />
  )
}
