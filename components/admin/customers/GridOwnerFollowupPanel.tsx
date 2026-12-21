import { listOpenGridOwnerFollowups } from '@/lib/customers/gridOwnerFollowups'
import { formatAdminDate } from '@/lib/ui/format'

type Site = { id: string; company_id?: string | null; customer_id?: string | null; site_name?: string | null; facility_id?: string | null; street?: string | null }

/**
 * Customer card: facility values that were changed after verification and that the grid owner
 * has not confirmed. Read within the customer's company; shows nothing when none is open. The
 * rows close by themselves when the grid owner's answer is stored.
 */
export default async function GridOwnerFollowupPanel({ companyId, customerId, sites }: { companyId: string | null; customerId: string; sites: Site[] }) {
  if (!companyId) return null
  const followups = await listOpenGridOwnerFollowups(companyId, customerId).catch(() => null)
  if (followups === null) {
    return (
      <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        Det gick inte att läsa om nätägaren behöver bekräfta ändrade anläggningsuppgifter. Läs in sidan igen.
      </p>
    )
  }
  if (followups.length === 0) return null
  const siteLabel = (siteId: string) => {
    const site = sites.find((row) => row.id === siteId)
    return site?.site_name || site?.facility_id || site?.street || 'Anläggning'
  }
  return (
    <section aria-label="Väntar på nätägarens bekräftelse" className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-amber-900 shadow-sm">
      <h2 className="text-base font-semibold">Väntar på nätägarens bekräftelse</h2>
      <p className="mt-1 text-sm leading-6">
        Uppgifter som var verifierade har ändrats. Nätägaren behöver bekräfta de nya. Raden försvinner när svaret är registrerat.
      </p>
      <ul className="mt-3 space-y-2 text-sm">
        {followups.map((followup) => (
          <li key={followup.id} className="rounded-2xl bg-white/80 px-4 py-3">
            <span className="font-semibold">{siteLabel(followup.siteId)}</span>
            {followup.fields.length > 0 ? `: ${followup.fields.join(', ')}` : ''}
            <span className="mt-1 block">
              {followup.requested
                ? `Nätägaren är tillfrågad${followup.requestedAt ? ` ${formatAdminDate(followup.requestedAt)}` : ''}. Följ upp om svaret dröjer.`
                : 'Nätägaren är inte tillfrågad ännu. Det krävs en giltig fullmakt och att nätägare och nätområde är valda. När en fullmakt kommer in skickas frågan automatiskt.'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
