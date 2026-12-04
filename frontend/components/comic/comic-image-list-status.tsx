import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import type { ComicImageStatus } from '@/types/library'

interface ComicImageListStatusProps {
  status: ComicImageStatus
  onRetry: () => void
}

export function ComicImageListStatus({
  status,
  onRetry,
}: ComicImageListStatusProps) {
  const isLoading = status === 'idle' || status === 'loading'

  return (
    <div className="text-subtle flex h-0 flex-1 flex-col items-center justify-center gap-3 text-xs">
      {isLoading ? (
        <div role="status" aria-label="正在加载图片列表">
          <Spinner size="large" />
        </div>
      ) : status === 'failed' ? (
        <>
          <p role="status">图片列表加载失败</p>
          <Button className="h-7 px-3" onClick={onRetry}>
            重试
          </Button>
        </>
      ) : (
        <p role="status">暂无图片</p>
      )}
    </div>
  )
}
