import Link from 'next/link'
import type { CaseView, CustomerMetering, SharedCase } from '@/lib/metering/mailRequest/cases'
import { ApproveForm, DecideForm, MailCaseForm, MailRequestForm, SendingForm, SupplementForm } from './MeteringCaseForms'

const STEPS = [['begart', 'Begärt'], ['nekat', 'Nekat'], ['mejlat', 'Mejlat'], ['svar', 'Svar'], ['granska', 'Granska värden'], ['klart', 'Klart']] as const
const SOURCES = { mejl: 'Mejl', ediel: 'Ediel', annan: 'Annan källa' }
const PROPOSAL = { forslag: 'Väntar på granskning', kan_inte_anvandas: 'Kan inte läsas in', godkant: 'Godkänt', avvisat: 'Avvisat' }
const tone = (status: SharedCase['status']) => status === 'löst' ? 'bg-emerald-100 text-emerald-800' : status === 'behöver åtgärd' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-800'
const time = (value: string) => new Intl.DateTimeFormat('sv-SE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Stockholm' }).format(new Date(value))
const kwh = (value: number | string) => `${Number(value).toLocaleString('sv-SE', { maximumFractionDigits: 3 })} kWh`

/** Hela kedjan för ett ärende. Utan canHandle visas samma uppgifter men inga knappar. */
export function MeteringCaseChain({ item, companyId, customerId, canHandle }: { item: CaseView; companyId: string; customerId: string; canHandle: boolean }) {
  const scope = { companyId, customerId }, happened = new Set(item.historik.map(event => event.steg)), open = item.status !== 'löst'
  return (
    <article id={`arende-${item.id}`} className="scroll-mt-36 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><h4 className="font-semibold text-slate-950">Mätvärden {item.period}</h4>
          <p className="text-sm text-slate-600">{item.natagare?.namn ?? 'Nätägare saknas'}{item.anlaggning ? ` · Anläggning ${item.anlaggning}` : ''}</p></div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone(item.status)}`}>{item.status}</span>
      </div>
      <ol className="mt-4 flex flex-wrap gap-2 text-sm">
        {STEPS.map(([key, label]) => (
          <li key={key} aria-current={item.stegNyckel === key ? 'step' : undefined} className={`rounded-full border px-3 py-1 ${item.stegNyckel === key ? 'border-slate-900 bg-slate-900 font-semibold text-white' : happened.has(label) ? 'border-emerald-300 bg-emerald-50 text-emerald-900' : 'border-slate-200 text-slate-500'}`}>{label}</li>
        ))}
      </ol>
      {item.orsak ? <p className="mt-3 text-sm text-slate-800">{item.orsak}</p> : null}
      {item.atgard ? <p className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">{item.atgard}</p> : null}
      {item.losning ? <p className="mt-2 text-sm text-slate-700">{item.losning}</p> : null}

      {item.svar.map(reply => (
        <details key={reply.id} className="mt-3 rounded-xl bg-slate-50 p-3 text-sm"><summary className="cursor-pointer font-semibold">Svar {time(reply.tid)}</summary><p className="mt-2 whitespace-pre-wrap break-words">{reply.text || 'Mejlet har ingen text.'}</p></details>
      ))}
      {item.forslag.map(proposal => (
        <section key={proposal.id} className="mt-3 rounded-xl border border-slate-200 p-4 text-sm">
          <p className="flex flex-wrap items-center gap-2"><strong>{PROPOSAL[proposal.status]}</strong><a className="underline" href={`/api/admin/metering-proposals/${proposal.id}/file?bolag=${companyId}`}>Hämta originalfilen {proposal.fil}</a></p>
          {proposal.antal ? <p className="mt-1">{proposal.antal} värden, totalt {kwh(proposal.summaKwh)}.{proposal.hogsta ? ` Högsta värdet är ${kwh(proposal.hogsta.kwh)}, ${proposal.hogsta.period}.` : ''}</p> : null}
          {proposal.anmarkningar.length ? <ul className="mt-2 list-disc pl-5">{proposal.anmarkningar.map(issue => <li key={issue.text} className={issue.severity === 'stopp' ? 'text-red-700' : ''}>{issue.text}</li>)}</ul> : null}
          {proposal.rader.length ? <details className="mt-2"><summary className="cursor-pointer">Visa värden{proposal.antal > proposal.rader.length ? ` (${proposal.rader.length} av ${proposal.antal})` : ''}</summary>
            <table className="mt-2 w-full text-left"><thead><tr><th scope="col">Tid</th><th scope="col">Värde</th></tr></thead><tbody>{proposal.rader.map(row => <tr key={row.period}><td>{row.period}</td><td>{kwh(row.kwh)}</td></tr>)}</tbody></table></details> : null}
          {proposal.beslut ? <p className="mt-2">{proposal.beslut}</p> : null}
          {canHandle && proposal.status === 'forslag' ? <><p className="mt-3">Värdena kunde inte godkännas automatiskt. Godkänner du dem går de vidare till fakturaunderlaget. Värden som nätägaren har märkt som beräknade eller preliminära faktureras inte.</p>
            <div className="mt-3 grid gap-4 md:grid-cols-2"><ApproveForm {...scope} caseId={item.id} proposalId={proposal.id} rowsHash={proposal.hash} /><DecideForm {...scope} caseId={item.id} proposalId={proposal.id} decision="avvisa" /></div></> : null}
        </section>
      ))}

      <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Vad har hänt</summary>
        <ol className="mt-2 grid gap-1">{item.historik.map(event => <li key={event.id}>{time(event.tid)}: {event.text}</li>)}</ol>
        <Link className="mt-2 inline-block underline" href={`/admin/operations/grid-owner-requests/${item.begaranId}`}>Öppna begäran</Link></details>
      {canHandle ? <div className="mt-4 grid gap-4 border-t border-slate-200 pt-4 md:grid-cols-2">
        {open && item.kanMejla ? <MailCaseForm {...scope} caseId={item.id} /> : null}
        {open && item.kanKomplettera ? <SupplementForm {...scope} caseId={item.id} /> : null}
        <DecideForm {...scope} caseId={item.id} decision={open ? 'los' : 'oppna'} />
      </div> : null}
    </article>
  )
}

type MeteringRequest = {
  id: string; status: string; request_scope: string; requested_period_start: string | null; requested_period_end: string | null
  customer_id?: string | null; company_id?: string | null; metering_point_id?: string | null; grid_owner_id?: string | null
  request_payload?: Record<string, unknown>
}

function isDay(day: string | null): day is string {
  return !!day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day
}

// The worker may use exact timestamps instead of the two dates in this list.
// Only prefill when the displayed dates are the source used by the worker.
function canPrefill(request: MeteringRequest, companyId: string, customerId: string) {
  const { requested_period_start: start, requested_period_end: end, request_payload: payload } = request
  if (request.company_id !== companyId || request.customer_id !== customerId ||
    !request.metering_point_id || !request.grid_owner_id || !isDay(start) || !isDay(end) || start > end ||
    !payload || typeof payload !== 'object' || Array.isArray(payload)) return false

  // New requests repeat both dates. Old ones may only have the columns.
  const hasDates = 'requested_period_start' in payload || 'requested_period_end' in payload
  if (hasDates && (payload.requested_period_start !== start || payload.requested_period_end !== end)) return false
  if ('company_id' in payload && payload.company_id !== companyId) return false
  if ('request_scope' in payload && payload.request_scope !== request.request_scope) return false
  const matches = (value: unknown, key: string, expected: string) => value === undefined ||
    (!!value && typeof value === 'object' && !Array.isArray(value) && (value as Record<string, unknown>)[key] === expected)
  return matches(payload.tenant, 'company_id', companyId) && matches(payload.customer, 'id', customerId) &&
    matches(payload.metering_point, 'id', request.metering_point_id) &&
    matches(payload.metering_point, 'grid_owner_id', request.grid_owner_id)
}

/** Kundkortets del: värden med källa och period, öppna ärenden och arkivet. */
export function MeteringCases({ metering, companyId, customerId, canHandle, canChangeSending, requests }: {
  metering: CustomerMetering; companyId: string; customerId: string; canHandle: boolean; canChangeSending: boolean
  requests: MeteringRequest[]
}) {
  if (!metering.available) return null
  const scope = { companyId, customerId }, open = metering.cases.filter(item => item.status !== 'löst'), archive = metering.cases.filter(item => item.status === 'löst')
  const known = new Set(metering.cases.map(item => item.begaranId))
  const choices = requests.filter(request => request.request_scope === 'meter_values' && ['sent', 'failed'].includes(request.status) && !known.has(request.id))
    .map(request => ({ id: request.id, label: `${request.requested_period_start ?? 'okänd start'} till ${request.requested_period_end ?? 'okänt slut'}` }))
  // The card reads at least ten requests. A single row cannot be a page cut off at that limit.
  const prefill = requests.length === 1 && choices.length === 1 && metering.cases.length < 50 &&
    canPrefill(requests[0], companyId, customerId) ? requests[0].id : ''
  return (
    <section aria-labelledby="matvarden-rubrik" className="mt-6 grid gap-4">
      <h3 id="matvarden-rubrik" className="text-lg font-semibold text-slate-950">Mätvärden och begäran</h3>
      {metering.values.length ? (
        <table className="w-full rounded-2xl bg-white text-left text-sm"><thead><tr><th scope="col" className="p-2">Månad</th><th scope="col" className="p-2">Källa</th><th scope="col" className="p-2">Period med värden</th><th scope="col" className="p-2">Summa</th></tr></thead>
          <tbody>{metering.values.map(row => <tr key={`${row.meteringPointId}:${row.month}:${row.source}`} className="border-t border-slate-100"><td className="p-2">{row.month}</td><td className="p-2">{SOURCES[row.source]}</td><td className="p-2">{time(row.from)} till {time(row.to)}</td><td className="p-2">{kwh(row.kwh)}</td></tr>)}</tbody></table>
      ) : <p className="text-sm text-slate-600">Inga mätvärden är sparade för de senaste månaderna.</p>}
      {metering.differences.length ? <details className="text-sm"><summary className="cursor-pointer font-semibold">Värden från mejl som har ersatts av Ediel</summary>
        <ul className="mt-2 grid gap-1">{metering.differences.map(row => <li key={row.period}>{row.period}: mejl {kwh(row.mejlKwh)}, Ediel {kwh(row.edielKwh)}, skillnad {kwh(Math.round((row.edielKwh - row.mejlKwh) * 1000) / 1000)}</li>)}</ul></details> : null}
      {open.map(item => <MeteringCaseChain key={item.id} item={item} {...scope} canHandle={canHandle} />)}
      {canHandle && choices.length ? <MailRequestForm key={`${companyId}:${customerId}:${prefill}`} {...scope} requests={choices} prefill={prefill} /> : null}
      {archive.length ? <details><summary className="cursor-pointer text-sm font-semibold">Lösta ärenden ({archive.length})</summary><div className="mt-3 grid gap-4">{archive.map(item => <MeteringCaseChain key={item.id} item={item} {...scope} canHandle={canHandle} />)}</div></details> : null}
      {canChangeSending ? <div className="rounded-2xl border border-slate-200 p-4 text-sm"><h4 className="font-semibold">Mejl till nätägaren om mätvärden</h4><p className="mt-1">{metering.sendingEnabled ? 'På' : 'Av'} för bolaget. Gäller bara mejl när nätägaren har nekat eller inte svarat. Automatisk begäran via Ediel styrs för sig, på bolagets sida.</p><div className="mt-2"><SendingForm {...scope} enabled={metering.sendingEnabled} /></div></div> : null}
    </section>
  )
}
