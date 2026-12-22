import Link from 'next/link'
import RestrictedCustomerNotice from '@/components/admin/customers/RestrictedCustomerNotice'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { protectedCustomerAccess } from '@/lib/customers/protectedIdentity'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import {
  readGridOwnerConfirmedConflictFields,
  readOpenContractFacilityConflict,
  WRITE_BACK_FIELD_LABELS,
  WRITE_BACK_PROTECTION_TEXT,
} from '@/lib/customer-contracts/contractFacilityWriteBack'
import { SIGNATURE_INVITATION_HELD_WARNING } from '@/lib/customer-contracts/contractTemplateStaff'
import { assertContractTenant, loadCustomerTenantContext } from '@/lib/tenant/entityGuards'
import { isUuid } from '@/lib/validation/uuid'
import { confirmContractFacilityValuesAction, keepContractFacilityValuesAction } from './actions'

export const dynamic = 'force-dynamic'

// Plan §11 phase 2: after a contract was sent, facility values that differ from what the
// site already has are not overwritten silently. Staff confirm them here or keep the stored
// values; the values shown are the ones recorded on the conflict row in the database.
// Owner decision 2026-12-20: a value the grid owner verified, or one on a signed contract,
// can be overwritten here too; the page says so on each such row and the overwrite is
// audited with the reason.
// Owner decision 2026-12-20 (812000): overwriting a grid-owner verified value resets the
// verification so the grid owner confirms the new value, unless the grid owner already
// confirmed exactly that value for the site. The page says which applies before staff confirm.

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
  if (await protectedCustomerAccess({ companyId, actorUserId: access.userId, customerId, subject: 'document' }) === 'denied') {
    return <RestrictedCustomerNotice title="Avtalet är begränsat" backHref="/admin/customers" backLabel="← Till kundlistan" />
  }
  const canWrite = await canPresentAdminAction(['contracts.write'], { companyId })
  const issueId = isUuid(query.issue ?? '') ? String(query.issue) : null
  const conflict = issueId ? await readOpenContractFacilityConflict({ companyId, customerId, contractId, issueId }) : null
  const signatureHref = `/admin/customers/${customerId}/contracts/${contractId}/signature`
  const protectedRows = conflict?.conflicts.filter((entry) => entry.protections.length > 0) ?? []
  const verifiedRows = protectedRows.some((entry) => entry.protections.includes('grid_owner_verified'))
  const signedRows = protectedRows.some((entry) => entry.protections.includes('contract_signed'))
  const confirmedFields: ReadonlySet<string> = conflict && verifiedRows
    ? await readGridOwnerConfirmedConflictFields({ companyId, siteId: conflict.siteId, conflicts: conflict.conflicts })
    : new Set<string>()
  const reverifyRows = protectedRows.filter((entry) => entry.protections.includes('grid_owner_verified') && !confirmedFields.has(entry.field))
  const keptRows = protectedRows.filter((entry) => entry.protections.includes('grid_owner_verified') && confirmedFields.has(entry.field))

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
            </p>
            {protectedRows.length ? (
              <div role="note" className="mt-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
                <p className="font-semibold">Skyddade värden</p>
                <ul className="mt-1 list-disc pl-5">
                  {verifiedRows ? <li>Minst ett sparat värde är verifierat av nätägaren. Skriv bara över det om du vet att nätägarens uppgift är fel eller inaktuell.</li> : null}
                  {reverifyRows.length ? (
                    <li>
                      Nätägaren måste bekräfta det nya värdet igen: verifieringen tas bort när du skriver över, och en begäran eller uppgift om att be nätägaren bekräfta skapas.
                      {' '}Gäller: {reverifyRows.map((entry) => WRITE_BACK_FIELD_LABELS[entry.field].toLocaleLowerCase('sv-SE')).join(', ')}.
                    </li>
                  ) : null}
                  {keptRows.length ? (
                    <li>
                      Det nya värdet är det som nätägaren redan har bekräftat för anläggningen och förblir verifierat.
                      {' '}Gäller: {keptRows.map((entry) => WRITE_BACK_FIELD_LABELS[entry.field].toLocaleLowerCase('sv-SE')).join(', ')}.
                    </li>
                  ) : null}
                  {signedRows ? <li>Avtalet är redan signerat. En ändring gäller uppgifter som kunden har signerat.</li> : null}
                </ul>
                <p className="mt-1">Om du sparar avtalets uppgifter loggas de gamla och nya värdena med orsaken.</p>
              </div>
            ) : null}
            <div className="mt-4 overflow-x-auto" role="region" aria-label="Uppgifter som skiljer sig" tabIndex={0}>
            <table className="w-full min-w-[36rem] text-left text-sm">
              <thead className="text-slate-500">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Uppgift</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Sparat på anläggningen</th>
                  <th scope="col" className="py-2 pr-3 font-medium">I avtalet</th>
                  <th scope="col" className="py-2 font-medium">Skydd</th>
                </tr>
              </thead>
              <tbody>
                {conflict.conflicts.map((entry) => (
                  <tr key={entry.field} className="border-t border-slate-100">
                    <th scope="row" className="py-2 pr-3 font-medium text-slate-800">{WRITE_BACK_FIELD_LABELS[entry.field]}</th>
                    <td className="py-2 pr-3 font-mono text-slate-700">
                      {entry.stored ?? '—'}
                      {entry.pointStored ? (
                        <span className="block font-sans text-xs text-slate-600">Mätpunkten: <span className="font-mono">{entry.pointStored}</span></span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-950">{entry.entered}</td>
                    <td className="py-2 text-slate-800">
                      {entry.protections.length ? (
                        <ul className="space-y-1">
                          {entry.protections.map((protection) => (
                            <li key={protection} className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">
                              {WRITE_BACK_PROTECTION_TEXT[protection]}
                            </li>
                          ))}
                        </ul>
                      ) : <span className="text-slate-500">—</span>}
                      {entry.protections.includes('grid_owner_verified') ? (
                        <span className="mt-1 block text-xs text-slate-700">
                          {confirmedFields.has(entry.field) ? 'Stämmer med nätägarens bekräftelse' : 'Nätägaren behöver bekräfta igen'}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {canWrite ? (
              <div className="mt-5 flex flex-wrap gap-3">
                <form action={confirmContractFacilityValuesAction}>
                  <input type="hidden" name="customer_id" value={customerId} />
                  <input type="hidden" name="contract_id" value={contractId} />
                  <input type="hidden" name="issue_id" value={conflict.issueId} />
                  <button className="rounded-2xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800">
                    {protectedRows.length ? 'Bekräfta och skriv över med avtalets uppgifter' : 'Spara avtalets uppgifter på anläggningen'}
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
