import { useMouseHover } from '@/components/media-card/hooks/use-tag-reveal'
import type { FileTags, Image, ImageTagWriter } from '@/types/library'


export function useImageTags(
  comicId: string,
  image: Image,
  onTags: ImageTagWriter | undefined,
) {
  const { hovered, hoverProps } = useMouseHover()
  const setTag = (tags: FileTags) => void onTags?.(comicId, image.path, tags)

  return {
    hoverProps,
    controls: {
      open: hovered,
      title: image.filename,
      starred: image.starred,
      onStar: () => {
        setTag({ starred: !image.starred })
      },
    },
  }
}
