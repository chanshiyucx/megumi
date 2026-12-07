import { Book as BookIcon, Star } from 'lucide-react'
import type { ReactNode } from 'react'
import { VirtuosoGrid } from 'react-virtuoso'
import { ComicCard } from '@/components/comic/comic-card'
import { GridImage } from '@/components/comic/comic-image'
import { COVER_GRID_CLASS } from '@/components/media-card/grid-item'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { VideoCard } from '@/components/video/video-card'
import { chapterFavoriteKey } from '@/lib/favorites'
import { cn } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useParagraphsStore } from '@/store/paragraphs'
import { useProgressStore } from '@/store/progress'
import type { Book, Chapter, Comic, Image, Video } from '@/types/library'
import type { FavoritesLoadState } from './hooks/use-favorites'
import type {
  FavoriteChapterGroup,
  FavoriteImageGroup,
  FavoriteParagraphBlock,
  FavoriteParagraphGroup,
} from './lib/select-favorites'

function ListStatus({
  hasItems,
  status,
}: {
  hasItems?: boolean
  status?: FavoritesLoadState
}) {
  if (status?.failed) {
    return (
      <div
        className={cn(
          'text-subtle flex items-center justify-center gap-2 p-2 text-xs',
          !hasItems && 'flex-1',
        )}
      >
        <span role="status">
          {hasItems ? '部分收藏加载失败' : '收藏加载失败'}
        </span>
        <Button className="h-6 px-2 text-xs" onClick={status.onRetry}>
          重试
        </Button>
      </div>
    )
  }
  if (status?.loading) {
    return (
      <div
        role="status"
        aria-label="正在加载收藏"
        className={cn(
          'flex justify-center p-2',
          !hasItems && 'flex-1 items-center',
        )}
      >
        <Spinner />
      </div>
    )
  }
  if (hasItems) return null
  return (
    <div className="text-subtle flex flex-1 items-center justify-center text-xs">
      暂无收藏
    </div>
  )
}

function GroupedList({
  label,
  hasItems,
  status,
  children,
}: {
  label: string
  hasItems: boolean
  status?: FavoritesLoadState
  children: ReactNode
}) {
  return (
    <>
      {hasItems && (
        <ScrollArea
          orientation="vertical"
          aria-label={label}
          viewportClassName="h-0 flex-1"
        >
          {children}
        </ScrollArea>
      )}
      <ListStatus hasItems={hasItems} status={status} />
    </>
  )
}

function GroupHeader({ title, count }: { title: string; count: number }) {
  return (
    <div className="bg-base text-subtle sticky top-0 z-10 flex h-7 items-center justify-between gap-2 border-b px-3 text-xs">
      <span className="truncate" title={title}>
        {title}
      </span>
      <span className="shrink-0">{count}</span>
    </div>
  )
}

function FavoriteRow({
  selected,
  starred,
  label,
  onSelect,
  onToggle,
  children,
}: {
  selected: boolean
  starred: boolean
  label: string
  onSelect: () => void
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'hover:bg-overlay flex w-full items-start gap-1 px-2 text-sm',
        selected && 'bg-overlay text-love',
        !starred && 'opacity-40',
      )}
    >
      <Button
        className="min-w-0 flex-1 justify-start gap-2 bg-transparent px-1 py-1.5 text-left whitespace-normal"
        aria-current={selected ? 'true' : undefined}
        onClick={onSelect}
      >
        {children}
      </Button>
      <Button
        className="h-8 w-6 bg-transparent"
        title={label}
        aria-label={label}
        aria-pressed={starred}
        onClick={onToggle}
      >
        <Star className={cn('h-4 w-4', starred && 'text-love fill-gold/80')} />
      </Button>
    </div>
  )
}

function FavoriteCoverList<Item extends { id: string; starred: boolean }>({
  label,
  items,
  renderItem,
}: {
  label: string
  items: Item[]
  renderItem: (item: Item) => ReactNode
}) {
  if (!items.length) return <ListStatus />

  return (
    <VirtuosoGrid
      aria-label={label}
      className="flex-1"
      data={items}
      computeItemKey={(_index, item) => item.id}
      itemContent={(_index, item) => (
        <div className={cn(!item.starred && 'opacity-40')}>
          {renderItem(item)}
        </div>
      )}
      listClassName={COVER_GRID_CLASS}
      increaseViewportBy={600}
    />
  )
}

