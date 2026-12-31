'use client'
// r443: C01, C02, C03, C05, C06, C07
// Registrering av avbrottsprövning (C01/C05), den dokumenterade bedömningen (C02/C06),
// betalningsuppmaningen med sitt utskick och dess delgivning (C03/C04, C07/C08) på
// sidan för hävningsunderlag. Formulären skickar till POST /api/admin/customer-legal/disconnection,
// som kontrollerar behörighet och bolag och skriver granskningsloggen. Ett ja/nej-val som
// lämnas obesvarat skickas inte, så ingenting antas till kundens nackdel eller fördel.
import { SourceNotice, sourceFailure, sourceFeedback } from '@/lib/admin/sourceFeedback'
import { useState, type FormEvent } from 'react'
import { rescissionActionDay, reviewDayText } from '@/lib/customer-legal/complaintReviewDay'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { REVIEW_CHANGE_TEXT } from '@/lib/customer-legal/reviewChangeText'

export type DisconnectionChoice = { key: string; customerId: string; contractId: string; meteringPointId: string; label: string
  /** Sista leveransdag i den hävning som redan är registrerad på avtalet. */
  supplyEndOn?: string | null }
export type DisconnectionKind = 'review' | 'payment_demand' | 'payment_demand_service'

const control = 'mt-1 w-full rounded border border-gray-400 bg-white p-2 text-black disabled:bg-gray-100'
const button = 'rounded bg-blue-700 px-4 py-2 text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50'

const value = (form: FormData, name: string) => { const v = form.get(name); return typeof v === 'string' && v.trim() ? v.trim() : undefined }
const yesNo = (form: FormData, name: string) => { const v = value(form, name); return v === 'yes' ? true : v === 'no' ? false : undefined }
const defined = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined))

/** Bygger begäran från formulärets fält. Exporteras för att provas mot den verkliga åtgärden. */
export function disconnectionBody(kind: DisconnectionKind, form: FormData, choices: DisconnectionChoice[]): Record<string, unknown> {
  const choice = choices.find(c => c.key === value(form, 'scope'))
  if (!choice) throw new SourceNotice('Välj kundens anläggning och avtal.')
  const scope = { customerId: choice.customerId, contractId: choice.contractId, meteringPointId: choice.meteringPointId }
  if (kind === 'payment_demand') return defined({ kind, ...scope, demandReference: value(form, 'demandReference'),
    dispatchedOn: value(form, 'dispatchedOn'), dispatchReference: value(form, 'dispatchReference'),
    includesDisconnectionInformation: yesNo(form, 'includesDisconnectionInformation') === true,
    includesAlternativesInformation: yesNo(form, 'includesAlternativesInformation') === true })
  if (kind === 'payment_demand_service') return defined({ kind, ...scope, demandReference: value(form, 'demandReference'),
    servedOn: value(form, 'servedOn'), serviceReference: value(form, 'serviceReference') })
  const cause = value(form, 'cause')
  const payment = cause === 'payment'
  return defined({
    kind, ...scope, matter: value(form, 'matter'), municipalityCode: value(form, 'municipalityCode'), actionOn: value(form, 'actionOn'),
    assessedOn: value(form, 'assessedOn'), source: value(form, 'source'), applicableLawReviewed: yesNo(form, 'applicableLawReviewed') === true,
    complaint: value(form, 'complaint'), resolution: value(form, 'resolution'),
    complaintAbuseEstablished: yesNo(form, 'complaintAbuseEstablished'), resolutionAbuseEstablished: yesNo(form, 'resolutionAbuseEstablished'),
    cause: cause === 'payment' || cause === 'other' ? cause : undefined, material: yesNo(form, 'material'),
    requestedOn: value(form, 'requestedOn'), remedyBy: value(form, 'remedyBy'), individualPeriodVerified: yesNo(form, 'individualPeriodVerified'),
    remedied: yesNo(form, 'remedied'), seriousHarmRisk: yesNo(form, 'seriousHarmRisk'),
    harmExceptionEstablished: yesNo(form, 'seriousHarmRisk') === true ? yesNo(form, 'harmExceptionEstablished') : undefined,
    firstWarning: payment ? undefined : yesNo(form, 'firstWarning'),
    unpaid: payment ? yesNo(form, 'unpaid') : undefined, disputed: payment ? yesNo(form, 'disputed') : undefined,
    lastDayRule: payment ? value(form, 'lastDayRule') : undefined, municipalResponse: payment ? value(form, 'municipalResponse') : undefined,
    municipalResponseOn: payment ? value(form, 'municipalResponseOn') : undefined,
    decision: value(form, 'decision'),
  })
}

