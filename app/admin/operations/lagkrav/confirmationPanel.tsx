import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { listFailedConfirmations } from '@/lib/customer-contracts/confirmationDelivery'
import { formatAdminDateTime } from '@/lib/ui/format'
import { retryContractConfirmationAction } from './actions'

/** Signerade avtal där kunden inte har fått sin bekräftelse och automatiken har slutat försöka (PROD-84). */
export async function confirmationPanel(input: { companyId: string; canOpenCustomer: boolean; canRetry: boolean }) {
  const failed = await listFailedConfirmations(input.companyId).catch(() => null)
  return (
    <section aria-labelledby="avtalsbekraftelser" className="space-y-3">
      <h2 id="avtalsbekraftelser" className="text-lg font-semibold">Avtalsbekräftelser som inte har skickats</h2>
      <p className="text-sm text-slate-600">Kunden har signerat men inte fått avtalet per mejl. Kontrollera kundens e-postadress och bolagets avsändare, och försök igen.</p>
      {!failed ? <p role="alert" className="text-sm text-red-900">{adminProblem('GX-OPERATIONS-D133', 'Uppgifterna kunde inte läsas. Ladda om sidan.')}</p>
        : !failed.length ? <p className="text-sm text-slate-600">Alla bekräftelser är skickade eller på väg.</p>
          : failed.map((row) => (
            <article key={row.requestId} className="rounded border border-amber-300 bg-amber-50 p-4 text-sm">
              <h3 className="font-medium">{row.name}</h3>
              <p>Senaste försöket {formatAdminDateTime(row.failedAt)}</p>
              {input.canRetry ? <form action={retryContractConfirmationAction} className="mt-3">
                <input type="hidden" name="company_id" value={input.companyId} />
                <input type="hidden" name="contract_id" value={row.contractId} />
                <input type="hidden" name="request_id" value={row.requestId} />
                <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Försök skicka igen</button>
              </form> : null}
              {input.canOpenCustomer ? <Link href={`/admin/customers/${row.customerId}?tab=contracts#contracts`} className="mt-2 inline-flex font-semibold text-emerald-800 underline">Öppna kundkortet</Link> : null}
            </article>
          ))}
    </section>
  )
}
