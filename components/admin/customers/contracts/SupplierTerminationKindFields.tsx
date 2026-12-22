'use client'

import { useEffect, useRef, useState } from 'react'

/** SV.07 och NY.13: vid hävning krävs sista leveransdagen och svaret om frånkoppling. Servern prövar samma sak. */
export function supplierTerminationRequirements(kind: string, disconnectionRequested: string) {
  const rescission = kind === 'rescission'
  return { supplyEndOn: rescission, disconnectionRequested: rescission, disconnectionRequestedOn: rescission && disconnectionRequested === 'yes' }
}

export function SupplierTerminationKindFields({ className }: { className: string }) {
  const kindRef = useRef<HTMLSelectElement>(null)
  const [kind, setKind] = useState('')
  const [disconnectionRequested, setDisconnectionRequested] = useState('')
  const required = supplierTerminationRequirements(kind, disconnectionRequested)
  // Formuläret töms när det har sparats. Då ska inga krav från förra valet stå kvar.
  useEffect(() => {
    const form = kindRef.current?.form
    const clear = () => { setKind(''); setDisconnectionRequested('') }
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
        <input type="date" name="supply_end_on" defaultValue="" required={required.supplyEndOn} className={className} />
      </label>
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
        <span className="text-slate-700">Om ja: dagen då frånkoppling begärdes</span>
        <input type="date" name="disconnection_requested_on" defaultValue="" required={required.disconnectionRequestedOn} className={className} />
      </label>
    </>
  )
}
