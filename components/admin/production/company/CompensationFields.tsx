import type { CompensationSettings } from '@/lib/production/companySettings'

const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm', label = 'text-xs font-bold text-slate-700'

export function CompensationNotes({ settings }: { settings: CompensationSettings }) {
  return (
    <>
      {settings.exemptionWarningDistanceSek === null ? <p className="mt-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">Fyll i hur nära gränsen 120 000 kr varningen ska komma. Utan värde kommer varningen först när gränsen är passerad.</p> : null}
      {settings.feeVatConfirmedBy === null ? <p className="mt-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950">Momsen på bolagets avgift är inte bekräftad av redovisningsansvarig. Ingen självfaktura med avgift kan utfärdas innan dess.</p>
        : <p className="mt-3 rounded-2xl bg-slate-50 p-4 text-sm text-slate-800">Momsen på bolagets avgift är {Number(settings.feeVatPercent)} procent, bekräftad av {settings.feeVatConfirmedBy} den {settings.feeVatConfirmedOn}. Fyll i namn och datum igen om du ändrar procentsatsen.</p>}
    </>
  )
}
export default function CompensationFields({ settings }: { settings: CompensationSettings }) {
  return (
    <>
        <label className="grid gap-1"><span className={label}>Varna när det är så här många kronor kvar till gränsen</span><input name="exemption_warning_distance" inputMode="decimal" defaultValue={settings.exemptionWarningDistanceSek ?? ''} className={field} /></label>
        <label className="grid gap-1"><span className={label}>Moms på bolagets avgift, procent (förslag 25)</span><input name="fee_vat_percent" inputMode="decimal" defaultValue={settings.feeVatPercent ?? '25'} className={field} /></label>
        <label className="grid gap-1"><span className={label}>Bekräftat av redovisningsansvarig (namn)</span><input name="fee_vat_confirmed_by" maxLength={200} className={field} /></label>
        <label className="grid gap-1"><span className={label}>Bekräftat den</span><input type="date" name="fee_vat_confirmed_on" className={field} /></label>
    </>
  )
}
