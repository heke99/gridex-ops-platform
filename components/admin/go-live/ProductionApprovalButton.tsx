// r4456: NY.68 (17.4)
'use client'

import { useFormStatus } from 'react-dom'

export default function ProductionApprovalButton({ disabled, label }: { disabled: boolean; label: string }) {
  const { pending } = useFormStatus()
  return (
    <button disabled={disabled || pending} aria-busy={pending || undefined}
      className="rounded-2xl bg-emerald-700 px-6 py-3 text-sm font-black text-white shadow-sm hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400">
      {pending ? 'Kontrollerar bolaget…' : label}
    </button>
  )
}
