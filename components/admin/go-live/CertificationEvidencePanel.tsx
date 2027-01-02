import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { PLATFORM_EVIDENCE, type PlatformEvidenceType, type ProductionEvidence, type ProductionEvidenceItem } from '@/lib/ediel/certificationEvidence'
import { savePlatformEvidenceAction } from '@/app/admin/platform/go-live/actions'

function formatDate(value: string | null | undefined) {
  if (!value) return '–'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm', timeZoneName: 'shortOffset' })
}

const INPUT = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium'
const SOURCE: Record<ProductionEvidenceItem['source'], string> = {
  platform: 'Gäller hela plattformen. Registreras och godkänns en gång av en superadmin.',
  actor_test: 'Läses ur bolagets aktörstester som en superadmin har godkänt eller intygat.',
  dry_run: 'Bolagets provkörning. Den görs när bolaget godkänns.',
  measured: 'Systemet mäter själv när bolaget godkänns.',
}
const STATUS: Record<ProductionEvidenceItem['status'], string> = { met: 'Uppfyllt', missing: 'Saknas', expired: 'Har gått ut', failed: 'Underkänt', revoked: 'Återkallat' }
const FAULT: Record<string, string> = {
  could_not_run: 'Mätningen gick inte att köra.', actor_test_must_be_renewed: 'Aktörstestet måste göras om. Tills dess sänds bara kvittenser.', rls_missing: 'Tvingande radskydd saknas', tenantless_rows: 'Rader utan bolag finns',
  broad_grant: 'Inloggade användare kan skriva direkt till tabellen', runtime_schema_not_ready: 'Databasens schema är inte klart', function_missing: 'En funktion saknas',
}
const faultText = (fault: string) => { const [code, ...rest] = fault.split(':'); return `${FAULT[code] ?? code}${rest.join(':') ? `: ${rest.join(':')}` : ''}` }

function EvidenceTime({ field }: { field: 'tested_at' | 'valid_until' }) {
  const test = field === 'tested_at'
  const label = test ? 'Testdatum' : 'Giltig till'
  const control = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium'
  return (
    <div className="grid min-w-0 gap-3">
      <label className="grid gap-1 text-xs font-bold text-slate-700">
        {label} (svensk tid{test ? '' : ', valfritt'})
        <input type="datetime-local" name={field} className={control} required={test} />
      </label>
      <label className="grid gap-1 text-xs font-bold text-slate-700">
        Tidsval vid omställning till vintertid för {label.toLowerCase()}
        <select name={test ? 'tested_offset' : 'valid_until_offset'} defaultValue="" className={control}>
          <option value="">Automatiskt för entydiga tider</option>
          <option value="120">Första gången – sommartid (UTC+02)</option>
          <option value="60">Andra gången – vintertid (UTC+01)</option>
        </select>
      </label>
    </div>
  )
}

function PlatformForm({ companyId, type }: { companyId: string; type: PlatformEvidenceType }) {
  return (
    <form action={savePlatformEvidenceAction} className="mt-4 grid gap-3">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="evidence_type" value={type} />
      <label className="grid gap-1 text-xs font-bold text-slate-700">Extern referens
        <input name="external_reference" placeholder="Portaltest, ärende-ID eller officiell referens" className={INPUT} required />
      </label>
      <label className="grid gap-1 text-xs font-bold text-slate-700">Dokument- eller bevisreferens
        <input name="evidence_document_reference" placeholder="Lagrad rapport eller dokument-ID" className={INPUT} required />
      </label>
      <div className="grid gap-3 sm:grid-cols-2"><EvidenceTime field="tested_at" /><EvidenceTime field="valid_until" /></div>
      <label className="grid gap-1 text-xs font-bold text-slate-700">Bekräftelse. Beviset gäller alla bolag.
        <input name="confirmation" placeholder="APPROVE EVIDENCE" className={INPUT} required />
      </label>
      <button className="justify-self-start rounded-xl bg-slate-950 px-4 py-2 text-xs font-black text-white hover:bg-slate-800">Godkänn för hela plattformen</button>
    </form>
  )
}

