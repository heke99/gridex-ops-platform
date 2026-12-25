'use client'

import { useActionState } from 'react'
import { archiveImportedAgreementAction } from './archiveImportedAgreementAction'

export default function ArchiveImportedAgreement({ customerId, contractId }: { customerId: string; contractId: string }) {
  const [message, submit, pending] = useActionState(async () => archiveImportedAgreementAction(customerId, contractId), '')
  return (
    <form action={submit}>
      <button type="submit" disabled={pending} className="rounded-xl border border-slate-300 bg-white px-3 py-2 font-semibold text-slate-700 hover:bg-slate-100">
        {pending ? 'Kontrollerar filerna…' : 'Skapa arkivkopia'}
      </button>
      {message && <p role="status" className="mt-2 text-sm">{message}</p>}
    </form>
  )
}
