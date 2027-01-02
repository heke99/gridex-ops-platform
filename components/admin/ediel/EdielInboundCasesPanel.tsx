import { formatSwedishTime } from '@/lib/time/swedishTime'
import { DiagnosticDetails, operatorLabel, operatorNotice } from '@/components/admin/ediel/OperatorFeedback'
// components/admin/ediel/EdielInboundCasesPanel.tsx

import type { RegisterCodeRow } from '@/lib/ediel/prodat/registerCodes'
import Link from 'next/link'
import EdielInboundObjectReview, { inboundObjectReview } from './EdielInboundObjectReview'
import type { EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import { edielCodeLabel } from '@/lib/ediel/codeLabels'
import {
 approveEdielInboundCaseAction,
 rejectEdielInboundCaseAction,
} from '@/app/admin/ediel/actions'

function text(value: unknown): string {
 return typeof value === 'string' && value.trim().length > 0 ? value.trim() : '—'
}

function statusTone(status: string): string {
 if (status === 'applied') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
 if (status === 'rejected' || status === 'failed') return 'border-red-200 bg-red-50 text-red-700'
 if (status === 'approved') return 'border-emerald-200 bg-emerald-50 text-emerald-700'
 return 'border-amber-200 bg-amber-50 text-amber-700'
}

function formatDateTime(value?: string | null): string {
 if (!value) return '—'
 const date = new Date(value)
 if (Number.isNaN(date.getTime())) return value
 return formatSwedishTime(date)
}

function Detail({ label, value }: { label: string; value: unknown }) {
 return (
 <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
 <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">{label}</div>
 <div className="mt-1 break-words text-sm font-medium text-slate-900">{text(value)}</div>
 </div>
 )
}

/** PM.14: a handler decides when field 242 gives no direction or disagrees with what is registered. */
export function directionNotice(item: Pick<EdielInboundCaseRow, 'message_code' | 'parsed_production' | 'proposed_action'>, multi: boolean): string[] {
 const conflicts = item.proposed_action?.directionConflicts
 const issue = item.parsed_production?.directionIssue
 return [
 ...(Array.isArray(conflicts) && conflicts.length ? [`Riktningen i meddelandet stämmer inte med den registrerade mätpunkten: ${conflicts.join(', ')}. Mätpunktens riktning ändras inte. Avgör vilken som är rätt.`] : []),
 ...(!multi && issue === 'contradiction' ? ['Riktningen måste avgöras. Uppgifterna om riktning i meddelandet säger emot varandra.'] : []),
 ...(!multi && issue === 'unknown' ? [['Z04', 'Z06', 'Z10'].includes(item.message_code)
   ? 'Riktningen måste avgöras. Fält 242 säger inte om anläggningen tar ut eller matar in el. Ingen ny mätpunkt skapas.'
   : 'Meddelandet anger ingen riktning. Koppla ärendet till en registrerad mätpunkt. Ingen ny mätpunkt skapas.'] : []),
 ]
}

function registerRows(value: unknown): RegisterCodeRow[] {
 if (!Array.isArray(value)) return []
 return value.filter((row): row is RegisterCodeRow =>
   row && typeof row.code === 'string' && typeof row.label === 'string'
   && ['known', 'unknown', 'ambiguous'].includes(row.status)
   && Array.isArray(row.choices) && row.choices.every((choice: unknown) => typeof choice === 'string'))
}

function RegisterSummary({ rows }: { rows: RegisterCodeRow[] }) {
 if (!rows.length) return null
 return <section className="mt-4 text-sm text-slate-900">
 <h4 className="font-semibold">Räkneverkskoder i fält 259</h4>
 <ul className="mt-2 space-y-2">
 {rows.map(row => (
 <li key={row.registerLineIndex} className={row.status === 'known' ? 'text-slate-800' : 'rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900'}>
 <p className="break-words">{text(row.objectId)} · Räkneverk {text(row.registerIndex)} · <strong>{row.code}</strong> · {row.label}</p>
 {row.status === 'ambiguous' ? <p>Koden har två betydelser. Svenska kraftnät har ännu inte klargjort vilken som gäller. Alternativen är {row.choices.join(' och ')}.</p> : null}
 {row.status === 'unknown' ? <p>Koden saknas i listan. Utred betydelsen med nätföretaget före godkännande.</p> : null}
 </li>
 ))}
 </ul>
 </section>
}

function RegisterInvestigationFields({ rows }: { rows: RegisterCodeRow[] }) {
 const codes = new Map(rows.filter(row => row.status !== 'known').map(row => [row.code, row]))
 if (!codes.size) return null
 return <fieldset className="mt-3 space-y-2 rounded-xl border border-amber-300 bg-white p-3 text-sm text-slate-900">
 <legend className="px-1 font-semibold">Utredning av räkneverk</legend>
 <p>Ange betydelse för varje oklar kod på valda anläggningar. Beskriv utredningen och skälet för ditt beslut i kommentaren nedan.</p>
 {Array.from(codes.values(), row => (
 <label key={row.code} className="block font-medium">
 Betydelse för {row.code}
 {row.status === 'ambiguous' ?
 <select name={`registerMeaning.${row.code}`} defaultValue="" className="mt-1 block w-full rounded-lg border border-slate-300 p-2 text-sm">
 <option value="">Välj efter utredning</option>
 {row.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
 </select> :
 <input type="text" name={`registerMeaning.${row.code}`} autoComplete="off" className="mt-1 block w-full rounded-lg border border-slate-300 p-2 text-sm" />}
 </label>
 ))}
 </fieldset>
}

function CaseRow({ item, technical }: { item: EdielInboundCaseRow; technical: boolean }) {
 const customer = item.parsed_customer ?? {}
 const site = item.parsed_site ?? {}
 const meteringPoint = item.parsed_metering_point ?? {}
 const contract = item.parsed_contract ?? {}
 const production = item.parsed_production ?? {}
 const objectReview = inboundObjectReview(item)
 const structural=item.message_family==='PRODAT'&&['Z06','Z10'].includes(item.message_code)
 const structure=item.proposed_action.structuralSourceReview
 const structuralScopes=structural&&structure&&typeof structure==='object'&&!Array.isArray(structure)&&Array.isArray((structure as Record<string,unknown>).objects)
   ?((structure as Record<string,unknown>).objects as Array<{objectId:string|null;identityAgency:string|null;lineIndex:number;applicationDecision:string;applied?:boolean}>):[]
 const registers = item.message_family === 'PRODAT' ? registerRows(item.proposed_action.registerCodeReview) : []
 const selectable = new Set(structuralScopes.filter(object => !object.applied && object.applicationDecision === 'accepted').map(object => object.lineIndex))
 const batch = item.review_decision?.objectApplication
 const completed = new Set(batch && typeof batch === 'object' && 'receipts' in batch && Array.isArray(batch.receipts)
   ? batch.receipts.map(receipt => receipt?.key) : [])
 const reviewRows = registers.filter(row => structural
   ? selectable.has(row.lineIndex)
   : !completed.has(JSON.stringify([row.objectId, row.identityAgency])))
 const projection=item.review_decision?.structuralProjection
 const counts=projection&&typeof projection==='object'&&!Array.isArray(projection)?projection as Record<string,unknown>:null
 const isPending = item.status === 'pending_review' || item.status === 'failed' || (item.status === 'approved' && objectReview.locked)

 return (
 <article className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full border px-2 py-1 text-xs font-semibold ${statusTone(item.status)}`}>
 {operatorLabel(item.status)}
 </span>
 <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">
 {item.case_type}
 </span>
 </div>
 <h3 className="mt-2 text-base font-semibold text-slate-950">
 {objectReview.multi ? `${objectReview.objects.length} anläggningar i samma meddelande` : text(customer.fullName ?? customer.companyName)}
 </h3>
 <p className="mt-1 text-xs text-slate-700">
 Skapad {formatDateTime(item.created_at)} · matchning {item.match_confidence ?? 0}%
 </p>
 </div>
 <Link
 href={`/admin/ediel/messages/${item.ediel_message_id}`}
 className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
 >
 Öppna EDI
 </Link>
 </div>

 {!objectReview.multi ? <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <Detail label="Kund-id" value={`${text(customer.customerId)} · ${text(customer.customerIdLabel)}`} />
 <Detail label="Anläggnings-/mätpunkt-id" value={meteringPoint.meterPointId ?? site.facilityId} />
 <Detail label="Nätområde" value={site.gridAreaCode ?? contract.gridAreaCode} />
 <Detail label="Avtalsstart" value={contract.startDate ?? site.contractStartDate} />
 <Detail label="Transaktion" value={edielCodeLabel('reason_for_transaction', item.transaction_type)} />
 <Detail label="Mätmetod" value={meteringPoint.meteringMethodLabel ?? edielCodeLabel('metering_method', String(meteringPoint.meteringMethod ?? ''))} />
 <Detail label="Produkt" value={production.productCodeLabel ?? edielCodeLabel('product_code', String(production.productCode ?? ''))} />
 <Detail label="Referens mätpunkt" value={production.referenceToMeteringPoint ?? meteringPoint.referenceToMeteringPoint} />
 </div> : null}
 {objectReview.multi && !isPending ? <div className="mt-4"><EdielInboundObjectReview item={item} editable={false} /></div> : null}

 {!objectReview.multi && production.isMicroProduction === true ? (
 <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
 <div className="font-semibold">{item.transaction_type === 'Z70' ? 'Mottagningspliktig inmatning' : 'Inmatning'}</div>
 <p className="mt-1 text-xs leading-5">
 Inmatningen är en egen anläggning med eget id. {production.referenceToMeteringPoint
 ? `Den kopplas till förbrukningsanläggningen ${text(production.referenceToMeteringPoint)} (fält 319). Förbrukningsanläggningen ändras inte.`
 : 'Meddelandet saknar referens till förbrukningsanläggningen (fält 319).'}
 </p>
 </div>
 ) : null}

 {directionNotice(item, objectReview.multi).map(notice => (
 <div key={notice} className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{notice}</div>
 ))}

 <RegisterSummary rows={registers} />

 {item.failure_reason ? (
 <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
 {operatorNotice(item.failure_reason, 'Handläggningen misslyckades. Granska originalmeddelandet och kontrollera uppgifterna.')}
 <DiagnosticDetails allowed={technical}>{item.failure_reason}</DiagnosticDetails>
 </div>
 ) : null}
 {structural&&counts&&typeof counts.appliedObjectCount==='number'&&typeof counts.totalObjectCount==='number'?<p className="mt-3 text-sm text-slate-700">
 {counts.appliedObjectCount} av {counts.totalObjectCount} egna objekt har bevisad tillämpad strukturhistorik. Övriga har inte tillämpats.
 </p>:null}

 {isPending && item.message_family === 'PRODAT' ? <p className="mt-4 text-sm text-slate-800">
 Knapparna här ändrar bara uppgifter i Gridex. De skickar inget svar till nätägaren. <Link href="/admin/operations/tasks?q=Svara%20p%C3%A5%20PRODAT&status=open" className="font-semibold underline">Svara nätägaren från uppgiften</Link>
 </p> : null}
 {isPending ? (
 <div className="mt-4 grid gap-3 lg:grid-cols-[2fr_1fr]">
 <form action={approveEdielInboundCaseAction} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
 <input type="hidden" name="caseId" value={item.id} />
 {structural?<fieldset className="space-y-2 rounded-xl border border-slate-200 p-3">
 <legend className="px-1 text-xs font-semibold text-slate-900">Originalets egna strukturobjekt</legend>
 <input type="hidden" name="structuralObjectSelection" value="1"/>
 <input type="hidden" name="mode" value="update_existing_customer"/>
 <p className="text-xs text-slate-700">Valda objekt prövas mot granskad originalkälla och får daterad strukturhistorik. Varje eget kvittensutfall bevaras.</p>
 {structuralScopes.length===0?<p className="text-xs text-amber-800">Skyddad objektbedömning saknas. Granska strukturunderlaget på meddelandesidan.</p>:structuralScopes.map(object=>(
 <label key={object.lineIndex} className="flex items-start gap-2 text-xs text-slate-800">
 <input type="checkbox" name="objectLineIndex" value={object.lineIndex} disabled={!object.applied&&object.applicationDecision!=='accepted'}
 defaultChecked={object.applicationDecision==='accepted'} className="mt-0.5 h-4 w-4"/>
 <span className="break-all">{object.objectId??'Objekt-id saknas'} ({object.identityAgency??'identitetsauktoritet saknas'}) · {object.applied?'tillämpad':object.applicationDecision==='accepted'?'anvisningskontroll godkänd':object.applicationDecision==='rejected'?'avvisad':'spärrad'}</span>
 </label>
 ))}
 </fieldset>:objectReview.multi ? <EdielInboundObjectReview item={item} editable /> : <>
 <label className="text-xs font-semibold text-slate-700" htmlFor={`mode-${item.id}`}>
 Godkänn som
 </label>
 <select
 id={`mode-${item.id}`}
 name="mode"
 defaultValue={item.customer_id ? 'update_existing_customer' : 'create_new_customer'}
 className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
 >
 <option value="create_new_customer">Skapa ny kund + anläggning + mätpunkt</option>
 <option value="update_existing_customer">Koppla/uppdatera befintlig kund om matchning finns</option>
 <option value="link_existing_only">Koppla till befintligt underlag utan att skapa ny kund</option>
 </select>
 </>}
 <RegisterInvestigationFields rows={reviewRows} />
 <textarea aria-label="Intern kommentar, t.ex. godkänd mikroproduktion från Z04D."
 name="note"
 rows={2}
 placeholder="Intern kommentar, t.ex. godkänd mikroproduktion från Z04D."
 className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
 />
 <button disabled={structural&&!structuralScopes.some(object=>object.applicationDecision==='accepted')} className="mt-2 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
 {structural?'Pröva och tillämpa valda objekt':objectReview.locked ? 'Återuppta återstående objekt' : 'Spara kunduppgifterna i Gridex'}
 </button>
 </form>

 {!objectReview.locked || objectReview.completed === 0 ? <form action={rejectEdielInboundCaseAction} className="rounded-2xl border border-slate-200 bg-white p-3">
 <input type="hidden" name="caseId" value={item.id} />
 <label className="text-xs font-semibold text-slate-700" htmlFor={`reject-${item.id}`}>
 Avvisa / kräver manuell handläggning
 </label>
 {objectReview.locked ? <p className="mt-1 text-xs text-slate-700">Ett låst beslut kan bara avvisas om det är föråldrat och inget är sparat.</p> : null}
 <textarea
 id={`reject-${item.id}`}
 name="note"
 rows={3}
 placeholder="Varför ska detta inte appliceras?"
 className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
 />
 <button className="mt-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-100">
 Avvisa ärende i Gridex, utan svar till nätägaren
 </button>
 </form> : null}
 </div>
 ) : null}
 </article>
 )
}

export default function EdielInboundCasesPanel({ cases, technical = false }: { cases: EdielInboundCaseRow[]; technical?: boolean }) {
 const pending = cases.filter((item) => item.status === 'pending_review' || item.status === 'failed' || (item.status === 'approved' && inboundObjectReview(item).locked))
 const handled = cases.filter((item) => !pending.includes(item)).slice(0, 8)

 return (
 <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div>
 <h2 className="text-lg font-semibold text-slate-950">Granska inkommande avtalsärenden</h2>
 <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-700">
 Inkommande avtalsärenden skapar ett granskningsärende. Z06/Z10 tillämpas atomärt på valda egna objekt från kvalificerad originalkälla och bevarar varje källbunden strukturversion. Övriga meddelandeflöden granskas enligt sina egna processer.
 </p>
 </div>
 <div className="flex gap-2 text-xs font-semibold">
 <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-amber-700">
 {pending.length} väntar
 </span>
 <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-700">
 {cases.length} totalt
 </span>
 </div>
 </div>

 {pending.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 p-5 text-sm text-slate-700">
 Inga inkommande avtalsärenden väntar på godkännande.
 </div>
 ) : (
 <div className="space-y-4">
 {pending.map((item) => (
 <CaseRow key={item.id} item={item} technical={technical} />
 ))}
 </div>
 )}

 {handled.length > 0 ? (
 <details className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
 <summary className="cursor-pointer text-sm font-semibold text-slate-800">Visa senast hanterade ärenden</summary>
 <div className="mt-4 space-y-3">
 {handled.map((item) => (
 <CaseRow key={item.id} item={item} technical={technical} />
 ))}
 </div>
 </details>
 ) : null}
 </section>
 )
}