export function FavoriteComics({
  items,
  selectedId,
  onSelect,
}: {
  items: Comic[]
  selectedId?: string
  onSelect: (id: string) => void
}) {
  const updateTags = useLibraryStore((state) => state.updateComicTags)
  return (
    <FavoriteCoverList
      label="收藏漫画"
      items={items}
      renderItem={(comic) => (
        <ComicCard
          comic={comic}
          isSelected={selectedId === comic.id}
          onClick={onSelect}
          onTags={updateTags}
        />
      )}
    />
  )
}

export function FavoriteVideos({
  items,
  selectedId,
  onSelect,
}: {
  items: Video[]
  selectedId?: string
  onSelect: (id: string) => void
}) {
  const updateTags = useLibraryStore((state) => state.updateVideoTags)
  return (
    <FavoriteCoverList
      label="收藏视频"
      items={items}
      renderItem={(video) => (
        <VideoCard
          video={video}
          isSelected={selectedId === video.id}
          onClick={onSelect}
          onTags={updateTags}
        />
      )}
    />
  )
}

const IMAGE_GROUP_ROW_ESTIMATE_PX = 200
const IMAGE_GROUP_COLUMNS_ESTIMATE = 3

function estimateImageGroupHeight(count: number) {
  return (
    Math.max(1, Math.ceil(count / IMAGE_GROUP_COLUMNS_ESTIMATE)) *
    IMAGE_GROUP_ROW_ESTIMATE_PX
  )
}

