import Link from 'next/link'
import { swedishLongDate } from '@/lib/contract-renewals/facts'
import type { TermsChangeAmounts, TermsChangePriceRow } from '@/lib/contract-renewals/termsChangePrice'
import { databaseRefusal } from '@/lib/errors/databaseRefusals'
import { applyTermsChangePricesAction, planTermsChangePriceAction } from './actions'

const input = 'mt-1 block w-full rounded border border-slate-400 p-2'
const APPROVE_FORM = 'godkann-priser'
const PARTS = [
  ['fixed_price_ore_per_kwh', 'Fast elpris, öre/kWh'],
  ['spot_markup_ore_per_kwh', 'Påslag, öre/kWh'],
  ['monthly_fee_sek', 'Månadsavgift, kr/mån'],
] as const

const amount = (value: number) => new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 4 }).format(value)

function amountsText(amounts: TermsChangeAmounts): string {
  return PARTS.flatMap(([key, label]) => amounts[key] === null ? [] : [`${label}: ${amount(amounts[key])}`]).join('. ')
}

function StatusText({ row }: { row: TermsChangePriceRow }) {
  const day = swedishLongDate(row.effective_on)
  if (row.state === 'applied') return <p>Nytt pris gäller från {swedishLongDate(row.valid_from ?? row.effective_on)}.</p>
  if (row.state === 'blocked') {
    const refusal = databaseRefusal({ message: row.problem ?? '' })
    return (
      <p className="text-red-800">
        Kan inte läggas in. {refusal?.message ?? 'Det tidigare priset fortsätter. Kontrollera avtalet på kundkortet.'}
        {refusal?.link && refusal.link.href !== '/admin/contracts/villkorsandring' && <> <Link href={refusal.link.href} className="underline">{refusal.link.label}</Link></>}
      </p>
    )
  }
  if (row.state === 'price_missing') return <p>Inget nytt pris är angivet. Det tidigare priset gäller. Ändrar meddelandet något annat än priset behöver du inte göra mer här.</p>
  if (row.state === 'waiting') return <p>Väntar till {day}. Det tidigare priset gäller tills dess och tills priset är godkänt.</p>
  return <p className="font-medium text-amber-900">Klart att godkänna. Det tidigare priset gäller tills du godkänner.</p>
}

/** One row per registered notice: what applies now, what remains, and the approval when the day has come. */
export function TermsChangePrices({ rows, companyId, canWrite }: { rows: TermsChangePriceRow[]; companyId: string; canWrite: boolean }) {
  const ready = rows.some((row) => row.state === 'ready')
  return (
    <section className="space-y-3" aria-labelledby="nytt-pris">
      <h2 id="nytt-pris" className="text-lg font-semibold">Nytt pris per avtal</h2>
      <p className="text-sm text-slate-700">Ange det pris som stod i meddelandet. När dagen har kommit godkänner du det, och då faktureras det nya priset. Utan godkännande fortsätter det tidigare priset. Belopp anges exklusive moms.</p>
      {rows.length === 0 ? <p className="text-sm">Inga meddelanden är registrerade.</p> : (
        <ul className="space-y-3">
          {rows.map((row) => {
            const parts = PARTS.filter(([key]) => row.rights?.[key] === true && row.current && row.current[key] !== null)
            return (
              <li key={row.notice_id} className="space-y-1 rounded border border-slate-300 p-3 text-sm">
                <p className="font-medium">
                  <Link href={`/admin/customers/${row.customer_id}`} className="underline">{row.contract_name ?? 'Elavtal'}{row.contract_number ? ` (${row.contract_number})` : ''}</Link>
                </p>
                <p>Meddelandet skickades {swedishLongDate(row.sent_on)} och gäller från {swedishLongDate(row.effective_on)}.</p>
                {row.current && row.state !== 'applied' && <p>Pris i dag: {amountsText(row.current)}.</p>}
                {row.planned && <p>{row.state === 'applied' ? 'Nytt pris' : 'Angivet nytt pris'}: {amountsText(row.planned)}.</p>}
                <StatusText row={row} />
                {canWrite && row.state === 'ready' && (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" form={APPROVE_FORM} name="notice_id" value={row.notice_id} className="mt-1" />
                    Godkänn det nya priset för avtalet
                  </label>
                )}
                {canWrite && ['price_missing', 'waiting', 'ready'].includes(row.state) && (
                  <details>
                    <summary className="cursor-pointer text-emerald-800">{row.planned ? 'Rätta priset' : 'Ange nytt pris'}</summary>
                    <form action={planTermsChangePriceAction} className="mt-2 grid gap-3 sm:grid-cols-3">
                      <input type="hidden" name="company_id" value={companyId} />
                      <input type="hidden" name="notice_id" value={row.notice_id} />
                      {parts.map(([key, label]) => (
                        <label key={key}>{label} exkl. moms
                          <input name={key} inputMode="decimal" defaultValue={row.planned?.[key] == null ? '' : String(row.planned[key]).replace('.', ',')} className={input} />
                        </label>
                      ))}
                      <p className="text-slate-600 sm:col-span-3">Lämna fältet tomt för det som inte ändras. Bara prisdelar som det signerade avtalet låter bolaget ändra visas.</p>
                      <label className="flex items-start gap-2 sm:col-span-3">
                        <input type="checkbox" name="price_in_notice" value="yes" required className="mt-1" />
                        Priset är detsamma som i meddelandet till kunden.
                      </label>
                      <div className="sm:col-span-3"><button type="submit" className="rounded bg-slate-900 px-3 py-1.5 text-white">Spara nytt pris</button></div>
                    </form>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {canWrite && ready && (
        <form id={APPROVE_FORM} action={applyTermsChangePricesAction}>
          <input type="hidden" name="company_id" value={companyId} />
          <button type="submit" className="rounded bg-slate-900 px-4 py-2 text-white">Godkänn valda priser</button>
        </form>
      )}
    </section>
  )
}