const GAP_TEXT: [RegExp, string][] = [
  [/avbrottsprovning_saknas|flera_oppna_avbrottsprovningar/, 'Registrera dagens avbrottsprövning för kunden.'],
  [/_provning_(inaktuell|avser_annan_atgardsdag)/, 'Avbrottsprövningen måste göras samma dag som åtgärden och gälla åtgärdsdagen.'],
  [/_provning_avser_annat_arende/, 'Avbrottsprövningen gäller en annan betalningsuppmaning än den öppna underrättelsen.'],
  [/_provning_ofullstandig/, 'Avbrottsprövningen saknar källa eller prövning av tillämplig lag.'],
  [/_klagomal_obesvarat|_tvistlosning_pagar/, 'Kundens klagomål eller pågående tvistlösning hindrar avbrott.'],
  [/_bedomning_saknas/, 'Ange orsaken till avbrottet och den dokumenterade bedömningen.'],
  [/_vasentlighet_ej_styrkt/, 'Avtalsbrottet är inte bedömt som väsentligt.'],
  [/_skalig_tid_ej_styrkt|_rattelsetid_ej_utgangen/, 'Den individuellt bedömda tiden för rättelse är inte styrkt eller har inte gått ut.'],
  [/_rattelse_ej_utesluten/, 'Kunden har vidtagit rättelse.'],
  [/_skaderisk/, 'Risk för allvarlig skada är inte undantagen.'],
  [/_varning_saknas/, 'Uppmaningen informerade inte om möjligt avbrott.'],
  [/betalningsuppmaning_ej_styrkt|underrattelse_ej_samtidig/, 'Betalningsuppmaningen och dess gemensamma utskick med underrättelsen är inte registrerade.'],
  [/betalningsuppmaning_(ej_delgiven|delgivning_avviker|saknar_)/, 'Betalningsuppmaningens innehåll eller delgivning är inte styrkt.'],
  [/_frist_ej_utgangen/, 'Fristen efter delgivningen har inte gått ut.'],
  [/_fordran_(ej_obetald|tvistig)/, 'Fordran är betald eller bestriden.'],
  [/_underrattelse_avviker|socialnamnd/, 'Kontrollera underrättelsen till socialnämnden, svaret och svarsdagen.'],
  [/K08_sista_dag/, 'Ange hur fristens sista dag ska bestämmas.'],
  [/avbrott_manuellt_beslut_saknas/, 'Den som prövar avbrottet har inte beslutat att gå vidare.'],
  [/betalningsstatus_andrad_efter_provning/, REVIEW_CHANGE_TEXT.betalningsstatus_andrad_efter_provning],
  [/kundarende_efter_provning/, REVIEW_CHANGE_TEXT.kundarende_efter_provning],
  [/efterhandskontroll_kunde_inte_lasas/, 'Fakturor och kundärenden efter prövningen kunde inte läsas. Avbrottet hålls.'],
]
/** Klartext för avbrottsprövningens luckor i kön, med åtgärdsdagen när den är känd. Tom när ingen lucka gäller prövningen. */
export function disconnectionGapText(missing: string[], actionOn?: string): string {
  return [...new Set(missing.flatMap(m => (actionOn && reviewDayText(m, { actionOn, assessed: 'i dag', rescission: true })) || GAP_TEXT.filter(([pattern]) => pattern.test(m)).map(([, text]) => text)))].join(' ')
}

function YesNo({ name, label }: { name: string; label: string }) {
  return <label className="block">{label}<select aria-label={label} name={name} defaultValue="" className={control}>
    <option value="">Ej bedömt</option><option value="yes">Ja</option><option value="no">Nej</option></select></label>
}
function Day({ name, label, required = false }: { name: string; label: string; required?: boolean }) {
  return <label className="block">{label}<input aria-label={label} type="date" name={name} required={required} className={control}/></label>
}
function MunicipalResponse() {
  const [response, setResponse] = useState('')
  return <>
    <label className="block">Socialnämndens svar<select aria-label="Socialnämndens svar" name="municipalResponse" value={response} onChange={event => setResponse(event.target.value)} className={control}><option value="">Ej bedömt</option><option value="no_response_in_time">Inget svar inom fristen</option><option value="no_undertaking">Inget åtagande</option><option value="written_undertaking">Skriftligt åtagande</option><option value="unknown">Okänt</option></select></label>
    {(response === 'no_undertaking' || response === 'written_undertaking') &&
      <Day key={response} name="municipalResponseOn" label="Socialnämndens svarsdag" required/>}
  </>
}
function Text({ name, label, max }: { name: string; label: string; max: number }) {
  return <label className="block">{label}<input aria-label={label} name={name} required maxLength={max} className={control}/></label>
}

