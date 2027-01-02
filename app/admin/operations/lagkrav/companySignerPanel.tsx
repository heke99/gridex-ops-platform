import { adminProblem } from '@/lib/admin/adminProblem'
import Link from 'next/link'
import { listPendingCompanySigners, loadSignerAuthorityMode } from '@/lib/customer-contracts/companySigner'
import { SIGNER_AUTHORITY_LABELS, type SignerAuthorityMode } from '@/lib/customer-contracts/organizationSigning'
import { formatAdminDateTime } from '@/lib/ui/format'
import { confirmCompanySignerAction, refuseCompanySignerAction, setSignerAuthorityModeAction } from './actions'

/** Bolagets val för företagsfullmakter, och de fullmakter som väntar på bolagets egen kontroll. */
export async function companySignerPanel(input: { companyId: string; canOpenCustomer: boolean; canChange: boolean; canReview: boolean }) {
  const [mode, pending] = await Promise.all([
    loadSignerAuthorityMode(input.companyId).catch(() => null),
    listPendingCompanySigners(input.companyId).catch(() => null),
  ])
  const unread = () => <p role="alert" className="text-sm text-red-900">{adminProblem('GX-OPERATIONS-D131', 'Uppgifterna kunde inte läsas. Ladda om sidan.')}</p>
  return (
    <section aria-labelledby="foretagsfullmakter" className="space-y-3">
      <h2 id="foretagsfullmakter" className="text-lg font-semibold">Fullmakt från företag och föreningar</h2>
      <p className="text-sm text-slate-600">Den som skriver under anger namn och roll och intygar rätten att skriva under för företaget. Intyget sparas tillsammans med avtalet. Det är ert bolag som ansvarar för att personen får skriva under.</p>
      {!mode ? unread() : input.canChange ? (
        <form action={setSignerAuthorityModeAction} className="space-y-2 text-sm">
          <input type="hidden" name="company_id" value={input.companyId} />
          <fieldset className="space-y-2">
            <legend className="font-medium">Så gör vi när ett företag har skrivit under</legend>
            {(Object.keys(SIGNER_AUTHORITY_LABELS) as SignerAuthorityMode[]).map((value) => (
              <label key={value} className="flex items-start gap-2">
                <input type="radio" name="mode" value={value} defaultChecked={mode === value} className="mt-1" />
                <span>{SIGNER_AUTHORITY_LABELS[value]}. {value === 'accept_statement' ? 'Bytet fortsätter direkt.' : 'Ni får en uppgift, och bytet väntar tills ni har markerat kontrollen som klar.'}</span>
              </label>
            ))}
          </fieldset>
          <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Spara valet</button>
        </form>
      ) : <p className="text-sm">Bolagets val: {SIGNER_AUTHORITY_LABELS[mode]}.</p>}
      {!pending ? unread() : pending.map((row) => (
        <article key={row.powerOfAttorneyId} className="rounded border border-amber-300 bg-amber-50 p-4 text-sm">
          <h3 className="font-medium">{row.company}</h3>
          <p>Undertecknat av {row.name}, {row.role}, {formatAdminDateTime(row.signedAt)}. Kontrollera att personen får skriva under för företaget. Bytet väntar.</p>
          {input.canReview ? <div className="mt-3 flex flex-wrap gap-3">
            <form action={confirmCompanySignerAction}>
              <input type="hidden" name="company_id" value={input.companyId} />
              <input type="hidden" name="power_of_attorney_id" value={row.powerOfAttorneyId} />
              <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Kontrollen är klar, fortsätt bytet</button>
            </form>
            <form action={refuseCompanySignerAction}>
              <input type="hidden" name="company_id" value={input.companyId} />
              <input type="hidden" name="power_of_attorney_id" value={row.powerOfAttorneyId} />
              <button type="submit" className="rounded border border-red-300 px-4 py-2 text-red-900">Personen får inte skriva under</button>
            </form>
          </div> : null}
          {input.canOpenCustomer ? <Link href={`/admin/customers/${row.customerId}`} className="mt-2 inline-flex font-semibold text-emerald-800 underline">Öppna kundkortet</Link> : null}
        </article>
      ))}
    </section>
  )
}
