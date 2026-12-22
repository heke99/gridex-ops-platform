'use client'

import { useActionState } from 'react'
import { prepareSwitchOutboundAction } from '@/app/admin/operations/switches/prepare-outbound-action'

/** Knappen som förbereder Z03. Stoppas utskicket visas skälet här. */
export default function PrepareSwitchOutboundForm({ requestId, label, className }: { requestId: string; label: string; className?: string }) {
  const [result, action, pending] = useActionState(prepareSwitchOutboundAction, null)
  return <form action={action}>
    <input type="hidden" name="request_id" value={requestId} />
    <button className={className} disabled={pending}>{label}</button>
    {result ? <p role="alert" className="mt-2 max-w-prose whitespace-normal text-left text-sm font-normal text-red-800">{result.error}</p> : null}
  </form>
}
