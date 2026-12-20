import Link from 'next/link'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import {
  readOpenContractFacilityConflict,
  WRITE_BACK_FIELD_LABELS,
} from '@/lib/customer-contracts/contractFacilityWriteBack'
import { SIGNATURE_INVITATION_HELD_WARNING } from '@/lib/customer-contracts/contractTemplateStaff'
import { assertContractTenant, loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'
import { confirmContractFacilityValuesAction, keepContractFacilityValuesAction } from './actions'

export const dynamic = 'force-dynamic'

// Plan §11 phase 2: after a contract was sent, facility values that differ from what the
// site already has are not overwritten silently. Staff confirm them here or keep the stored
// values; the values shown are the ones recorded on the conflict row in the database.

export default async function ContractFacilityValuesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; contractId: string }>
  searchParams: Promise<{ issue?: string; delivery?: string; notice?: string }>
}) {
  const { id: customerId, contractId } = await params
  const query = await searchParams
  const access = await requireAdminPageAccess({ anyOf: ['contracts.write', 'contracts.read'] })
  const { companyId } = await loadCustomerTenantContext(customerId, access)
  await assertContractTenant({ companyId, customerId, contractId })
  const canWrite = await canPresentAdminAction(['contracts.write'], { companyId })
  const issueId = isUuid(query.issue ?? '') ? String(query.issue) : null
  const conflict = issueId ? await readOpenContractFacilityConflict({ companyId, customerId, contractId, issueId }) : null
  const signatureHref = `/admin/customers/${customerId}/contracts/${contractId}/signature`

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-8">
      <div>
        <Link href={signatureHref} className="text-sm font-medium text-slate-600 hover:text-slate-950">
          ← Tillbaka till signeringen
        </Link>
      </div>

      {query.delivery === 'held' ? (
        <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          {SIGNATURE_INVITATION_HELD_WARNING}
        </div>
      ) : query.delivery ? (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          Signeringslänken är skickad till kunden.
        </div>
      ) : null}
      {query.notice ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{query.notice}</div>
      ) : null}

      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-slate-950">Bekräfta anläggningsuppgifter</h1>
        {!conflict || !conflict.conflicts.length ? (
          <p className="mt-3 text-sm text-slate-700">
            Det finns inga anläggningsuppgifter att bekräfta för avtalet. De kan redan vara hanterade.
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm leading-6 text-slate-700">
              Uppgifterna i avtalet skiljer sig från det som redan är sparat på anläggningen. Välj vilka uppgifter som ska gälla.
              Ett värde som nätägaren har verifierat ändras aldrig härifrån.
            </p>
            <table className="mt-4 w-full text-left text-sm">
              <thead className="text-slate-500">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Uppgift</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Sparat på anläggningen</th>
                  <th scope="col" className="py-2 font-medium">I avtalet</th>
                </tr>
              </thead>
              <tbody>
                {conflict.conflicts.map((entry) => (
                  <tr key={entry.field} className="border-t border-slate-100">
                    <th scope="row" className="py-2 pr-3 font-medium text-slate-800">{WRITE_BACK_FIELD_LABELS[entry.field]}</th>
                    <td className="py-2 pr-3 font-mono text-slate-700">{entry.stored}</td>
                    <td className="py-2 font-mono text-slate-950">{entry.entered}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {canWrite ? (
              <div className="mt-5 flex flex-wrap gap-3">
                <form action={confirmContractFacilityValuesAction}>
                  <input type="hidden" name="customer_id" value={customerId} />
                  <input type="hidden" name="contract_id" value={contractId} />
                  <input type="hidden" name="issue_id" value={conflict.issueId} />
                  <button className="rounded-2xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800">
                    Spara avtalets uppgifter på anläggningen
                  </button>
                </form>
                <form action={keepContractFacilityValuesAction}>
                  <input type="hidden" name="customer_id" value={customerId} />
                  <input type="hidden" name="contract_id" value={contractId} />
                  <input type="hidden" name="issue_id" value={conflict.issueId} />
                  <button className="rounded-2xl border border-slate-300 px-5 py-3 font-semibold text-slate-800 hover:bg-slate-50">
                    Behåll anläggningens uppgifter
                  </button>
                </form>
              </div>
            ) : (
              <p className="mt-4 text-sm text-slate-600">Uppgifterna bekräftas av en handläggare med behörighet att ändra avtal.</p>
            )}
          </>
        )}
      </section>
    </main>
  )
}
