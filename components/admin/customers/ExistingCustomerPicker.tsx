'use client'

import { useId, useState, useTransition } from 'react'
import { searchExistingCustomersAction, type ExistingCustomerMatch } from '@/app/admin/customers/intake/existingCustomerSearch'
import { useIntakeCompanyId } from '@/components/admin/customers/IntakeCompanyBinding'

const button = 'min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60'

export function existingCustomerLabel(match: ExistingCustomerMatch): string {
  return [match.name, match.customerNumber ? `kundnummer ${match.customerNumber}` : null, match.contact].filter(Boolean).join(' · ')
}

/** Finds the customer by name, customer number, e-mail or phone; the form still submits the customer's id. */
export function ExistingCustomerPicker({ defaultValue, inputClassName }: { defaultValue: string; inputClassName: string }) {
  const companyId = useIntakeCompanyId()
  const inputId = useId()
  const [selected, setSelected] = useState<{ id: string; label: string } | null>(
    defaultValue ? { id: defaultValue, label: 'Kunden du valde tidigare' } : null,
  )
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<ExistingCustomerMatch[]>([])
  const [message, setMessage] = useState('')
  const [pending, startTransition] = useTransition()

  function search() {
    if (!companyId || pending) return
    startTransition(async () => {
      const result = await searchExistingCustomersAction(companyId, query)
      setMatches(result.ok ? result.matches : [])
      setMessage(!result.ok
        ? result.message
        : result.matches.length === 0
          ? 'Ingen kund hittades. Kontrollera stavningen eller sök på kundnumret.'
          : result.hasMore
            ? 'Fler kunder matchar. Skriv mer av namnet eller kundnumret.'
            : `${result.matches.length} ${result.matches.length === 1 ? 'kund' : 'kunder'} hittades.`)
    })
  }

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 text-sm md:col-span-2">
      <input type="hidden" name="existingCustomerId" value={selected?.id ?? ''} />
      <label htmlFor={inputId} className="text-slate-700">Sök befintlig kund</label>
      {selected ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-emerald-950">
          <p className="min-w-0 break-words"><span className="font-semibold">Vald kund:</span> {selected.label}</p>
          <button type="button" className={button} onClick={() => setSelected(null)}>Ta bort valet</button>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={inputId}
          type="search"
          value={query}
          maxLength={200}
          autoComplete="off"
          placeholder="Namn, kundnummer, e-post eller telefon"
          className={`${inputClassName} min-w-0 flex-1`}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter searches here; it must not submit the whole registration.
            if (event.key === 'Enter') { event.preventDefault(); search() }
          }}
        />
        <button type="button" className={button} disabled={pending || !companyId || query.trim().length < 2} onClick={search}>
          {pending ? 'Söker…' : 'Sök'}
        </button>
      </div>
      <p role="status" className="text-xs text-slate-600">{message || 'Behövs bara om du väljer att koppla till en befintlig kund.'}</p>
      {matches.length > 0 ? (
        <ul className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white" aria-label="Sökträffar">
          {matches.map((match) => (
            <li key={match.id}>
              <button
                type="button"
                className="min-h-11 w-full break-words px-4 py-2 text-left hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
                onClick={() => { setSelected({ id: match.id, label: existingCustomerLabel(match) }); setMatches([]); setMessage('') }}
              >
                {existingCustomerLabel(match)}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
