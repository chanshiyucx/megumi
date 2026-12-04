import { type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { stopPointerProps } from '@/hooks/use-press-gestures'
import { cn } from '@/lib/style'

interface TagButtonProps {
  'aria-label'?: string
  'aria-pressed'?: boolean
  className?: string
  onClick: () => void
  children: ReactNode
}

/**
 * Icon button overlaid on an image to toggle a tag; swallows its events so the
 * image's own gestures don't fire.
 */
export function TagButton({
  className,
  onClick,
  children,
  ...props
}: TagButtonProps) {
  return (
    <Button
      className={cn('bg-transparent hover:bg-transparent', className)}
      {...stopPointerProps}
      {...props}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </Button>
  )
}