function RevokeForm({ companyId, type }: { companyId: string; type: PlatformEvidenceType }) {
  return (
    <form action={savePlatformEvidenceAction} className="mt-4 grid gap-3 border-t border-slate-200 pt-4">
      <input type="hidden" name="company_id" value={companyId} />
      <input type="hidden" name="evidence_type" value={type} />
      <input type="hidden" name="evidence_status" value="revoked" />
      <label className="grid gap-1 text-xs font-bold text-slate-700">Varför återkallas beviset? Alla bolag slutar sända.
        <input name="reason" className={INPUT} required />
      </label>
      <label className="grid gap-1 text-xs font-bold text-slate-700">Bekräftelse
        <input name="confirmation" placeholder="APPROVE EVIDENCE" className={INPUT} required />
      </label>
      <button className="justify-self-start rounded-xl border border-red-300 bg-white px-4 py-2 text-xs font-black text-red-800">Återkalla för hela plattformen</button>
    </form>
  )
}

export function CertificationEvidencePanel({ companyId, evidence, mayApprove }: { companyId: string; evidence: ProductionEvidence; mayApprove: boolean }) {
  const missing = evidence.items.filter((item) => item.status !== 'met').length
  return (
    <section id="bevis" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Underlag inför driftstart</p>
          <h2 className="mt-2 text-xl font-black text-slate-950">Bevis för produktion</h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-700">Alla fem bevis krävs. Under varje bevis står var det kommer ifrån. Ett bevis som har gått ut räknas inte.</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-bold ${missing === 0 ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          {missing === 0 ? 'Alla bevis uppfyllda' : `${missing} bevis saknas`}
        </span>
      </div>
      <div className="mt-6 grid gap-4 xl:grid-cols-2">
        {evidence.items.map((item) => {
          const met = item.status === 'met'
          const platform = PLATFORM_EVIDENCE.find((type) => type === item.type)
          return (
            <details key={item.type} open={!met} className={`rounded-2xl border p-5 ${met ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}>
              <summary className="cursor-pointer list-none">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-black text-slate-950">{item.type}</div>
                    <div className="mt-1 text-xs font-semibold text-slate-600">{SOURCE[item.source]}</div>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${met ? 'bg-emerald-700 text-white' : 'bg-slate-200 text-slate-800'}`}>{STATUS[item.status]}</span>
                </div>
              </summary>
              <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3 text-xs leading-5 text-slate-700">
                {item.tests?.map((test) => <div key={`${test.actorRole}|${test.messageFamily}`}>{test.actorRole === 'supplier' ? 'Elhandlare' : 'Energitjänsteföretag'}, {edielMessageTypeLabel(test.messageFamily)}{test.basis === 'attested' ? ' (intygat av superadmin utan bilaga)' : ''}</div>)}
                {item.basis === 'attested' ? <div className="font-semibold">Intygat av superadmin utan bilaga.</div> : null}
                {item.reference ? <div><strong>{platform ? 'Extern referens' : 'Id'}:</strong> {item.reference}</div> : null}
                {item.document ? <div><strong>Dokument:</strong> {item.document}</div> : null}
                {item.testedAt ? <div><strong>{item.source === 'measured' ? 'Mätt' : item.source === 'dry_run' ? 'Provkört' : 'Testat'}:</strong> {formatDate(item.testedAt)}</div> : null}
                {item.approvedAt ? <div><strong>{item.status === 'revoked' ? 'Återkallat' : item.basis === 'attested' ? 'Intygat' : 'Godkänt'}:</strong> {formatDate(item.approvedAt)}</div> : null}
                {platform ? <div><strong>Giltigt till:</strong> {item.validUntil ? formatDate(item.validUntil) : 'Inget slutdatum'}</div> : null}
                {item.faults.map((fault) => <div key={fault} className="font-semibold text-red-800">{faultText(fault)}</div>)}
              </div>
              {platform && mayApprove ? <PlatformForm companyId={companyId} type={platform} /> : null}
              {platform && mayApprove && met ? <RevokeForm companyId={companyId} type={platform} /> : null}
              {platform && !mayApprove ? <p className="mt-3 text-xs font-semibold text-slate-700">Bara en superadmin får godkänna beviset.</p> : null}
            </details>
          )
        })}
      </div>
    </section>
  )
}