export type ReviewSubject = 'rescission' | 'other' | 'disconnection'
/** Åtgärdsdagen som prövningen ska gälla, och varför. null när uppgifter saknas. */
export function suggestedActionDay(subject: string, supplyEndOn: string, assessedOn: string): { actionOn: string; text: string } | null {
  if (subject === 'rescission') {
    const actionOn = rescissionActionDay(supplyEndOn)
    return actionOn ? { actionOn, text: `Prövningen gäller åtgärdsdagen ${actionOn}, dygnet efter sista leveransdagen. Då börjar hävningen gälla.` } : null
  }
  return subject === 'other' && assessedOn ? { actionOn: assessedOn, text: `Prövningen gäller åtgärdsdagen ${assessedOn}, dagen då avtalet sägs upp.` } : null
}

/** Dagarna för prövningen. Formuläret räknar ut åtgärdsdagen vid hävning och annan uppsägning. */
function ReviewDays({ supplyEndOn }: { supplyEndOn: string }) {
  const [subject, setSubject] = useState<ReviewSubject>('rescission'), [lastDay, setLastDay] = useState(supplyEndOn), [assessedOn, setAssessedOn] = useState(() => currentStockholmCalendarDate())
  const suggested = suggestedActionDay(subject, lastDay, assessedOn)
  return <>
    <label className="block">Prövningen gäller<select aria-label="Prövningen gäller" value={subject} onChange={event => setSubject(event.target.value as ReviewSubject)} className={control}>
      <option value="rescission">Hävning av avtalet</option><option value="other">Annan uppsägning av avtalet</option><option value="disconnection">Avbrott på en annan dag</option></select></label>
    <label className="block">Prövningsdag<input aria-label="Prövningsdag" type="date" name="assessedOn" required value={assessedOn} onChange={event => setAssessedOn(event.target.value)} className={control}/></label>
    {subject === 'rescission' && <label className="block">Sista leveransdag<input aria-label="Sista leveransdag" type="date" required value={lastDay} onChange={event => setLastDay(event.target.value)} className={control}/></label>}
    {subject === 'disconnection' ? <Day name="actionOn" label="Åtgärdsdag" required/> : <>
      <input type="hidden" name="actionOn" value={suggested?.actionOn ?? ''}/>
      <p role="status">{suggested?.text ?? 'Fyll i sista leveransdagen. Då visas vilken dag prövningen gäller.'}</p>
    </>}
  </>
}

