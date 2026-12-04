import { useMouseHover } from '@/components/media-card/hooks/use-tag-reveal'
import type { Image, ImageTagWriter } from '@/types/library'

export function useImageTags(
  comicId: string,
  image: Image,
  onTags: ImageTagWriter | undefined,
) {
  const { hovered, hoverProps } = useMouseHover()

  const toggleStar = () => {
    void onTags?.(comicId, image.path, { starred: !image.starred })
  }

  return {
    hoverProps,
    controls: {
      open: hovered,
      title: image.filename,
      starred: image.starred,
      onStar: onTags ? toggleStar : undefined,
    },
  }
}
