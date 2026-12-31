import type { ReceiptTermsDraft } from '@/lib/production/receiptTermsDefault'
import { MANDATE_STEPS, type TermKind, type TermVersion } from '@/lib/production/companySettings'
import NoticeFields from './NoticeFields'
import PriceModelFields from './PriceModelFields'

const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm', label = 'text-xs font-bold text-slate-700'

/** Fälten är desamma på plattformens bolagssida och i bolagets egen flik. Texten om självfakturering har ett eget formulär (F4). */
export default function TermsFields({ kind, current, today, receiptDraft, mandateEditable = false }: { receiptDraft?: ReceiptTermsDraft | null; kind: TermKind; current: TermVersion | null; today: string; mandateEditable?: boolean }) {
  const draft = kind === 'receipt_terms' && !current ? receiptDraft : null
  return (
    <>
        {draft && <p className="text-sm">Förslag för bolaget. Kontrollera avdraget, nollgolvet och hur överskott hanteras innan du sparar.</p>}
        <label className="grid gap-1"><span className={label}>Villkor</span><textarea name="terms_text" rows={5} defaultValue={current?.terms_text ?? draft?.text ?? ''} className={field} /></label>
        <PriceModelFields receiptTerms={kind === 'receipt_terms'} current={current?.price_model ?? draft?.price ?? null} />
        {kind === 'production_contract' ? (
          <>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="origin_guarantees" value="yes" defaultChecked={current?.origin_guarantees_included ?? false} /> Ursprungsgarantier ingår</label>
            <label className="grid gap-1"><span className={label}>Villkor för ursprungsgarantier (krävs om de ingår)</span><textarea name="origin_guarantees_terms" rows={2} defaultValue={current?.origin_guarantees_terms ?? ''} className={field} /></label>
            {mandateEditable ? <>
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
            </> : current?.mandate ? <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">Gridex är ombud för bolaget. Uppdraget följer med oförändrat. Kontakta Gridex om det ska ändras.</p> : null}
          </>
        ) : null}
        <NoticeFields today={today} notifiedOn={current?.notified_on ?? null} required />
        <label className="grid gap-1"><span className={label}>Gäller från</span><input type="date" name="valid_from" required defaultValue={today} className={field} /></label>
    </>
  )
}
