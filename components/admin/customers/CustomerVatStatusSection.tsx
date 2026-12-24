import type { CustomerVatStatus } from '@/lib/production/vatStatus'
import { VAT_STATUS_LABELS, vatStatusOn } from '@/lib/production/vatStatus'
import { supabaseService } from '@/lib/supabase/service'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import CustomerVatStatusForm from './CustomerVatStatusForm'

export default async function CustomerVatStatusSection({ customerId, companyId, actorUserId, canWrite }: { customerId: string; companyId: string; actorUserId: string; canWrite: boolean }) {
  const { data, error } = await supabaseService.rpc('ediel_read_customer_vat_statuses_v1' as never, { p_company_id: companyId, p_actor_user_id: actorUserId, p_customer_id: customerId } as never)
  const rows = error || !Array.isArray(data) ? null : data as CustomerVatStatus[]
  const today = currentStockholmCalendarDate(), current = rows && vatStatusOn(today, rows)
  return (
    <section aria-labelledby="vat-status-heading" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h3 id="vat-status-heading" className="text-lg font-semibold text-slate-950">Moms på kundens elproduktion</h3>
      {rows === null ? <p role="alert" className="mt-2 text-sm text-red-800">Momsstatusen kunde inte hämtas. Försök igen.</p> : (
        <>
          <p className="mt-1 text-sm text-slate-700">{current ? `Gäller i dag: ${VAT_STATUS_LABELS[current.status]}` : 'Uppgift saknas. Ingen självfaktura kan utfärdas för kundens elproduktion.'}</p>
          {rows.length > 0 ? (
            <ul className="mt-3 space-y-2 text-sm text-slate-700">
              {rows.map(row => (
                <li key={row.id}>
                  Från {row.validFrom}: {VAT_STATUS_LABELS[row.status]}{row.vatNumber ? `, ${row.vatNumber}` : ''}.
                  {row.decisionDate ? ` Skatteverkets beslut ${row.decisionDate}, ${row.decisionRef}.` : ''} Uppgift från {row.statedBy}, {row.statedAt}.
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
      {canWrite && rows !== null ? <CustomerVatStatusForm customerId={customerId} companyId={companyId} today={today} /> : null}
    </section>
  )
}
