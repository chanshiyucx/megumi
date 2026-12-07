import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}

// List column beside a reader: full width on phones, three cover columns on
// iPad, four above 87.5rem (in rem so Tailwind orders it after md).
export const LIST_COLUMN_CLASS =
  'w-full flex-1 md:w-99 md:flex-none min-[87.5rem]:w-132'

// A list column holding a header and one scrolling list.
export const LIST_PANEL_CLASS = `min-h-0 flex-col border-r ${LIST_COLUMN_CLASS}`
