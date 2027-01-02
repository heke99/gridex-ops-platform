'use client'

import { useActionState, type ReactNode } from 'react'
import { StaffText } from '@/components/admin/StaffText'

export default function PermissionRequestForm({ requestAction, children }: {
  requestAction: (data: FormData) => Promise<string | null>
  children: ReactNode
}) {
  const [notice, submit, pending] = useActionState(
    async (_previous: string | null, data: FormData) => requestAction(data),
    null,
  )
  return (
    <form action={submit} className="grid gap-2" aria-busy={pending}>
      <fieldset disabled={pending} className="grid min-w-0 gap-2">{children}</fieldset>
      {pending ? <p role="status">Kontrollerar begäran …</p> : notice ? (
        <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          <StaffText value={notice} />
        </p>
      ) : null}
    </form>
  )
}
