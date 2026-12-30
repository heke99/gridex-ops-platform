'use client'

import { useActionState } from 'react'
import type { ImportedGridOwnerReport } from './actions'
import { verifyImportedGridOwnersAction } from './reviewEntry'

const reasons: Record<string, string> = {
  identity: 'Kontrollera svenskt organisationsnummer, namn, land och Ediel-id.',
  own_actor: 'Eget bolag eller transportombud. Ingår inte i godkännandet.',
  scope: 'Kontrollera elnätsroll och att aktören inte används för test eller gas.',
  multiple_roles: 'Flera roller eller marknader kräver en separat kontroll.',
  certificate: 'Ett giltigt mottagarcertifikat för produktion saknas.',
  ambiguous: 'Flera möjliga nätägare finns i registret. Kontrollera identiteten.',
  binding: 'Kontrollera nätägarens koppling, status och organisationsnummer.',
  manual_review: 'En spärr eller öppen granskning måste hanteras separat.',
  route: 'Kontrollera adress, ombud, meddelandetyp och väg mot originalet.',
  contact: 'En väg saknas eller kontaktuppgifterna stämmer inte med originalet.',
  readiness: 'Kontrollen av identitet, väg eller certifikat är inte klar.',
}

export function ImportedGridOwnerSummary({ report }: { report: ImportedGridOwnerReport }) {
  return (
    <div className="mt-4">
      <h3 className="font-bold text-slate-950">{report.applied ? 'Kvitto' : 'Förhandsgranskning'}</h3>
      <p className="mt-1 text-slate-800">
        {report.eligible} {report.applied ? 'godkända' : 'kan godkännas'} · {report.blocked} kräver granskning · {report.items.filter(row => row.newOwner).length} nya nätägare
      </p>
      <p className="mt-1 break-all font-mono text-xs text-slate-600">Filens SHA-256 {report.sourceSha256}</p>
      {report.receiptId && <p className="mt-1 break-all text-emerald-800">Kvittonummer {report.receiptId}</p>}
      <div className="mt-3 max-h-96 overflow-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Nätägare i den tillämpade XML-filen</caption>
          <thead className="sticky top-0 bg-slate-100 text-slate-900">
            <tr><th className="p-3" scope="col">Nätägare</th><th className="p-3" scope="col">Ediel-id</th><th className="p-3" scope="col">Beslut och nästa steg</th></tr>
          </thead>
          <tbody>
            {report.items.map((row, i) => (
              <tr key={`${row.edielId}-${i}`} className="border-t border-slate-200 align-top">
                <th scope="row" className="p-3 font-semibold">{row.name}</th>
                <td className="p-3 font-mono">{row.edielId || 'Saknas'}</td>
                <td className="p-3">
                  {row.reason ? <span className="text-amber-900">Avvaktar. {reasons[row.reason] ?? 'Kontrollera registeruppgifterna.'}</span>
                    : <span className="font-medium text-emerald-800">{report.applied ? 'Godkänd' : 'Kan godkännas'} för {row.families.join(' och ')}.</span>}
                  {row.newOwner && <p className="mt-1 break-words text-slate-700">
                    Ny gemensam nätägare med organisationsnummer {row.orgNumber} och visat namn och Ediel-id.
                    {row.prodatAddress && <> Teknisk PRODAT-adress {row.prodatAddress}{row.prodatSubaddress && <> med subadress {row.prodatSubaddress}</>}.</>}
                  </p>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function ImportedGridOwners({ uiRunId, filename, date }: { uiRunId: string; filename: string; date: string }) {
  const [state, submit, pending] = useActionState(verifyImportedGridOwnersAction, {})
  const report = state.report?.uiRunId === uiRunId ? state.report : undefined
  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6" aria-busy={pending}>
      <h2 className="text-lg font-bold text-slate-950">Verifiera nätägare från senaste importen</h2>
      <p className="break-all font-medium text-slate-800">{filename} · {date}</p>
      <p className="mt-1 max-w-3xl text-slate-700">
        Granska svenska elnätsföretag för alla bolag. De befintliga kontrollerna gäller för varje nätägare.
        Lokala spärrar gäller fortfarande. Enbart UTILTS räcker inte för leverantörsbyte.
        Inga meddelanden skickas. Certifikat, fullmaktsadresser och bolagsinställningar ändras inte.
      </p>
      <form action={submit} className="mt-3">
        <input type="hidden" name="uiRunId" value={uiRunId} />
        <button name="mode" value="preview" disabled={pending} className="rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-900 disabled:opacity-50">
          Förhandsgranska utan att spara
        </button>
      </form>
      <div aria-live="polite">
        {pending && <p>Kontrollerar nätägarna. Vänta på resultatet.</p>}
        {state.error && <p role="alert" className="mt-2 text-red-800">{state.error}</p>}
        {report && <ImportedGridOwnerSummary report={report} />}
      </div>
      {report && !report.applied && report.eligible > 0 && (
        <form key={report.previewDigest} action={submit} className="mt-4">
          <input type="hidden" name="uiRunId" value={uiRunId} />
          <input type="hidden" name="previewDigest" value={report.previewDigest} />
          <label className="flex items-start gap-2">
            <input type="checkbox" required name="confirmOwners" value="GODKÄNN" className="mt-1.5" />
            Jag har granskat filen och godkänner de {report.eligible} nätägare som klarat kontrollerna, inklusive eventuella nya registerrader.
          </label>
          <button name="mode" value="apply" disabled={pending} className="mt-3 rounded-xl bg-slate-950 px-4 py-2 font-semibold text-white disabled:opacity-50">
            Godkänn {report.eligible} nätägare
          </button>
        </form>
      )}
    </section>
  )
}
