import type { CSSProperties } from 'react'
import { cn } from '@/lib/style'

type Size = 'small' | 'large'

interface SpinnerProps {
  size?: Size
}

const LINE_ORDERS = [0, 1, 2, 3, 4] as const

export function Spinner({ size = 'small' }: SpinnerProps) {
  const gap = size === 'small' ? 'gap-0.5' : 'gap-2'
  const height = size === 'small' ? 'h-6' : 'h-10'
  return (
    <span aria-hidden="true" className={cn(gap, 'flex')}>
      {LINE_ORDERS.map((order) => (
        <span
          key={order}
          style={{ '--delay': `${order * 0.1}s` } as CSSProperties}
          className={cn(
            height,
            'animate-spinner-scale bg-muted inline-block w-1 rounded-md',
          )}
        />
      ))}
    </span>
  )
}
