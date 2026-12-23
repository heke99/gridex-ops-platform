// r443: J01, T24
// J01 (R44.3 rad 119): T24-utfallet för bytet med tiderna ur bytets egna meddelanden, de
// registrerade stegen 1.13–1.19 med ursprungliga tider och källor, saknade steg, avvikelser
// och skälet när utfallet inte kan bedömas.
import { correctSwitchT24StepAction, recordSwitchT24StepAction } from '@/app/admin/operations/switches/[id]/t24-actions'
import { observeSwitchT24ForSwitch, T24_STEPS } from '@/lib/ediel/operations/switchT24Evidence'
import { SWITCH_T24_CLOSED, SWITCH_T24_SOURCES, SWITCH_T24_STEP_LABELS, switchT24Requirement, switchT24Summary, switchT24Time } from '@/lib/ediel/operations/switchT24Text'
import type { SwitchT24Assessment } from '@/lib/ediel/operations/switchT24Watch'

const STATUS: Record<string, string> = {
  within: 'Stegen 1.13–1.15 slutfördes inom 24 timmar.',
  late: 'Stegen 1.13–1.19 tog mer än 24 timmar.',
  excluded: 'Bytet slutfördes före 2026-12-31 och omfattas inte av T24.',
}
const control = 'mt-1 w-full rounded border border-slate-400 bg-white p-2 text-sm text-black'

export type SwitchT24Observation = Awaited<ReturnType<typeof observeSwitchT24ForSwitch>>

/** Läser utfallet i samma bolag, endast när bolaget har en egen utskickad bytesbegäran. */
export async function readSwitchT24Observation(companyId: string | null, switchRequestId: string, hasOwnZ03: boolean) {
  return companyId && hasOwnZ03 ? observeSwitchT24ForSwitch(companyId, switchRequestId) : null
}

function Timeline({ timeline }: { timeline: SwitchT24Assessment }) {
  return <table className="mt-4 w-full text-left text-sm">
    <caption className="pb-2 text-left font-medium text-slate-950">Tider för stegen{timeline.limitAt ? `. 24 timmar går ut ${switchT24Time(timeline.limitAt)}. Uppskattat: tiden räknas från när vi skickade begäran${timeline.receivedBy ? `. Nätföretaget hade tagit emot den senast ${switchT24Time(timeline.receivedBy)}` : ''}` : ''}</caption>
    <thead><tr><th scope="col">Steg</th><th scope="col">Krav</th><th scope="col">Tid, svensk tid</th><th scope="col">Källa</th></tr></thead>
    <tbody>{timeline.steps.map(step => <tr key={step.step}>
      <td>1.{step.step} {SWITCH_T24_STEP_LABELS[step.step]}</td>
      <td>{switchT24Requirement(step.step, timeline.switchDate)}</td>
      <td>{step.at ? <time dateTime={step.at}>{switchT24Time(step.at)}</time> : 'Uppgift saknas'}
        {step.deviation && <span className="block text-red-800">Avvikande registrering: <time dateTime={step.deviation.at}>{switchT24Time(step.deviation.at)}</time>, referens {step.deviation.reference}</span>}</td>
      <td>{step.basis ? SWITCH_T24_SOURCES[step.basis] : ''}</td>
    </tr>)}</tbody>
  </table>
}

