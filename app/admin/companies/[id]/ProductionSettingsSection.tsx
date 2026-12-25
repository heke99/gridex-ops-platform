import { MANDATE_STEPS, SHUTDOWN_COUNTS, missingFlowText, type ProductionSettings, type TermKind } from '@/lib/production/companySettings'
import { productionGapText, type ProductionGap } from '@/lib/production/supplyStartRequirements'
import PriceModelFields from './PriceModelFields'
import { saveProductionTermsAction, setProductionOfferAction } from './production-actions'

const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm'
const button = 'rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800'
const label = 'text-xs font-bold text-slate-700'

function Gaps({ title, gaps }: { title: string; gaps: ProductionGap[] }) {
  if (gaps.length === 0) return null
  return (
    <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
      <p className="font-bold">{title}</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">{gaps.map(gap => <li key={`${gap.code}-${gap.gridArea}`}>{productionGapText(gap)}</li>)}</ul>
    </div>
  )
}

function TermsForm({ companyId, kind, title, settings }: { companyId: string; kind: TermKind; title: string; settings: ProductionSettings }) {
  const current = settings.terms[kind]
  return (
    <details className="mt-4 rounded-2xl border border-slate-200 p-4">
      <summary className="cursor-pointer text-sm font-bold text-slate-950">{title} · {current ? `gäller från ${current.valid_from}` : 'saknas'}</summary>
      <form action={saveProductionTermsAction} className="mt-4 grid gap-4">
        <input type="hidden" name="company_id" value={companyId} />
        <input type="hidden" name="kind" value={kind} />
        <label className="grid gap-1"><span className={label}>Villkor</span><textarea name="terms_text" rows={5} defaultValue={current?.terms_text ?? ''} className={field} /></label>
        <PriceModelFields current={current?.price_model ?? null} />
        <label className="grid gap-1"><span className={label}>Villkor för självfakturering</span><textarea name="self_billing_terms" rows={3} defaultValue={current?.self_billing_terms ?? ''} className={field} /></label>
        {kind === 'production_contract' ? (
          <>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="origin_guarantees" value="yes" defaultChecked={current?.origin_guarantees_included ?? false} /> Ursprungsgarantier ingår</label>
            <label className="grid gap-1"><span className={label}>Villkor för ursprungsgarantier (krävs om de ingår)</span><textarea name="origin_guarantees_terms" rows={2} defaultValue={current?.origin_guarantees_terms ?? ''} className={field} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="agent" value="yes" defaultChecked={Boolean(current?.mandate)} /> Gridex är ombud för bolaget</label>
            <fieldset className="rounded-2xl border border-slate-200 p-4">
              <legend className="px-1 text-xs font-bold text-slate-700">Ombudets uppdrag (gäller när Gridex är ombud)</legend>
              <p className="text-sm text-slate-700">Kryssa för de steg som ingår. Ange vem som ansvarar för de övriga.</p>
              {MANDATE_STEPS.map(([step, name]) => (
                <div key={step} className="mt-3 grid gap-2 md:grid-cols-2">
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name={`mandate_${step}`} value="included" defaultChecked={current?.mandate?.[step]?.included ?? false} /> {name}</label>
                  <input name={`responsible_${step}`} aria-label={`Ansvarig för: ${name}`} placeholder="Ansvarig om steget inte ingår" defaultValue={current?.mandate?.[step]?.responsible ?? ''} className={field} />
                </div>
              ))}
            </fieldset>
          </>
        ) : null}
        <fieldset className="grid gap-3 rounded-2xl border border-slate-200 p-4">
          <legend className="px-1 text-xs font-bold text-slate-700">Besked om nya villkor</legend>
          {current?.notified_on && <p className="text-sm">För den sparade versionen fick kunderna besked {current.notified_on}.</p>}
          <label className="grid gap-1"><span className={label}>Vilka berörs av den nya versionen?</span>
            <select name="notice_scope" required defaultValue="" className={field}>
              <option value="" disabled>Välj vilka som berörs</option>
              <option value="none">Inga pågående tillsvidareavtal ändras</option>
              <option value="business">Endast företag med tillsvidareavtal</option>
              <option value="consumer">Även konsumenter med tillsvidareavtal</option>
            </select>
          </label>
          <label className="grid gap-1"><span className={label}>Dag då alla berörda fick besked</span>
            <input type="date" name="notified_on" max={settings.today} className={field} />
          </label>
          <p className="text-sm text-slate-700">Lämna dagen tom om inga pågående tillsvidareavtal ändras. Annars måste kunderna få besked minst två veckor i förväg. För konsumenter krävs minst två månader.</p>
        </fieldset>
        <label className="grid gap-1"><span className={label}>Gäller från</span><input type="date" name="valid_from" required defaultValue={settings.today} className={field} /></label>
        <div><button className={button}>Spara ny version</button></div>
      </form>
    </details>
  )
}