export function FavoriteImages({
  groups,
  selectedKey,
  status,
  onSelect,
}: {
  groups: FavoriteImageGroup[]
  selectedKey?: string
  status: FavoritesLoadState
  onSelect: (comic: Comic, image: Image) => void
}) {
  const updateTags = useLibraryStore((state) => state.updateComicImageTags)
  return (
    <GroupedList label="收藏图片" hasItems={groups.length > 0} status={status}>
      {groups.map(({ comic, images }, index) => (
        <section key={comic.id}>
          <GroupHeader title={comic.title} count={images.length} />
          {/* Defer off-screen groups on the grid itself so GroupHeader stays sticky. */}
          <div
            className={cn(
              COVER_GRID_CLASS,
              index > 0 && '[content-visibility:auto]',
            )}
            style={
              index > 0
                ? {
                    containIntrinsicSize: `auto none auto ${estimateImageGroupHeight(images.length)}px`,
                  }
                : undefined
            }
          >
            {images.map((image) => (
              <div
                key={image.path}
                className={cn(!image.starred && 'opacity-40')}
              >
                <GridImage
                  comicId={comic.id}
                  image={image}
                  loading="lazy"
                  isSelected={selectedKey === image.path}
                  revealTags
                  onClick={() => onSelect(comic, image)}
                  onTags={updateTags}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
    </GroupedList>
  )
}

function FavoriteBookRow({
  book,
  selected,
  onSelect,
}: {
  book: Book
  selected: boolean
  onSelect: (book: Book) => void
}) {
  const authorName = useLibraryStore(
    (state) => state.authors[book.authorId]?.name,
  )
  const updateTags = useLibraryStore((state) => state.updateBookTags)
  const percent = useProgressStore((state) =>
    Math.round(state.books[book.id]?.percent ?? 0),
  )
  return (
    <FavoriteRow
      selected={selected}
      starred={book.starred}
      label="收藏图书"
      onSelect={() => onSelect(book)}
      onToggle={() => void updateTags(book.id, { starred: !book.starred })}
    >
      <BookIcon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate" title={book.title}>
        {book.title}
      </span>
      <span className="text-subtle/60 max-w-24 shrink-0 truncate text-xs">
        {authorName}
      </span>
      {percent > 0 && (
        <span className="text-subtle/40 shrink-0 text-xs">{percent}%</span>
      )}
    </FavoriteRow>
  )
}

export function FavoriteBooks({
  items,
  selectedId,
  onSelect,
}: {
  items: Book[]
  selectedId?: string
  onSelect: (book: Book) => void
}) {
  return (
    <GroupedList label="收藏图书" hasItems={items.length > 0}>
      {items.map((book) => (
        <FavoriteBookRow
          key={book.id}
          book={book}
          selected={selectedId === book.id}
          onSelect={onSelect}
        />
      ))}
    </GroupedList>
  )
}

export function FavoriteChapters({
  groups,
  selectedKey,
  status,
  onSelect,
}: {
  groups: FavoriteChapterGroup[]
  selectedKey?: string
  status: FavoritesLoadState
  onSelect: (book: Book, chapter: Chapter) => void
}) {
  const updateTags = useLibraryStore((state) => state.updateBookChapterTags)
  return (
    <GroupedList label="收藏章节" hasItems={groups.length > 0} status={status}>
      {groups.map(({ book, chapters }) => (
        <section key={book.id}>
          <GroupHeader title={book.title} count={chapters.length} />
          {chapters.map((chapter) => {
            const key = chapterFavoriteKey(book.id, chapter.lineIndex)
            return (
              <FavoriteRow
                key={key}
                selected={selectedKey === key}
                starred={chapter.starred}
                label="收藏章节"
                onSelect={() => onSelect(book, chapter)}
                onToggle={() =>
                  void updateTags(book.id, chapter.lineIndex, {
                    starred: !chapter.starred,
                  })
                }
              >
                <span className="min-w-0 flex-1 truncate" title={chapter.title}>
                  {chapter.title}
                </span>
              </FavoriteRow>
            )
          })}
        </section>
      ))}
    </GroupedList>
  )
}

function FavoriteParagraphRow({
  block,
  book,
  selectedId,
  onSelect,
  onToggle,
}: {
  block: FavoriteParagraphBlock
  book?: Book
  selectedId?: string
  onSelect: (block: FavoriteParagraphBlock, book?: Book) => void
  onToggle: (block: FavoriteParagraphBlock) => void
}) {
  const [first] = block.paragraphs
  const count = block.paragraphs.length
  const missingCount = useParagraphsStore((state) =>
    book ? block.paragraphs.filter(({ id }) => state.missing[id]).length : 0,
  )
  const text = block.paragraphs.map((paragraph) => paragraph.text).join('\n')

  return (
    <FavoriteRow
      selected={block.paragraphs.some(({ id }) => id === selectedId)}
      starred={block.starred}
      label="收藏段落"
      onSelect={() => onSelect(block, book)}
      onToggle={() => onToggle(block)}
    >
      <span className="block min-w-0 flex-1">
        <span
          className="line-clamp-3 font-serif leading-relaxed whitespace-pre-line"
          title={text}
        >
          {text}
        </span>
        <span className="text-subtle/60 mt-1 flex gap-2 text-xs">
          {first.chapterTitle && (
            <span className="truncate">{first.chapterTitle}</span>
          )}
          {count > 1 && <span className="shrink-0">{count} 段</span>}
          {missingCount > 0 && (
            <span className="text-love shrink-0">
              {count > 1 ? `${missingCount} 段原文已变更` : '原文已变更'}
            </span>
          )}
        </span>
      </span>
    </FavoriteRow>
  )
}

export function FavoriteParagraphs({
  groups,
  selectedId,
  status,
  onSelect,
  onToggle,
}: {
  groups: FavoriteParagraphGroup[]
  selectedId?: string
  status: FavoritesLoadState
  onSelect: (block: FavoriteParagraphBlock, book?: Book) => void
  onToggle: (block: FavoriteParagraphBlock) => void
}) {
  return (
    <GroupedList label="收藏段落" hasItems={groups.length > 0} status={status}>
      {groups.map(({ bookTitle, book, blocks }) => (
        <section key={bookTitle}>
          <GroupHeader
            title={book ? bookTitle : `${bookTitle}（图书不存在）`}
            count={blocks.length}
          />
          {blocks.map((block) => (
            <FavoriteParagraphRow
              key={block.paragraphs[0].id}
              block={block}
              book={book}
              selectedId={selectedId}
              onSelect={onSelect}
              onToggle={onToggle}
            />
          ))}
        </section>
      ))}
    </GroupedList>
  )
}
