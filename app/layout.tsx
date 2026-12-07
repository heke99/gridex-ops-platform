import type { Metadata } from 'next'
import { connection } from 'next/server'
import './globals.css'

export const metadata: Metadata = {
  title: 'Gridex Operations',
  description:
    'Operationsplattform för elhandelsbolag med kundintag, avtal, Ediel, mätvärden och faktureringsunderlag.',
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // Every page is rendered per request: proxy.ts sets a per-request nonce CSP
  // and Next can only put that nonce on its scripts at request time. A page
  // prerendered at build time would carry no nonce and its scripts would be
  // blocked.
  await connection()
  return (
    <html lang="sv" data-scroll-behavior="smooth" className="h-full scroll-smooth antialiased">
      <body className="flex min-h-full flex-col bg-slate-50 text-slate-900">
        {children}
      </body>
    </html>
  )
}