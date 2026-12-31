'use client'

import { useState, type ChangeEvent } from 'react'
import { saveSettlementSettingsAction } from '@/app/admin/billing/production/actions'
import type { SettlementSettings } from '@/lib/production/companySettings'
import { kronorFromOre } from '@/lib/production/oreText'
import { workedExample } from '@/lib/production/workedExample'
import SettingsForm from './SettingsForm'

const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm', label = 'text-xs font-bold text-slate-700', card = 'flex gap-3 rounded-2xl border border-slate-200 p-4 text-sm has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50'
export type ExamplePrice = { priceOrePerKwh: string; adjustmentOrePerKwh: string; monthlyFeeSekExVat: string; feeVatPercent: string; feeVatConfirmed: boolean; quarterHour: boolean; negativePrice: 'floor_zero' | 'pay_negative' | 'pay_negative_spot_only' }
type Mode = SettlementSettings['mode']; type Surplus = SettlementSettings['surplus']

/** PB.07. Valen till vänster och en faktura till höger som räknas om direkt. Exemplet sparas aldrig. */
export default function SettlementForm({ companyId, settings, today, price, canWrite }: { companyId: string; settings: SettlementSettings; today: string; price: ExamplePrice; canWrite: boolean }) {
  const [mode, setMode] = useState<Mode>(settings.mode), [surplus, setSurplus] = useState<Surplus>(settings.surplus), [heading, setHeading] = useState(settings.invoiceHeading ?? '')
  const payOut = mode === 'pay_out' || surplus === 'pay_out'
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <SettingsForm action={saveSettlementSettingsAction} companyId={companyId} button="Spara valen" canWrite={canWrite}>
        <fieldset disabled={!canWrite} className="grid gap-4">
          <fieldset className="grid gap-2"><legend className={label}>Hur får kunden sin ersättning?</legend>
            <label className={card}><input type="radio" name="mode" value="deduct" checked={mode === 'deduct'} onChange={() => setMode('deduct')} /><span><strong>Dra av på elfakturan (förvalt)</strong><br />Kunden får en enda faktura. Ersättningen står som en rad med minus och kunden betalar resten.</span></label>
            <label className={card}><input type="radio" name="mode" value="pay_out" checked={mode === 'pay_out'} onChange={() => setMode('pay_out')} /><span><strong>Betala ut hela ersättningen</strong><br />Kunden betalar hela elfakturan. Ni betalar ut ersättningen för sig.</span></label>
          </fieldset>
          {mode === 'deduct' ? (
            <fieldset className="grid gap-2"><legend className={label}>Om ersättningen är större än elfakturan</legend>
              <label className={card}><input type="radio" name="surplus" value="next_invoice" checked={surplus === 'next_invoice'} onChange={() => setSurplus('next_invoice')} /><span><strong>Spara till nästa faktura (förvalt)</strong><br />Resten dras av nästa gång. Det som är kvar när kunden slutar betalas ut efter att ni godkänt det.</span></label>
              <label className={card}><input type="radio" name="surplus" value="pay_out" checked={surplus === 'pay_out'} onChange={() => setSurplus('pay_out')} /><span><strong>Betala ut överskottet</strong><br />Resten betalas ut när den når ert minsta belopp.</span></label>
            </fieldset>
          ) : null}
          {payOut ? (
            <fieldset className="grid gap-3 rounded-2xl border border-slate-200 p-4"><legend className="px-1 text-xs font-bold text-slate-700">Utbetalning</legend>
              <p className="text-sm text-slate-700">Systemet flyttar aldrig pengar. Ni får en lista, godkänner den och betalar i er egen bank.</p>
              <label className="grid gap-1"><span className={label}>Minsta belopp att betala ut, kronor</span><input name="minimum_payout" inputMode="decimal" required defaultValue={settings.minimumPayoutOre === null ? '' : kronorFromOre(settings.minimumPayoutOre)} className={field} /></label>
              <label className="grid gap-1"><span className={label}>Dag i månaden då ni betalar ut (1–28)</span><input name="payout_day" type="number" min={1} max={28} required defaultValue={settings.payoutDay ?? ''} className={field} /></label>
              <label className="grid gap-1"><span className={label}>Hur kontrollerar ni att kontot är kundens?</span><textarea name="account_verification" rows={2} required defaultValue={settings.accountVerification ?? ''} className={field} /></label>
            </fieldset>
          ) : null}
          <label className="grid gap-1"><span className={label}>Rubrik på fakturan (tom = Produktion)</span><input name="invoice_heading" maxLength={60} value={heading} onChange={event => setHeading(event.target.value)} className={field} /></label>
          <label className="grid gap-1"><span className={label}>Gäller från</span><input type="date" name="valid_from" required min={today} defaultValue={today} className={field} /></label>
        </fieldset>
      </SettingsForm>
      <InvoiceExample mode={mode} surplus={mode === 'pay_out' ? 'pay_out' : surplus} heading={heading} price={price} />
    </div>
  )
}

