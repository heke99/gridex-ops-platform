import type { CompensationSettings } from '@/lib/production/companySettings'
import { saveCompensationSettingsAction } from './production-actions'

const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm', label = 'text-xs font-bold text-slate-700'

export default function CompensationSettingsForm({ companyId, settings }: { companyId: string; settings: CompensationSettings | null }) {
  if (!settings) return <p role="alert" className="rounded-3xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">Inställningarna för ersättning kunde inte läsas. Läs in sidan igen.</p>
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-lg font-black text-slate-950">Ersättning för kundens elproduktion</h2>
      {settings.exemptionWarningDistanceSek === null ? <p className="mt-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">Fyll i hur nära gränsen 120 000 kr varningen ska komma. Utan värde kommer varningen först när gränsen är passerad.</p> : null}
      {settings.feeVatConfirmedBy === null ? <p className="mt-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">Momsen på bolagets avgift är inte bekräftad av redovisningsansvarig. Ingen självfaktura med avgift kan utfärdas innan dess.</p>
        : <p className="mt-3 rounded-2xl bg-slate-50 p-4 text-sm text-slate-800">Momsen på bolagets avgift är {Number(settings.feeVatPercent)} procent, bekräftad av {settings.feeVatConfirmedBy} den {settings.feeVatConfirmedOn}. Fyll i namn och datum igen om du ändrar procentsatsen.</p>}
      <form action={saveCompensationSettingsAction} className="mt-4 grid gap-4 md:grid-cols-2">
        <input type="hidden" name="company_id" value={companyId} />
        <label className="grid gap-1"><span className={label}>Varna när det är så här många kronor kvar till gränsen</span><input name="exemption_warning_distance" inputMode="decimal" defaultValue={settings.exemptionWarningDistanceSek ?? ''} className={field} /></label>
        <label className="grid gap-1"><span className={label}>Moms på bolagets avgift, procent (förslag 25)</span><input name="fee_vat_percent" inputMode="decimal" defaultValue={settings.feeVatPercent ?? '25'} className={field} /></label>
        <label className="grid gap-1"><span className={label}>Bekräftat av redovisningsansvarig (namn)</span><input name="fee_vat_confirmed_by" maxLength={200} className={field} /></label>
        <label className="grid gap-1"><span className={label}>Bekräftat den</span><input type="date" name="fee_vat_confirmed_on" className={field} /></label>
        <div className="md:col-span-2"><button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-black text-white hover:bg-emerald-800">Spara</button></div>
      </form>
    </section>
  )
}
