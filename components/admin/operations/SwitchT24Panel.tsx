// r443: J01, T24
// J01 (R44.3 rad 119): T24-utfallet för bytet med de registrerade stegen 1.13–1.19, deras
// ursprungliga tider och källor, saknade steg och skälet när utfallet inte kan bedömas.
import { recordSwitchT24StepAction } from '@/app/admin/operations/switches/[id]/t24-actions'
import { observeSwitchT24ForSwitch, T24_STEPS } from '@/lib/ediel/operations/switchT24Evidence'

const STATUS: Record<string, string> = {
  within: 'Stegen 1.13–1.19 slutfördes inom 24 timmar.',
  late: 'Stegen 1.13–1.19 tog mer än 24 timmar.',
  excluded: 'Bytet slutfördes före 2026-12-31 och omfattas inte av T24.',
}
const control = 'mt-1 w-full rounded border border-slate-400 bg-white p-2 text-sm text-black'

export type SwitchT24Observation = Awaited<ReturnType<typeof observeSwitchT24ForSwitch>>

/** Läser utfallet i samma bolag, endast när bolaget har en egen utskickad bytesbegäran. */
export async function readSwitchT24Observation(companyId: string | null, switchRequestId: string, hasOwnZ03: boolean) {
  return companyId && hasOwnZ03 ? observeSwitchT24ForSwitch(companyId, switchRequestId) : null
}

export default function SwitchT24Panel({ companyId, switchRequestId, hasOwnZ03, canRecord, observed }: {
  companyId: string | null; switchRequestId: string; hasOwnZ03: boolean; canRecord: boolean; observed: SwitchT24Observation
}) {
  const missing = observed?.missingSteps ?? [...T24_STEPS]
  const reasons = !observed ? [] : [
    ...(observed.request !== 'Z03L' ? ['Byte vid inflyttning prövas inte automatiskt.'] : []),
    ...(!observed.normalProcess ? ['Bytet är inte registrerat som ett normalt byte.'] : []),
    ...(!observed.workingDaySource ? ['Att bytet gjordes på en normal arbetsdag är inte styrkt.']
      : observed.steps.length && !observed.workingDayVerified
        ? ['Minst ett steg ligger inte på en vardag enligt kalendern, eller utanför kalenderns år. Bytet utreds.'] : []),
    ...(missing.length ? [`Steg saknas: ${missing.map(step => `1.${step}`).join(', ')}.`] : []),
  ]
  return <section aria-labelledby="t24-title" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
    <h2 id="t24-title" className="text-lg font-semibold text-slate-950">Tekniska steg 1.13–1.19 (24 timmar)</h2>
    {!hasOwnZ03 ? <p className="mt-2 text-sm text-slate-700">Bolaget har inte skickat bytesbegäran till nätägaren ännu.</p> : <>
      <p className="mt-2 text-sm text-slate-700">
        {observed && STATUS[observed.status] ? STATUS[observed.status] : 'Utfallet kan inte bedömas ännu.'} Bevakningen av nätägarens bekräftelse och kvittenser ersätter inget steg.
      </p>
      {observed?.workingDaySource && <p className="mt-2 text-sm text-slate-700">Arbetsdag enligt: {observed.workingDaySource}</p>}
      {reasons.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm text-slate-700">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {observed && observed.steps.length > 0 && <table className="mt-4 w-full text-left text-sm">
        <caption className="sr-only">Registrerade steg</caption>
        <thead><tr><th scope="col">Steg</th><th scope="col">Tid enligt källan</th><th scope="col">Referens</th></tr></thead>
        <tbody>{observed.steps.map(step => <tr key={step.step}><td>1.{step.step}</td><td><time dateTime={step.occurred_at}>{step.occurred_at}</time></td><td className="break-words">{step.reference}</td></tr>)}</tbody>
      </table>}
      {canRecord && companyId && missing.length > 0 && <form action={recordSwitchT24StepAction} className="mt-4 grid gap-3 sm:grid-cols-2">
        <input type="hidden" name="company_id" value={companyId}/>
        <input type="hidden" name="switch_request_id" value={switchRequestId}/>
        <label className="text-sm">Steg<select name="step" required className={control}>{missing.map(step => <option key={step} value={step}>1.{step}</option>)}</select></label>
        <label className="text-sm">Tid enligt källan, med offset<input name="occurred_at" required maxLength={40} placeholder="2027-01-12T09:15:00+01:00" className={control}/></label>
        <label className="text-sm">Referens<input name="reference" required maxLength={128} className={control}/></label>
        <label className="text-sm">Källa<input name="source" required minLength={3} maxLength={300} className={control}/></label>
        <button className="rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white sm:col-span-2">Registrera steg</button>
      </form>}
    </>}
  </section>
}
