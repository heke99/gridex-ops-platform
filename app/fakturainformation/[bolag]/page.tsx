import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import type { CompanyEnergyMix } from '@/lib/billing/invoiceLegalInformation'
import { loadPublicInvoiceInformation } from '@/lib/billing/publicInvoiceInformationCache'

export const runtime = 'nodejs'

type Props = { params: Promise<{ bolag: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const information = await loadPublicInvoiceInformation((await params).bolag)
  return { title: information ? `Fakturainformation – ${information.companyName}` : 'Fakturainformation' }
}

/** EIFS 2025:4 2 kap.: the shares as a pie chart. The values are also written out, so colour is never the only cue. */
function EnergyMixChart({ mix }: { mix: CompanyEnergyMix }) {
  const parts = [
    { label: 'Förnybart', value: mix.renewablePercent ?? 0, color: '#047857' },
    { label: 'Kärnkraft', value: mix.nuclearPercent ?? 0, color: '#f59e0b' },
    { label: 'Fossilt', value: mix.fossilPercent ?? 0, color: '#334155' },
  ]
  return (
    <figure className="mt-4 flex flex-wrap items-center gap-6">
      <svg viewBox="0 0 42 42" className="h-40 w-40 -rotate-90" role="img" aria-label={parts.map(part => `${part.label} ${String(part.value).replace('.', ',')} %`).join(', ')}>
        {parts.map((part, index) => part.value > 0 ? (
          <circle key={part.label} cx="21" cy="21" r="10" fill="none" stroke={part.color} strokeWidth="20" pathLength={100}
            strokeDasharray={`${part.value} ${100 - part.value}`} strokeDashoffset={-parts.slice(0, index).reduce((sum, earlier) => sum + earlier.value, 0)} />
        ) : null)}
      </svg>
      <figcaption>
        <ul className="space-y-1 text-sm text-slate-800">
          {parts.map(part => (
            <li key={part.label} className="flex items-center gap-2">
              <svg viewBox="0 0 10 10" className="h-3 w-3" aria-hidden="true"><rect width="10" height="10" fill={part.color} /></svg>
              {part.label} {String(part.value).replace('.', ',')} %
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  )
}

export default async function PublicInvoiceInformationPage({ params }: Props) {
  const information = await loadPublicInvoiceInformation((await params).bolag)
  if (!information) notFound()
  return (
    <main className="min-h-screen bg-slate-100 px-6 py-10 text-slate-950">
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <h1 className="text-3xl font-bold tracking-tight">Fakturainformation</h1>
          <p className="mt-3 font-semibold">{information.companyName}</p>
          <p className="mt-1 text-sm text-slate-700">
            {[information.orgNumber ? `Organisationsnummer ${information.orgNumber}` : null, information.address].filter(Boolean).join(' · ')}
          </p>
          <h2 className="mt-5 text-lg font-semibold">Kundtjänst</h2>
          {information.contact.map(line => <p key={line} className="mt-1 text-sm text-slate-700">{line}</p>)}
          <nav aria-label="Innehåll" className="mt-5">
            <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {information.sections.map(section => <li key={section.id}><a href={`#${section.id}`} className="underline">{section.title}</a></li>)}
            </ul>
          </nav>
        </header>
        {information.sections.map(section => (
          <section key={section.id} id={section.id} aria-labelledby={`${section.id}-rubrik`} className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
            <h2 id={`${section.id}-rubrik`} className="text-lg font-semibold">{section.title}</h2>
            {section.id === 'energikallor' && information.energyMix ? <EnergyMixChart mix={information.energyMix} /> : null}
            {section.paragraphs.map(paragraph => <p key={paragraph} className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-800">{paragraph}</p>)}
            {section.links ? (
              <ul className="mt-3 space-y-1 text-sm">
                {section.links.map(item => <li key={item.href}><a href={item.href} className="font-semibold underline">{item.label}</a></li>)}
              </ul>
            ) : null}
          </section>
        ))}
      </div>
    </main>
  )
}
