import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { formatAdminDateTime } from '@/lib/ui/format'
import ReopenPortalAccessForm from './ReopenPortalAccessForm'

type Closure = { id: string; source_table: string; closed_at: string }

/** Visas bara när kundens portal har stängts efter avslutat kundförhållande. */
export default async function ClosedPortalAccessNotice({ companyId, customerId }: { companyId: string; customerId: string }) {
  const { data, error } = await tenantSelect(companyId, 'customer_portal_access_closures', 'id,source_table,closed_at')
    .eq('customer_id', customerId).is('reopened_at', null).order('closed_at', { ascending: false }).limit(20)
  if (error) {
    console.error('[customer-card] portal_closure_read_failed', { companyId })
    return null
  }
  const closures = (data ?? []) as unknown as Closure[]
  if (closures.length === 0) return null
  return (
    <section aria-labelledby="closed-portal-heading" className="border-b border-amber-200 bg-amber-50 px-6 py-3">
      <div className="mx-auto max-w-7xl text-sm text-amber-950">
        <h2 id="closed-portal-heading" className="font-semibold">Kundportalen är stängd</h2>
        <p className="mt-1">Den stängdes automatiskt när kundförhållandet hade upphört. Du kan öppna den igen om kunden behöver sina uppgifter.</p>
        <ul className="mt-2 space-y-2">
          {closures.map(closure => (
            <li key={closure.id}>
              <p>{closure.source_table === 'customer_portal_accounts' ? 'Inloggning på Mina sidor' : 'Inloggning via elhandlarens webbplats'}, stängd {formatAdminDateTime(closure.closed_at)}</p>
              <ReopenPortalAccessForm companyId={companyId} customerId={customerId} closureId={closure.id} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
