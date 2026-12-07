import type { Metadata, Viewport } from 'next'
import '@/styles/index.css'

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf3eb' },
    { media: '(prefers-color-scheme: dark)', color: '#232136' },
  ],
  colorScheme: 'light dark',
  width: 'device-width',
  initialScale: 1,
}

export const metadata: Metadata = {
  title: 'Megumi',
  description: 'Static reader for Megumi manifests',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="zh-CN">
      <body className="flex flex-col">{children}</body>
    </html>
  )
}
