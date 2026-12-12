import { Book as BookIcon, Folder, Star, Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { usePanelNav } from '@/hooks/use-panel-nav'
import { getOwn, pickById } from '@/lib/guards'
import { selectOrderedByTag } from '@/lib/library-queries'
import { cn, LIST_COLUMN_CLASS } from '@/lib/style'
import { useLibraryStore } from '@/store/library'
import { useProgressStore } from '@/store/progress'
import { useUIStore } from '@/store/ui'
import type { Author, Book, Library } from '@/types/library'
import { BookReader } from './book-reader'

interface BookItemProps {
  book: Book
  isSelected: boolean
  onClick: (id: string) => void
}

function BookItem({ book, isSelected, onClick }: BookItemProps) {
  const progress = useProgressStore((s) => s.books[book.id])

  return (
    <Button
      onClick={() => {
        onClick(book.id)
      }}
      className={cn(
        'hover:bg-overlay flex h-8 w-full items-center gap-2 rounded-none px-3 text-sm',
        isSelected ? 'bg-overlay text-love' : 'bg-surface',
        book.deleted && 'text-subtle/40',
      )}
    >
      {book.deleted ? (
        <Trash2 className="h-4 w-4 shrink-0" />
      ) : book.starred ? (
        <Star className="text-love fill-gold/80 h-4 w-4 shrink-0" />
      ) : (
        <BookIcon className="h-4 w-4 shrink-0" />
      )}
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
        <span className="truncate">{book.title}</span>
        <span className="text-subtle/40 flex shrink-0 items-center gap-1 text-xs whitespace-nowrap">
          {progress?.percent > 0 && (
            <span>{Math.round(progress.percent)}%</span>
          )}
        </span>
      </div>
    </Button>
  )
}

interface AuthorItemProps {
  author: Author
  isSelected: boolean
  onSelect: (id: string) => void
}

function AuthorItem({ author, isSelected, onSelect }: AuthorItemProps) {
  return (
    <Button
      onClick={() => {
        onSelect(author.id)
      }}
      className={cn(
        'hover:bg-overlay flex h-8 w-full items-center gap-2 rounded-none px-3 text-left text-sm',
        isSelected ? 'bg-overlay text-love' : 'bg-surface',
      )}
    >
      <Folder className="h-4 w-4 shrink-0" />
      <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
        <span className="truncate">{author.name}</span>
        <span className="text-subtle/40 text-xs">{author.bookCount}</span>
      </div>
    </Button>
  )
}

interface BookLibraryProps {
  selectedLibrary: Library
}

export function BookLibrary({ selectedLibrary }: BookLibraryProps) {
  const setNavStatus = useUIStore((s) => s.setNavStatus)
  const { middleClass, readerClass, readerVisible, openReader } = usePanelNav()

  const authorId = useUIStore(
    (s) => s.navStatus[selectedLibrary.id]?.authorId ?? '',
  )
  const bookId = useUIStore(
    (s) => s.navStatus[selectedLibrary.id]?.bookId ?? '',
  )

  const authorIds = useLibraryStore((s) =>
    getOwn(s.libraryAuthors, selectedLibrary.id),
  )
  const authorsById = useLibraryStore((s) => s.authors)
  const bookIds = useLibraryStore((s) => getOwn(s.authorBooks, authorId))
  const booksById = useLibraryStore((s) => s.books)

  const authors = useMemo(
    () => pickById(authorIds, authorsById),
    [authorIds, authorsById],
  )
  const books = useMemo(
    () => selectOrderedByTag(bookIds, booksById),
    [bookIds, booksById],
  )

  const handleSelectAuthor = (id: string) => {
    if (id === authorId) return
    setNavStatus(selectedLibrary.id, { authorId: id, bookId: '' })
  }

  const handleSelectBook = (id: string) => {
    if (id !== bookId) {
      setNavStatus(selectedLibrary.id, { authorId, bookId: id })
    }
    openReader()
  }

  return (
    <div className="flex h-full w-full">
      <div className={cn('min-h-0', LIST_COLUMN_CLASS, middleClass)}>
        <div className="flex min-w-0 flex-1 flex-col border-r">
          <div className="bg-base text-subtle border-b px-3 py-2 text-xs">
            AUTHORS ({authors.length})
          </div>
          <ScrollArea
            orientation="vertical"
            aria-label="作者列表"
            viewportClassName="h-0 flex-1"
          >
            {authors.map((author) => (
              <AuthorItem
                key={author.id}
                author={author}
                isSelected={authorId === author.id}
                onSelect={handleSelectAuthor}
              />
            ))}
          </ScrollArea>
        </div>

        <div className="flex min-w-0 flex-1 flex-col border-r">
          <div className="bg-base text-subtle border-b px-3 py-2 text-xs">
            BOOKS ({books.length})
          </div>
          <ScrollArea
            orientation="vertical"
            aria-label="书籍列表"
            viewportClassName="h-0 flex-1"
          >
            {books.map((book) => (
              <BookItem
                key={book.id}
                book={book}
                isSelected={bookId === book.id}
                onClick={handleSelectBook}
              />
            ))}
          </ScrollArea>
        </div>
      </div>

      <div className={cn('min-h-0 min-w-0 flex-1', readerClass)}>
        {bookId && (
          <BookReader
            bookId={bookId}
            surface="library"
            readerVisible={readerVisible}
            showReading
          />
        )}
      </div>
    </div>
  )
}
