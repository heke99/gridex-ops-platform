'use client'

import { useState } from 'react'
import { searchCaseGuide } from '@/lib/ediel/operations/r443CaseGuide'

const labels = [
  ['owner', 'Ansvar'],
  ['timing', 'Frist eller uppföljning'],
  ['action', 'Styrkt åtgärd eller intern avgränsning'],
  ['open', 'Kvar att pröva'],
  ['source', 'Källstöd'],
] as const

export function ReviewGuide() {
  const [query, setQuery] = useState('')
  const entries = searchCaseGuide(query)
  return (
    <details className="mb-5 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900">
      <summary className="cursor-pointer rounded-xl p-4 font-semibold hover:bg-slate-100 focus-visible:outline-2">
        Allmän vägledning · 13 öppna frågor i R44.3
      </summary>
      <div className="px-4 pb-4">
        <p>Frågorna gäller hela registret. Ingen fråga har kopplats automatiskt till valt ärende.
          En statusändring ger inget tillstånd att återuppta en åtgärd.</p>
        <p className="mt-2">Behåll ursprunglig tidsfrist. Pröva nytt underlag, bolag, parter, mandat och aktuell behörighet för den berörda åtgärden.</p>
        <label className="mt-4 block font-medium" htmlFor="review-guide-filter">Sök på fråga, fält eller ansvar</label>
        <input id="review-guide-filter" type="search" autoComplete="off" maxLength={100}
          className="mt-1 min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 text-base focus-visible:outline-2"
          value={query} onChange={event => setQuery(event.target.value)} />
        <p role="status" className="my-2 text-slate-700">
          {entries.length ? `${entries.length} av 13 frågor` : 'Inga träffar. Prova ett annat sökord.'}
        </p>
        <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {entries.map(row => (
            <details key={row.id} className="[overflow-wrap:anywhere]">
              <summary className="cursor-pointer px-3 py-3 font-medium hover:bg-slate-50 focus-visible:outline-2">
                <span className="mr-2 font-mono text-teal-800">{row.id}</span>{row.question}
              </summary>
              <dl className="space-y-3 px-3 pb-4">
                {labels.map(([key, label]) => (
                  <div key={key}>
                    <dt className="font-semibold">{label}</dt>
                    <dd className="text-slate-700">{row[key]}</dd>
                  </div>
                ))}
              </dl>
            </details>
          ))}
        </div>
      </div>
    </details>
  )
}