const number = (value: string) => Number(value.replace(',', '.'))
export function InvoiceExample({ mode, surplus, heading, price }: { mode: Mode; surplus: Surplus; heading: string; price: ExamplePrice }) {
  const [values, setValues] = useState({ kwh: '300', electricity: '900', price: price.priceOrePerKwh, direction: number(price.adjustmentOrePerKwh) < 0 ? 'deduction' : 'surcharge',
    adjustment: price.adjustmentOrePerKwh.replace(/^-/, ''), fee: price.monthlyFeeSekExVat, vat: 'exempt' })
  const set = (key: keyof typeof values) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues(old => ({ ...old, [key]: event.target.value }))
  const spotOnly = price.negativePrice === 'pay_negative_spot_only'
  const [accepted, setAccepted] = useState(false)
  const example = workedExample({ kwh: values.kwh, priceOrePerKwh: values.price, adjustmentOrePerKwh: `${values.direction === 'deduction' && number(values.adjustment) > 0 ? '-' : ''}${values.adjustment}`,
    monthlyFeeSekExVat: values.fee, feeVatPercent: price.feeVatPercent, taxable: values.vat === 'taxable', electricitySek: values.electricity, mode, surplus, invoiceHeading: heading.trim() || null, negativePrice: price.negativePrice, spotPaymentAccepted: spotOnly && accepted })
  const input = (key: 'kwh' | 'electricity' | 'price' | 'adjustment' | 'fee', title: string) => <label className="grid gap-1"><span className={label}>{title}</span><input inputMode="decimal" value={values[key]} onChange={set(key)} className={field} /></label>
  return (
    <section aria-label="Räkneexempel" className="grid content-start gap-4 rounded-3xl bg-slate-50 p-5">
      <h3 className="text-base font-black text-slate-950">Så blir kundens faktura</h3>
      <p className="text-sm text-slate-700">Ändra siffrorna och se vad som händer. Exemplet sparas inte.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {input('kwh', 'Kunden producerar, kWh')}
        {input('electricity', 'Kundens elfaktura, kronor med moms')}
        {input('price', spotOnly ? 'Spotpris under en kvart, öre per kWh' : price.quarterHour ? 'Genomsnittligt elpris, öre per kWh' : 'Ert pris, öre per kWh')}
        {spotOnly ? <>
          <p>Avdrag högst 2 öre/kWh exklusive moms vid positivt pris. Ingen månadsavgift. All produktion i exemplet sker under en kvart.</p>
          <label><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)} /> Visa exemplet som om kunden godkänt betalning vid negativt spotpris. Annars gäller lägst 0 öre.</label>
        </> : <>
        <label className="grid gap-1"><span className={label}>Påslag eller avdrag</span><select value={values.direction} onChange={set('direction')} className={field}><option value="deduction">Avdrag från kunden</option><option value="surcharge">Påslag till kunden</option></select></label>
        {input('adjustment', 'Storlek, öre per kWh')}
        {input('fee', 'Er månadsavgift, kronor utan moms')}
        </>}
        <label className="grid gap-1"><span className={label}>Kundens moms</span><select value={values.vat} onChange={set('vat')} className={field}><option value="exempt">Undantagen från moms</option><option value="taxable">Momspliktig</option></select></label>
      </div>
      {!example ? <p role="status" className="text-sm text-amber-900">Fyll i alla fält med siffror för att se exemplet.</p> : (
        <div aria-live="polite" className="rounded-2xl border border-slate-200 bg-white p-4 text-sm">
          <table className="w-full"><tbody>
            <tr><td className="py-1">El och avgifter</td><td className="whitespace-nowrap text-right">{kronorFromOre(example.electricityOre)} kr</td></tr>
            <tr><th colSpan={2} className="pt-3 text-left">{example.summary.heading}</th></tr>
            {example.summary.lines.map((line, index) => <tr key={index}><td className="py-1">{line.description}</td><td className="whitespace-nowrap text-right">{line.amount_inc_vat.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kr</td></tr>)}
          </tbody></table>
          <p className="mt-3 border-t pt-3 font-bold">{example.summary.toPayText}</p>
          {BigInt(example.surplusOre) > BigInt(0) ? <p className="mt-2">{surplus === 'pay_out' ? `${kronorFromOre(example.surplusOre)} kr betalas ut till kunden när beloppet når ert minsta belopp och ni har godkänt det.` : `${kronorFromOre(example.surplusOre)} kr sparas och dras av på nästa faktura.`}</p> : null}
          <p className="mt-2 text-slate-600">Kunden får alltid en full faktura, även när det inte finns något att betala.{number(values.fee) > 0 && !price.feeVatConfirmed ? ' Exemplet räknar med 25 procent moms på avgiften. Den riktiga momsen måste bekräftas nedan.' : ''}</p>
        </div>
      )}
    </section>
  )
}
