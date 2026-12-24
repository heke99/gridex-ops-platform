'use client'

import { useEffect, useRef, useState } from 'react'
import { rescissionActionDay } from '@/lib/customer-legal/complaintReviewDay'

/** SV.07 och NY.13: vid hävning krävs sista leveransdagen och svaret om frånkoppling. Servern prövar samma sak. */
export function supplierTerminationRequirements(kind: string, disconnectionRequested: string) {
  const rescission = kind === 'rescission'
  return { supplyEndOn: rescission, disconnectionRequested: rescission, disconnectionDay: rescission && disconnectionRequested === 'yes' }
}

/** Vilken dag prövningen av klagomål och tvist ska gälla. En prövning räcker från registreringen till Z08H samma dag. */
export function terminationReviewDayText(kind: string, supplyEndOn: string): string {
  if (kind !== 'rescission') return 'Prövningen av klagomål och tvist görs på uppsägningsdagen och gäller samma dag.'
  const day = rescissionActionDay(supplyEndOn)
  return `Prövningen av klagomål och tvist görs på uppsägningsdagen och gäller åtgärdsdagen${day ? ` ${day}` : ''}, dygnet efter sista leveransdagen. Samma prövning räcker när Z08H köas och sänds samma dag.`
}

export function SupplierTerminationKindFields({ className }: { className: string }) {
  const kindRef = useRef<HTMLSelectElement>(null)
  const [kind, setKind] = useState('')
  const [disconnectionRequested, setDisconnectionRequested] = useState('')
  const [supplyEndOn, setSupplyEndOn] = useState('')
  const required = supplierTerminationRequirements(kind, disconnectionRequested)
  // Formuläret töms när det har sparats. Då ska inga krav från förra valet stå kvar.
  useEffect(() => {
    const form = kindRef.current?.form
    const clear = () => { setKind(''); setDisconnectionRequested(''); setSupplyEndOn('') }
    form?.addEventListener('reset', clear)
    return () => form?.removeEventListener('reset', clear)
  }, [])
  const label = 'grid min-w-0 grid-cols-1 gap-1 text-sm'
  return (
    <>
      <label className={label}>
        <span className="text-slate-700">Slag av uppsägning</span>
        <select ref={kindRef} name="termination_kind" defaultValue="" onChange={(event) => setKind(event.target.value)} className={className}>
          <option value="">Välj slag</option>
          <option value="rescission">Hävning (Z08H)</option>
          <option value="other">Annan uppsägning (skriftlig anmälan)</option>
        </select>
      </label>
      <label className={label}>
        <span className="text-slate-700">Sista leveransdag (krävs vid hävning, i dag eller senare)</span>
        <input type="date" name="supply_end_on" defaultValue="" required={required.supplyEndOn} onChange={(event) => setSupplyEndOn(event.target.value)} className={className} />
      </label>
      {kind && (
        <p className="text-sm text-slate-700 md:col-span-3">
          {terminationReviewDayText(kind, supplyEndOn)} <a href="/admin/ediel/supply-rescission-sources#disconnection-title" target="_blank" rel="noreferrer" className="font-semibold text-emerald-800 underline">Öppna prövningen i en ny flik</a>
        </p>
      )}
      <label className={label}>
        <span className="text-slate-700">Vid hävning: har frånkoppling begärts?</span>
        <select name="disconnection_requested" defaultValue="" required={required.disconnectionRequested}
          onChange={(event) => setDisconnectionRequested(event.target.value)} className={className}>
          <option value="">Välj svar</option>
          <option value="no">Nej</option>
          <option value="yes">Ja</option>
        </select>
      </label>
      <label className={label}>
        <span className="text-slate-700">Om ja: bekräftad dag då anläggningen kopplades från</span>
        <input type="date" name="disconnected_on" defaultValue="" required={required.disconnectionDay} className={className} />
      </label>
      <label className={label}>
        <span className="text-slate-700">Om ja: varifrån kommer uppgiften om frånkopplingsdagen?</span>
        <input type="text" name="disconnection_source" defaultValue="" maxLength={300} required={required.disconnectionDay} className={className} />
      </label>
    </>
  )
}
