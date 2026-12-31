import { completeGridOwnerAgreementEvidenceAction } from '@/app/admin/agreements/grid-owners/actions'
import type { GridOwnerAccessAgreementRow } from '@/lib/routes/gridOwnerAgreements'

type Props = {
  agreements: GridOwnerAccessAgreementRow[]
  companyById: Record<string, string>
  gridOwnerById: Record<string, string>
}

const FIELD = 'mt-1 block rounded-2xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900'

export default function AgreementEvidenceTasks({ agreements, companyById, gridOwnerById }: Props) {
  if (agreements.length === 0) return null

  return (
    <section aria-labelledby="agreement-evidence-title" className="rounded-3xl border border-amber-200 bg-amber-50 p-5">
      <h2 id="agreement-evidence-title" className="text-lg font-semibold text-slate-950">Att fylla i: {agreements.length} avtal</h2>
      <p className="mt-1 text-sm text-slate-700">
        Avtalen används som vanligt, men signeringsdag eller underlag saknas. Fyll i uppgifterna från det undertecknade avtalet.
      </p>
      <ul className="mt-4 space-y-4">
        {agreements.map((agreement) => (
          <li key={agreement.id} className="rounded-2xl border border-amber-200 bg-white p-4">
            <p className="text-sm font-semibold text-slate-950">
              {(agreement.grid_owner_id && gridOwnerById[agreement.grid_owner_id]) || 'Okänd nätägare'} · {(agreement.company_id && companyById[agreement.company_id]) || 'Okänt bolag'}
              {agreement.agreement_reference ? ` · ${agreement.agreement_reference}` : ''}
            </p>
            <form action={completeGridOwnerAgreementEvidenceAction} className="mt-3 flex flex-wrap items-end gap-3">
              <input type="hidden" name="id" value={agreement.id} />
              <label className="text-sm font-medium text-slate-800">
                Signeringsdag
                <input name="signed_at" type="date" required defaultValue={agreement.signed_at?.slice(0, 10) ?? ''} className={FIELD} />
              </label>
              <label className="text-sm font-medium text-slate-800">
                Avtalsnummer
                <input name="external_agreement_number" required={!agreement.document_id && !agreement.document_path} defaultValue={agreement.external_agreement_number ?? ''} className={FIELD} />
              </label>
              <button className="rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">Spara</button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  )
}
