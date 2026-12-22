import Link from 'next/link'
import { releaseSwitchHoldAction } from '@/app/admin/operations/actions'
import { openSwitchProgress } from '@/lib/operations/openSwitchProgress'
import type { StaffHoldRelease } from '@/lib/operations/releaseStaffHold'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

/** Why the switch is on hold and what staff can do about it. */
export default function SwitchHoldNotice({ request, release, canManage }: {
  request: SupplierSwitchRequestRow
  release: StaffHoldRelease | null
  canManage: boolean
}) {
  if (['completed', 'failed', 'rejected', 'cancelled_before_start'].includes(request.status)) return null
  const progress = openSwitchProgress(request)
  if (!request.lifecycle_blocked || progress.state !== 'held') return null
  const reasons = release && request.pause_reason ? [request.pause_reason] : progress.blockers.map((blocker) => blocker.message)
  return <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950" aria-label="Bytet är stoppat">
    <h2 className="text-base font-semibold">Bytet är stoppat</h2>
    <ul className="mt-2 list-disc space-y-1 pl-5">{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
    {!release ? <p className="mt-2">Åtgärda orsaken. Bytet kontrolleras igen automatiskt och fortsätter när inget längre hindrar det.</p>
      : !release.canRelease ? <p className="mt-2">{release.message}{' '}
        {release.caseId ? <Link className="font-semibold underline" href={`/admin/customer-cases/${release.caseId}`}>Öppna kundärendet</Link> : null}</p>
        : canManage ? <form action={releaseSwitchHoldAction} className="mt-3">
          <input type="hidden" name="request_id" value={request.id} />
          <input type="hidden" name="expected_updated_at" value={request.updated_at} />
          <p>Kundärendet är avslutat. Kontrollera att kunden ska byta innan du fortsätter.</p>
          <button className="mt-2 min-h-11 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">Återuppta bytet</button>
        </form> : <p className="mt-2">Kundärendet är avslutat. En handläggare med behörighet kan återuppta bytet.</p>}
  </section>
}
