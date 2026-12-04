import { useRef, useState, type ReactNode } from 'react'
import { BookReader } from '@/components/book/book-reader'
import { ComicPanel } from '@/components/comic/comic-panel'
import { Button } from '@/components/ui/button'
import { VideoPanel } from '@/components/video/video-panel'
import { usePanelNav } from '@/hooks/use-panel-nav'
import {
  bookIdForChapterKey,
  chapterFavoriteKey,
  comicIdForImageKey,
} from '@/lib/favorites'
import { cn, LIST_COLUMN_CLASS } from '@/lib/style'
import { useUIStore } from '@/store/ui'
import type {
  FavoriteCategory,
  FavoritesNavStatus,
  JumpRequest,
} from '@/types/library'
import {
  FavoriteBooks,
  FavoriteChapters,
  FavoriteComics,
  FavoriteImages,
  FavoriteParagraphs,
  FavoriteVideos,
} from './favorites-lists'
import { useFavorites } from './hooks/use-favorites'

const CATEGORIES: { key: FavoriteCategory; label: string }[] = [
  { key: 'comic', label: '漫画' },
  { key: 'image', label: '图片' },
  { key: 'book', label: '图书' },
  { key: 'chapter', label: '章节' },
  { key: 'paragraph', label: '段落' },
  { key: 'video', label: '视频' },
]

function FavoriteCategoryButtons({
  category,
  counts,
  onSelect,
}: {
  category: FavoriteCategory
  counts: Record<FavoriteCategory, number>
  onSelect: (category: FavoriteCategory) => void
}) {
  return (
    <div
      role="group"
      aria-label="收藏分类"
      className="bg-base text-subtle flex h-8 shrink-0 items-center border-b text-xs"
    >
      {CATEGORIES.map(({ key, label }) => (
        <Button
          key={key}
          aria-pressed={category === key}
          className={cn(
            'h-full flex-1 gap-1 rounded-none px-1 text-xs',
            category === key && 'bg-overlay text-love',
            !counts[key] && category !== key && 'text-subtle/40',
          )}
          onClick={() => onSelect(key)}
        >
          <span>{label}</span>
          {counts[key] > 0 && <span>{counts[key]}</span>}
        </Button>
      ))}
    </div>
  )
}

export function FavoritesView() {
  const { readerVisible, middleClass, readerClass, openReader } = usePanelNav()
  const nav = useUIStore((state) => state.favoritesNav)
  const setFavoritesNav = useUIStore((state) => state.setFavoritesNav)
  const { category } = nav
  const {
    favorites,
    comics,
    imageStatus,
    chapterStatus,
    paragraphStatus,
    toggleParagraphBlock,
  } = useFavorites(category)

  const [jumpRequest, setJumpRequest] = useState<JumpRequest>()
  const [playRequest, setPlayRequest] = useState(0)
  const jumpSequence = useRef(0)

  const selectCategory = (next: FavoriteCategory) => {
    if (next === category) return
    setJumpRequest(undefined)
    setPlayRequest(0)
    setFavoritesNav({ category: next })
  }

  const selectResource = (
    selection: Partial<FavoritesNavStatus>,
    jump?: Omit<JumpRequest, 'seq'>,
  ) => {
    setFavoritesNav(selection)
    setJumpRequest(jump && { ...jump, seq: ++jumpSequence.current })
    openReader()
  }

  let list: ReactNode
  let bookId: string | undefined
  let comicId: string | undefined
  switch (category) {
    case 'comic':
      comicId = nav.comicId
      list = (
        <FavoriteComics
          items={favorites.comics}
          selectedId={comicId}
          onSelect={(comicId) => selectResource({ comicId })}
        />
      )
      break
    case 'image':
      comicId = nav.imageKey && comicIdForImageKey(nav.imageKey, comics)
      list = (
        <FavoriteImages
          groups={favorites.imageGroups}
          selectedKey={nav.imageKey}
          status={imageStatus}
          onSelect={(comic, image) =>
            selectResource(
              { imageKey: image.path },
              { id: comic.id, index: image.index },
            )
          }
        />
      )
      break
    case 'book':
      bookId = nav.bookId
      list = (
        <FavoriteBooks
          items={favorites.books}
          selectedId={bookId}
          onSelect={(book) => selectResource({ bookId: book.id })}
        />
      )
      break
    case 'chapter':
      bookId = nav.chapterKey && bookIdForChapterKey(nav.chapterKey)
      list = (
        <FavoriteChapters
          groups={favorites.chapterGroups}
          selectedKey={nav.chapterKey}
          status={chapterStatus}
          onSelect={(book, chapter) =>
            selectResource(
              { chapterKey: chapterFavoriteKey(book.id, chapter.lineIndex) },
              { id: book.id, index: chapter.lineIndex },
            )
          }
        />
      )
      break
    case 'paragraph':
      bookId = favorites.paragraphGroups.find((group) =>
        group.blocks.some((block) =>
          block.paragraphs.some(({ id }) => id === nav.paragraphId),
        ),
      )?.book?.id
      list = (
        <FavoriteParagraphs
          groups={favorites.paragraphGroups}
          selectedId={nav.paragraphId}
          status={paragraphStatus}
          onSelect={(block, book) => {
            const [first] = block.paragraphs
            if (book) {
              selectResource(
                { paragraphId: first.id },
                { id: book.id, index: first.lineIndex, paragraphId: first.id },
              )
            } else {
              setFavoritesNav({ paragraphId: first.id })
            }
          }}
          onToggle={toggleParagraphBlock}
        />
      )
      break
    case 'video':
      list = (
        <FavoriteVideos
          items={favorites.videos}
          selectedId={nav.videoId}
          onSelect={(videoId) => {
            selectResource({ videoId })
            setPlayRequest((request) => request + 1)
          }}
        />
      )
      break
  }

  return (
    <div className="flex h-full w-full">
      <div
        className={cn(
          'min-h-0 flex-col border-r',
          LIST_COLUMN_CLASS,
          middleClass,
        )}
      >
        <FavoriteCategoryButtons
          category={category}
          counts={favorites.counts}
          onSelect={selectCategory}
        />
        {list}
      </div>

      {category === 'comic' || category === 'image' ? (
        <ComicPanel
          key={category}
          comicId={comicId ?? ''}
          className={readerClass}
          readerVisible={readerVisible}
          jumpRequest={jumpRequest}
        />
      ) : category === 'video' ? (
        <VideoPanel
          videoId={nav.videoId ?? ''}
          className={readerClass}
          readerVisible={readerVisible}
          playRequest={playRequest}
        />
      ) : (
        <div className={cn('min-h-0 min-w-0 flex-1', readerClass)}>
          {bookId && (
            <BookReader
              key={category}
              bookId={bookId}
              surface="library"
              readerVisible={readerVisible}
              showReading
              jumpRequest={jumpRequest}
            />
          )}
        </div>
      )}
    </div>
  )
}
