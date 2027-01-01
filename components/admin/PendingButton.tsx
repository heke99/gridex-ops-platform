'use client'

import type { ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

/** Skickaknapp som är låst medan formulärets åtgärd pågår. */
export default function PendingButton({ children, className, pendingLabel }: { children: ReactNode; className?: string; pendingLabel: string }) {
  const { pending } = useFormStatus()
  return <button type="submit" disabled={pending} aria-busy={pending} className={`${className ?? ''} disabled:opacity-60`}>{pending ? pendingLabel : children}</button>
}