export default function SwitchT24Panel({ companyId, switchRequestId, originalMessageId, canRecord, observed, timeline = null }: {
  companyId: string | null; switchRequestId: string
  /** Det Z03 som sidan visar. Registreringen gäller bara det. */
  originalMessageId: string | null; canRecord: boolean; observed: SwitchT24Observation
  /** Bytets tider ur meddelandena, kompletterade med registreringarna. */
  timeline?: SwitchT24Assessment | null
}) {
  const missing = observed?.missingSteps ?? [...T24_STEPS]
  const registrations = observed?.registrations ?? []
  // Steg som systemet redan har sett, eller som har en registrering, registreras inte en gång till.
  // Avvisade, återkallade och undantagna byten har inget att registrera.
  const offered = timeline && SWITCH_T24_CLOSED.has(timeline.result) ? [] : missing.filter(step => !registrations.some(row => row.step === step)
    && !timeline?.steps.some(row => row.step === step && row.basis !== null && row.basis !== 'registered'))
  const identity = <>
    <input type="hidden" name="company_id" value={companyId ?? ''}/>
    <input type="hidden" name="switch_request_id" value={switchRequestId}/>
    <input type="hidden" name="original_message_id" value={originalMessageId ?? ''}/>
  </>
  const reasons = !observed ? [] : [
    ...(observed.request !== 'Z03L' ? ['Byte vid inflyttning prövas inte automatiskt.'] : []),
    ...(!observed.normalProcess ? ['Bytet är inte registrerat som ett normalt byte.'] : []),
    ...(!observed.workingDaySource ? ['Att bytet gjordes på en normal arbetsdag är inte styrkt.']
      : observed.steps.length && !observed.workingDayVerified
        ? ['Minst ett steg ligger inte på en vardag enligt kalendern, eller utanför kalenderns år. Bytet utreds.'] : []),
    ...(missing.length ? [`Steg saknas: ${missing.map(step => `1.${step}`).join(', ')}.`] : []),
  ]
  return <section aria-labelledby="t24-title" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
    <h2 id="t24-title" className="text-lg font-semibold text-slate-950">Tekniska steg 1.13–1.19</h2>
    {!originalMessageId ? <p className="mt-2 text-sm text-slate-700">Bolaget har inte skickat bytesbegäran till nätägaren ännu.</p> : <>
      <p className="mt-2 text-sm text-slate-700">
        {timeline ? `${switchT24Summary(timeline)} De 24 timmarna gäller steg 1.13–1.15.`
          : `${observed && STATUS[observed.status] ? STATUS[observed.status] : 'Utfallet kan inte bedömas ännu.'} Bevakningen av nätägarens bekräftelse och kvittenser ersätter inget steg.`}
      </p>
      {observed?.workingDaySource && <p className="mt-2 text-sm text-slate-700">Arbetsdag enligt: {observed.workingDaySource}</p>}
      {timeline && <Timeline timeline={timeline} />}
      {!timeline && reasons.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-slate-700">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {registrations.length > 0 && <table className="mt-4 w-full text-left text-sm">
        <caption className={timeline ? 'pb-2 text-left font-medium text-slate-950' : 'sr-only'}>Registrerade steg</caption>
        <thead><tr><th scope="col">Steg</th><th scope="col">Tid enligt källan</th><th scope="col">Referens</th><th scope="col">Status</th></tr></thead>
        <tbody>{registrations.map(row => <tr key={row.id}><td>1.{row.step}</td>
          <td>{row.occurred_at ? <time dateTime={row.occurred_at}>{row.occurred_at}</time> : 'Uppgiften utgår'}</td><td className="break-words">{row.reference}</td>
          <td className="break-words">{row.current ? 'Gäller' : 'Rättad'}{row.correction_reason && `. Skäl till rättelsen: ${row.correction_reason}`}</td></tr>)}</tbody>
      </table>}
      {canRecord && companyId && offered.length > 0 && <form action={recordSwitchT24StepAction} className="mt-4 grid gap-3 sm:grid-cols-2">
        {identity}
        <label className="text-sm">Steg<select name="step" required className={control}>{offered.map(step => <option key={step} value={step}>1.{step}</option>)}</select></label>
        <label className="text-sm">Tid enligt källan, med offset<input name="occurred_at" required maxLength={40} placeholder="2027-01-12T09:15:00+01:00" className={control}/></label>
        <label className="text-sm">Referens<input name="reference" required maxLength={128} className={control}/></label>
        <label className="text-sm">Källa<input name="source" required minLength={3} maxLength={300} className={control}/></label>
        <button className="rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white sm:col-span-2">Registrera steg</button>
      </form>}
      {canRecord && companyId && registrations.length > 0 && <form action={correctSwitchT24StepAction} aria-label="Rätta en registrerad tid" className="mt-6 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
        {identity}
        <label className="text-sm">Uppgift som ska rättas<select name="corrects" required className={control}>{registrations.filter(row => row.current).map(row =>
          <option key={row.id} value={`${row.step}:${row.id}`}>1.{row.step}, {row.occurred_at ?? 'utgången'}</option>)}</select></label>
        <label className="text-sm">Rätt tid med offset. Lämna tomt om uppgiften ska utgå.<input name="occurred_at" maxLength={40} placeholder="2027-01-12T09:15:00+01:00" className={control}/></label>
        <label className="text-sm">Referens<input name="reference" required maxLength={128} className={control}/></label>
        <label className="text-sm">Källa<input name="source" required minLength={3} maxLength={300} className={control}/></label>
        <label className="text-sm sm:col-span-2">Skäl till rättelsen<input name="reason" required minLength={3} maxLength={300} className={control}/></label>
        <button className="rounded border border-slate-900 px-4 py-2 text-sm font-semibold text-slate-950 sm:col-span-2">Rätta uppgiften</button>
      </form>}
    </>}
  </section>
}