export default function DisconnectionAssessmentForms({ choices }: { choices: DisconnectionChoice[] }) {
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState('')
  const [cause, setCause] = useState(''), [reviewScope, setReviewScope] = useState(choices[0]?.key ?? '')
  async function submit(kind: DisconnectionKind, event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true); setFeedback('')
    try {
      const response = await fetch('/api/admin/customer-legal/disconnection', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(disconnectionBody(kind, form, choices)) })
      const result = await response.json() as { error?: string; result?: unknown }
      if (!response.ok) throw sourceFailure(response.status, result)
      setFeedback(kind === 'review' ? 'Avbrottsprövningen är registrerad och ersätter tidigare prövning för samma avtal och anläggning.'
        : kind === 'payment_demand' ? 'Betalningsuppmaningen och dess utskick är registrerade.'
        : result.result === true ? 'Delgivningen är registrerad.' : 'Delgivningen var redan registrerad och har inte ändrats.')
    } catch (error) { setFeedback(sourceFeedback(error)) } finally { setBusy(false) }
  }
  const scope = <label className="block">Kund, avtal och anläggning<select aria-label="Kund, avtal och anläggning" name="scope" required defaultValue={choices[0]?.key ?? ''} className={control}>
    <option value="">Välj anläggning</option>{choices.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
  return <section aria-labelledby="disconnection-title" className="space-y-6" aria-busy={busy}>
    <h2 id="disconnection-title" className="text-xl font-semibold">Prövning före avbrott eller uppsägning</h2>
    <p>Prövningen görs samma dag som uppsägningen eller begäran om avbrott och gäller kunden, avtalet och anläggningen. Vid hävning räcker en prövning för både registreringen av uppsägningen och anmälan om hävning samma dag. Klagomål och tvistlösning prövas för alla kunder, även företag, före begäran om avbrott och före leverantörens uppsägning. Bedömningen, betalningsuppmaningen och socialnämnden gäller konsumenter. Kön går vidare först när alla villkor är styrkta och du uttryckligen har beslutat att gå vidare.</p>
    <p role="status" aria-live="polite" className="break-words">{feedback}</p>
    <form onSubmit={event => void submit('review', event)} className="space-y-3">
      <h3 className="text-lg font-semibold">Prövning och bedömning</h3>
      <label className="block">Kund, avtal och anläggning<select aria-label="Kund, avtal och anläggning" name="scope" required value={reviewScope} onChange={event => setReviewScope(event.target.value)} className={control}>
        <option value="">Välj anläggning</option>{choices.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
      <ReviewDays key={reviewScope} supplyEndOn={choices.find(c => c.key === reviewScope)?.supplyEndOn ?? ''}/>
      <Text name="matter" label="Omständighet: betalningsuppmaningens eller ärendets referens" max={64}/>
      <label className="block">Kommunkod (konsument)<input aria-label="Kommunkod (konsument)" name="municipalityCode" pattern="\d{4}" inputMode="numeric" className={control}/></label>
      <Text name="source" label="Underlag för prövningen" max={300}/>
      <YesNo name="applicableLawReviewed" label="Tillämplig lag är prövad"/>
      <label className="block">Klagomål<select aria-label="Klagomål" name="complaint" required defaultValue="" className={control}><option value="" disabled>Välj</option><option value="none">Inget klagomål</option><option value="answered">Besvarat</option><option value="unanswered">Obesvarat</option></select></label>
      <YesNo name="complaintAbuseEstablished" label="Klagomålet framförs i otillbörligt syfte"/>
      <label className="block">Tvistlösning<select aria-label="Tvistlösning" name="resolution" required defaultValue="" className={control}><option value="" disabled>Välj</option><option value="none">Ingen</option><option value="closed">Avslutad</option><option value="pending">Pågår</option></select></label>
      <YesNo name="resolutionAbuseEstablished" label="Tvistlösningen har inletts i otillbörligt syfte"/>
      <label className="block">Orsak till avbrottet<select aria-label="Orsak till avbrottet" name="cause" value={cause} onChange={e => setCause(e.target.value)} className={control}><option value="">Ej bedömt</option><option value="payment">Utebliven betalning</option><option value="other">Annat avtalsbrott</option></select></label>
      <YesNo name="material" label="Avtalsbrottet är väsentligt"/>
      <Day name="requestedOn" label="Uppmaningen att vidta rättelse skickades"/><Day name="remedyBy" label="Sista dag för rättelse"/>
      <YesNo name="individualPeriodVerified" label="Tiden för rättelse är individuellt bedömd som skälig"/>
      <YesNo name="remedied" label="Kunden har vidtagit rättelse"/>
      <YesNo name="seriousHarmRisk" label="Avbrottet kan medföra allvarlig skada"/>
      <YesNo name="harmExceptionEstablished" label="Undantag från skadevillkoret är styrkt"/>
      {cause !== 'payment' && <YesNo name="firstWarning" label="Uppmaningen informerade om möjligt avbrott"/>}
      {cause === 'payment' && <>
        <YesNo name="unpaid" label="Fordran är obetald i dag"/><YesNo name="disputed" label="Fordran är bestriden"/>
        <label className="block">Fristens sista dag<select aria-label="Fristens sista dag" name="lastDayRule" defaultValue="" className={control}><option value="">Ej bedömt</option><option value="unchanged">Oförändrad</option><option value="shift">Flyttas till nästa vardag</option><option value="unknown">Okänt</option></select></label>
        <MunicipalResponse key={reviewScope}/>
      </>}
      <label className="block">Beslut<select aria-label="Beslut" name="decision" defaultValue="" className={control}><option value="">Inget beslut</option><option value="hold">Avvakta</option><option value="proceed">Gå vidare när villkoren är styrkta</option></select></label>
      <button className={button} disabled={busy || !choices.length}>Registrera prövning</button>
    </form>
    <form onSubmit={event => void submit('payment_demand', event)} className="space-y-3">
      <h3 className="text-lg font-semibold">Betalningsuppmaning och utskick</h3>
      <p>Uppmaningen ska ha gått i samma utskick som underrättelsen till socialnämnden.</p>
      {scope}
      <Text name="demandReference" label="Betalningsuppmaningens referens" max={64}/>
      <Day name="dispatchedOn" label="Utskicksdag" required/>
      <Text name="dispatchReference" label="Utskickets underlag" max={200}/>
      <YesNo name="includesDisconnectionInformation" label="Uppmaningen informerar om möjligt avbrott"/>
      <YesNo name="includesAlternativesInformation" label="Uppmaningen informerar i god tid om alternativ"/>
      <button className={button} disabled={busy || !choices.length}>Registrera betalningsuppmaning</button>
    </form>
    <form onSubmit={event => void submit('payment_demand_service', event)} className="space-y-3">
      <h3 className="text-lg font-semibold">Delgivning av betalningsuppmaning</h3>
      {scope}
      <Text name="demandReference" label="Betalningsuppmaningens referens" max={64}/>
      <Day name="servedOn" label="Delgivningsdag" required/>
      <Text name="serviceReference" label="Delgivningens underlag" max={200}/>
      <button className={button} disabled={busy || !choices.length}>Registrera delgivning</button>
    </form>
  </section>
}
