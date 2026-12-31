'use client'

import { useActionState, type ReactNode } from 'react'
import { prepareZ03WithReasonAction } from '@/app/admin/operations/switches/prepare-outbound-action'

/** Formuläret som anmäler bytet eller inflyttningen på kundkortet och i ärendet. Stoppas anmälan visas skälet här. */
export default function PrepareZ03Form({ className, children }: { className?: string; children: ReactNode }) {
  const [result, action] = useActionState(prepareZ03WithReasonAction, null)
  return <form action={action} className={className}>
    {children}
    {result ? <p role="alert" className="mt-2 max-w-prose whitespace-normal text-left text-sm font-normal text-red-800">{result.error}</p> : null}
  </form>
}
