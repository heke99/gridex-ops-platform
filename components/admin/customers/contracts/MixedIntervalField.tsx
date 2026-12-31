'use client'

import { useEffect, useRef, useState } from 'react'
import { MIXED_INTERVALS, MIXED_INTERVAL_FIELD } from '@/lib/customer-contracts/mixedInterval'

/** Visas när avtalstypen är mix. Servern kräver valet. */
export function MixedIntervalField({ contractType, value }: { contractType?: string; value?: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  const [mixed, setMixed] = useState(contractType === 'mixed')
  useEffect(() => {
    const form = ref.current?.closest('form')
    if (!form) return
    const read = () => setMixed(new FormData(form).get('contract_type') === 'mixed')
    read()
    form.addEventListener('change', read)
    return () => form.removeEventListener('change', read)
  }, [])
  return (
    <div ref={ref} className={mixed ? undefined : 'hidden'}>
      {mixed ? (
        <label className="grid gap-1 text-sm">
          <span className="text-slate-700">Den rörliga delen räknas</span>
          <select name={MIXED_INTERVAL_FIELD} required defaultValue={value ?? ''} className="w-full rounded-2xl border border-slate-300 bg-white px-4 py-3">
            <option value="">Välj</option>
            {MIXED_INTERVALS.map((interval) => <option key={interval.value} value={interval.value}>{interval.label}</option>)}
          </select>
        </label>
      ) : null}
    </div>
  )
}
