import { useMouseHover } from '@/components/media-card/hooks/use-tag-reveal'
import type { FileTags, Image } from '@/types/library'

type TagWriter = (id: string, imageKey: string, tags: FileTags) => Promise<void>

/**
 * Tag controls for a full-size page, shown on mouse hover (touch uses double
 * tap). Returns `hoverProps` for the page and `controls` for a <TagOverlay>.
 */
export function useImageTags(
  comicId: string,
  image: Image,
  onTags: TagWriter | undefined,
) {
  const { hovered, hoverProps } = useMouseHover()
  const setTag = (tags: FileTags) =>
    void onTags?.(comicId, image.path, tags)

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
