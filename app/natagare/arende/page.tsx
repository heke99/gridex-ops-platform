import type { Metadata } from 'next'
import { SecureCaseView } from './SecureCaseView'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Ärende till nätägare', robots: { index: false, follow: false, noarchive: true, nosnippet: true }, referrer: 'no-referrer' }

// Sidan är lika för alla. Att öppna den läser inget, visar inget och förbrukar inget.
export default function GridOwnerCasePage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-2xl font-semibold text-slate-950">Ärende till nätägare</h1>
      <SecureCaseView />
    </main>
  )
}
