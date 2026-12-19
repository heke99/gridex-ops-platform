'use client'

import { useState } from 'react'

type CopyState = 'idle' | 'copied' | 'failed'

/**
 * Copies a value and says so in text (aria-live), not only by look. `ariaLabel` names what is copied
 * when several buttons share the visible label, e.g. "Kopiera värdet för TXT-posten …".
 */
export function CopyButton({ value, label = 'Kopiera', ariaLabel }: { value: string; label?: string; ariaLabel?: string }) {
  const [state, setState] = useState<CopyState>('idle')

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={copy}
        aria-label={ariaLabel}
        className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-black text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
      >
        {label}
      </button>
      <span role="status" aria-live="polite" className="text-xs font-semibold text-slate-700">
        {state === 'copied' ? 'Kopierat' : state === 'failed' ? 'Kunde inte kopiera – markera texten och kopiera själv' : ''}
      </span>
    </span>
  )
}

export function CopyDnsRecordsButton({ records }: { records: Array<{ type: string; name: string; value: string; priority?: number | null }> }) {
  const value = records
    .map((record) => [record.type, record.name, record.value, record.priority ?? ''].join('\t'))
    .join('\n')

  return <CopyButton value={value} label="Kopiera alla DNS-poster" />
}
