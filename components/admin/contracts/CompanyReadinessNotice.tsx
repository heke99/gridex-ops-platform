import Link from 'next/link'
import type { CompanyGap } from '@/lib/contracts/companyReadiness'

export const COMPANY_READINESS_ID = 'bolaget-innan-avtal'

/** Visas före knappen som tar ett avtal i bruk, så att ingen behöver trycka för att få veta vad som saknas. */
export default function CompanyReadinessNotice({ gaps }: { gaps: CompanyGap[] | null }) {
  if (gaps === null) {
    return <p role="status" className="rounded-2xl border border-slate-300 bg-slate-50 p-4 text-sm text-slate-800">Det gick inte att läsa om bolaget är klart för att ta avtal i bruk. Läs om sidan. Kontrollen görs också när du trycker.</p>
  }
  if (gaps.length === 0) return null
  return (
    <section id={COMPANY_READINESS_ID} aria-label="Innan avtal kan tas i bruk" className="scroll-mt-24 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-black">{gaps.every(gap => gap.wait) ? 'Avtal kan tas i bruk om några minuter' : 'Avtal kan inte tas i bruk ännu'}</h2>
      <p className="mt-1">Du kan skapa och spara utkast redan nu.</p>
      <ul className="mt-2 grid gap-2">
        {gaps.map(gap => (
          <li key={gap.key}>{gap.text}{gap.link ? <> <Link href={gap.link.href} className="font-semibold underline">{gap.link.label}</Link></> : null}</li>
        ))}
      </ul>
    </section>
  )
}