export default function ProductionSettingsSection({ companyId, settings }: { companyId: string; settings: ProductionSettings | null }) {
  const latest = settings?.decisions[0]
  // A decision that starts later can also be withdrawn.
  const planned = !settings?.open && latest?.enabled && latest.validFrom > settings!.today ? latest.validFrom : null
  return (
    <section id="production" className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-black text-slate-950">Kundens elproduktion</h2>
      <p className="mt-2 text-sm font-semibold text-slate-900">Mottagningsplikt: på. Kan inte stängas av.</p>
      {!settings ? <p role="alert" className="mt-4 rounded-2xl bg-red-50 p-4 text-sm text-red-900">Inställningarna kunde inte läsas. Läs in sidan igen.</p> : (
        <>
          <Gaps title="Detta måste vara klart innan bolaget börjar leverera till kunder" gaps={settings.supplyStartGaps} />
          <h3 className="mt-6 text-base font-black text-slate-950">Nya produktionsavtal: {settings.open ? 'på' : planned ? `av, på från ${planned}` : 'av'}</h3>
          <p className="mt-1 text-sm text-slate-700">Av stoppar bara nya avtal. Löpande avtal, mätvärden, ersättning och utbetalning fortsätter.</p>
          {settings.open || planned ? (
            <form action={setProductionOfferAction} className="mt-4 grid gap-4">
              <input type="hidden" name="company_id" value={companyId} />
              <input type="hidden" name="enabled" value="off" />
              <input type="hidden" name="acknowledged_counts" value={JSON.stringify(settings.shutdown.counts)} />
              <dl className="grid gap-2 text-sm md:grid-cols-2">
                {SHUTDOWN_COUNTS.map(([key, name]) => <div key={key}><dt className="text-slate-600">{name}</dt><dd className="font-bold">{settings.shutdown.counts[key] ?? 'Kan inte räknas ännu'}</dd></div>)}
              </dl>
              {settings.shutdown.missingFlows.length > 0
                ? <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-900">Kan inte stängas av. Löpande avtal skulle sakna fungerande flöde för {missingFlowText(settings.shutdown.missingFlows)}.</p>
                : <>
                    <label className="grid gap-1"><span className={label}>Av från</span><input type="date" name="valid_from" required defaultValue={settings.today} className={field} /></label>
                    <label className="grid gap-1"><span className={label}>Skäl</span><input name="reason" required minLength={3} maxLength={1000} className={field} /></label>
                    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="confirmed" value="yes" required /> Jag har läst antalen ovan</label>
                    <div><button className={button}>Stäng av nya produktionsavtal</button></div>
                  </>}
            </form>
          ) : (
            <>
              <Gaps title="Detta saknas för att kunna slå på" gaps={settings.offerGaps} />
              <form action={setProductionOfferAction} className="mt-4 grid gap-4 md:grid-cols-2">
                <input type="hidden" name="company_id" value={companyId} />
                <input type="hidden" name="enabled" value="on" />
                <label className="grid gap-1"><span className={label}>På från</span><input type="date" name="valid_from" required defaultValue={settings.today} className={field} /></label>
                <label className="grid gap-1"><span className={label}>Till och med (valfritt)</span><input type="date" name="valid_to" className={field} /></label>
                <label className="grid gap-1 md:col-span-2"><span className={label}>Skäl</span><input name="reason" required minLength={3} maxLength={1000} className={field} /></label>
                <div className="md:col-span-2"><button className={button}>Slå på nya produktionsavtal</button></div>
              </form>
            </>
          )}
          <TermsForm companyId={companyId} kind="receipt_terms" title="Mottagningsvillkor" settings={settings} />
          <TermsForm companyId={companyId} kind="production_contract" title="Villkor för produktionsavtal" settings={settings} />
          {settings.decisions.length > 0 ? (
            <ul className="mt-4 space-y-1 text-sm text-slate-700">
              {settings.decisions.map(item => <li key={item.id}>{item.enabled ? 'På' : 'Av'} från {item.validFrom}{item.validTo ? ` till och med ${item.validTo}` : ''}. {item.reason}</li>)}
            </ul>
          ) : null}
        </>
      )}
    </section>
  )
}
