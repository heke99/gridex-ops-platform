const field = 'w-full rounded-2xl border border-slate-300 px-4 py-3 text-sm', label = 'text-xs font-bold text-slate-700'

function Text({ name, title, value }: { name: string; title: string; value: string }) {
  return <label className="grid gap-1"><span className={label}>{title}</span><input name={`price_${name}`} defaultValue={value} className={field} /></label>
}

/** PB.06. Nothing is filled in for the company, apart from the two standards in the rule. */
export default function PriceModelFields({ current, receiptTerms = false }: { current: Record<string, unknown> | null; receiptTerms?: boolean }) {
  const saved = (key: string) => (typeof current?.[key] === 'string' ? current[key] : '')
  const adjustment = saved('adjustmentOrePerKwh')
  const legacyReceipt = receiptTerms && saved('negativePrice') === 'pay_negative'
  return (
    <fieldset className="grid gap-4 rounded-2xl border border-slate-200 p-4 md:grid-cols-2">
      <legend className="px-1 text-xs font-bold text-slate-700">Prismodell: {current ? 'ifylld' : 'måste fyllas i'}</legend>
      <label className="grid gap-1"><span className={label}>Typ av pris</span>
        <select name="price_kind" defaultValue={saved('kind')} className={field}><option value="">Välj</option><option value="fixed">Fast pris</option><option value="quarter_hour">Kvartspris</option></select></label>
      <Text name="name" title="Modellens namn" value={saved('name')} />
      <Text name="fixed" title="Fast pris, öre per kWh exklusive moms" value={saved('fixedOrePerKwh')} />
      <label className="grid gap-1"><span className={label}>Påslag eller avdrag på priset</span>
        <select name="price_adjustment_direction" defaultValue={!adjustment ? '' : Number(adjustment) === 0 ? 'none' : Number(adjustment) < 0 ? 'deduction' : 'surcharge'} className={field}>
          <option value="">Välj</option><option value="none">Inget</option><option value="deduction">Avdrag från kunden (kunden får mindre)</option><option value="surcharge">Påslag till kunden (kunden får mer)</option></select></label>
      <Text name="adjustment" title="Påslagets eller avdragets storlek, öre per kWh. Skriv utan plus eller minus" value={adjustment.replace(/^-/, '')} />
      <Text name="monthly_fee" title="Månadsavgift, kronor exklusive moms. Skriv 0 om ingen" value={saved('monthlyFeeSekExVat')} />
      <label className="grid gap-1"><span className={label}>Månadsavgift för del av månad</span>
        <select name="price_partial_month" defaultValue={saved('monthlyFeePartialMonth')} className={field}><option value="">Välj om det finns en avgift</option><option value="full">Hela avgiften</option><option value="per_day">Per dag</option></select></label>
      <label className="grid gap-1"><span className={label}>Vid negativt pris</span>
        <select name="price_negative" required={legacyReceipt} defaultValue={legacyReceipt ? '' : saved('negativePrice') || 'floor_zero'} className={field}>
          {legacyReceipt && <option value="" disabled>Välj nytt villkor för negativt pris</option>}
          <option value="floor_zero">Priset räknas aldrig under 0 öre</option>
          {!receiptTerms && <option value="pay_negative">Kunden betalar om priset efter justering är negativt</option>}
          {receiptTerms && <option value="pay_negative_spot_only">Endast negativt spotpris efter kundens godkännande</option>}</select>
        {receiptTerms && <span className="text-sm">Det sista valet kräver kvartspris med 2 öre i avdrag per kWh exklusive moms och 0 kr i månadsavgift. Avdraget kan aldrig ge skuld. Vid negativt spotpris betalar kunden bara den negativa delen, utan avdrag, om kunden godkänt det. Annars gäller lägst 0 öre.</span>}</label>
      <Text name="approval" title="Godkänt av på ekonomi (krävs om kunden betalar)" value={saved('accountingApproval')} />
      <label className="flex items-center gap-2 text-sm md:col-span-2"><input type="checkbox" name="price_shared" value="yes" defaultChecked={current?.sharedUnusedCompensated === true} /> Delad el som mottagaren inte kunde använda ersätts</label>
    </fieldset>
  )
}
