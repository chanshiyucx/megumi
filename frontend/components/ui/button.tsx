import { cn } from '@/lib/style'

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>

export function Button({ className, children, ...props }: ButtonProps) {
  return (
    <button
      className={cn(
        'bg-base pointer-events-auto inline-flex shrink-0 cursor-pointer touch-manipulation items-center justify-center gap-2 rounded-sm text-sm whitespace-nowrap transition-all select-none',
        'hover:bg-overlay focus-visible:outline-love focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      type="button"
      {...props}
    >
      {children}
    </button>
  )
}
