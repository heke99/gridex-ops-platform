import { archiveGridOwnerAgreementAction } from '@/app/admin/agreements/grid-owners/actions'
import { hasAgreementEvidence, isAgreementActiveForDate, type GridOwnerAccessAgreementRow } from '@/lib/routes/gridOwnerAgreements'

type Lookup = Record<string, string>

type Props = {
  agreements: GridOwnerAccessAgreementRow[]
  atDate: string
  companyById: Lookup
  gridOwnerById: Lookup
  routeById: Lookup
}

function documentDownloadHref(documentPath: string | null | undefined): string | null {
  if (!documentPath) return null
  return `/admin/agreements/grid-owners/documents?path=${encodeURIComponent(documentPath)}`
}

function statusTone(status: string) {
  if (status === 'active') return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (status === 'blocked') return 'border-red-200 bg-red-50 text-red-800'
  if (status === 'expired') return 'border-amber-200 bg-amber-50 text-amber-800'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function displayedStatus(agreement: GridOwnerAccessAgreementRow, atDate: string) {
  if (agreement.status !== 'active' || isAgreementActiveForDate(agreement, atDate)) {
    return { label: agreement.status, tone: statusTone(agreement.status) }
  }
  if (agreement.valid_from && agreement.valid_from > atDate) {
    return { label: 'Gäller senare', tone: statusTone('draft') }
  }
  return { label: 'Giltighetstiden har gått ut', tone: statusTone('expired') }
}

function AgreementStatusBadge({ agreement, atDate }: { agreement: GridOwnerAccessAgreementRow; atDate: string }) {
  const status = displayedStatus(agreement, atDate)
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${status.tone}`}>
      {status.label}
    </span>
  )
}

export default function GridOwnerAgreementTable({ agreements, atDate, companyById, gridOwnerById, routeById }: Props) {
  if (agreements.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-emerald-200 bg-white p-8 text-center text-sm text-slate-700">
        Inga nätägaravtal finns ännu. Lägg in första avtalet innan Z13 kan skickas säkert för mätvärdesåtkomst.
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-sm shadow-emerald-950/5">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100 text-sm">
          <thead className="bg-emerald-50/60 text-left text-xs font-semibold uppercase tracking-[0.14em] text-emerald-800">
            <tr>
              <th className="px-4 py-3">Nätägare</th>
              <th className="px-4 py-3">Bolag</th>
              <th className="px-4 py-3">Omfattning</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Referens</th>
              <th className="px-4 py-3">Meddelandeväg</th>
              <th className="px-4 py-3">Giltighet</th>
              <th className="px-4 py-3 text-right">Åtgärd</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {agreements.map((agreement) => (
              <tr key={agreement.id} className="align-top">
                <td className="px-4 py-4 font-semibold text-slate-950">
                  {agreement.grid_owner_id ? gridOwnerById[agreement.grid_owner_id] ?? agreement.grid_owner_id : '—'}
                  <div className="mt-1 text-xs font-normal text-slate-500">{agreement.preferred_receiver_ediel_id ?? 'Receiver Ediel-id saknas'}</div>
                </td>
                <td className="px-4 py-4 text-slate-700">
                  {agreement.company_id ? companyById[agreement.company_id] ?? agreement.company_id : 'Globalt'}
                </td>
                <td className="px-4 py-4 text-slate-700">
                  <div className="font-medium text-slate-900">{agreement.agreement_scope}</div>
                  <div>{agreement.party_kind === 'party' ? 'Part' : agreement.party_kind === 'agent' ? 'Ombud' : 'Part eller ombud saknas'} {agreement.party_name}</div>
                  {agreement.party_source === 'same_document' && <div>Från samma original</div>}
                  <div className="mt-1 text-xs text-slate-500">{agreement.agreement_type}</div>
                </td>
                <td className="px-4 py-4">
                  <AgreementStatusBadge agreement={agreement} atDate={atDate} />
                  {isAgreementActiveForDate(agreement, atDate) && !hasAgreementEvidence(agreement, atDate) ? (
                    <p className="mt-2 text-xs font-semibold text-amber-800">Signeringsdag eller underlag saknas</p>
                  ) : null}
                </td>
                <td className="px-4 py-4 text-slate-700">
                  <div>{agreement.agreement_reference ?? 'Saknas'}</div>
                  <div className="mt-1 text-xs text-slate-500">{agreement.preferred_application_reference ?? 'App ref ej satt'}</div>
                  {documentDownloadHref(agreement.document_path) ? (
                    <a href={documentDownloadHref(agreement.document_path) ?? '#'} className="mt-2 inline-flex text-xs font-semibold text-emerald-800 hover:text-emerald-900" target="_blank" rel="noreferrer">
                      Öppna dokument
                    </a>
                  ) : null}
                </td>
                <td className="px-4 py-4 text-slate-700">
                  {agreement.preferred_route_id ? routeById[agreement.preferred_route_id] ?? agreement.preferred_route_id : 'Automatiskt'}
                </td>
                <td className="px-4 py-4 text-slate-700">
                  {agreement.valid_from ?? '—'} → {agreement.valid_to ?? 'tills vidare'}
                </td>
                <td className="px-4 py-4 text-right">
                  <form action={archiveGridOwnerAgreementAction}>
                    <input type="hidden" name="id" value={agreement.id} />
                    <button className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                      Arkivera
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
