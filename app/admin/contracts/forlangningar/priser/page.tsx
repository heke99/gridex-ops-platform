import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { requireAdminPageKeyAccess, requireCompanyScopedAdminAccess } from '@/lib/admin/guards'
import { isContractRenewalSettingsOwner } from '@/lib/contract-renewals/db'
import { swedishLongDate } from '@/lib/contract-renewals/facts'
import {
  lockedRenewalPrice,
  RENEWAL_PRICE_BLOCKED_LABELS,
  RENEWAL_PRICE_DECIDED_BY_LABELS,
  RENEWAL_PRICE_STATUS_LABELS,
  type RenewalPriceWorkRow,
} from '@/lib/contract-renewals/renewalPrice'
import { listFixedPriceProducts, listRenewalPriceWork, readRenewalPriceSettings, type FixedPriceProduct } from '@/lib/contract-renewals/renewalPriceDb'
import { lastBindingDay } from '@/lib/customer-contracts/contractDocumentTerms'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'
import { chooseRenewalPriceAction, updateRenewalPriceSettingsAction } from './actions'

// QB23 renewal pricing (owner decision 2026-12-20): an expired fixed price must not continue.
// Before a renewing fixed-price contract's binding ends the company chooses (a) new prices or
// (b) its fixed-price product for the contract's elområde. Without a choice the default applies
// on the lock day; without a default the contract is blocked and billing after the binding end
// is held. The customer notice states the locked price and must be sent 60 days before the
// binding end at the latest: after that day no price can be chosen or locked.

export const dynamic = 'force-dynamic'

const CHOICE_PERMISSION = { allOf: ['contracts.read', 'pricing.write'] }
const input = 'mt-1 block w-full rounded border border-slate-400 p-2'
const button = 'rounded bg-slate-900 px-3 py-1.5 text-sm text-white'

type SearchParams = { company?: string; status?: string; message?: string }

function contractLabel(row: RenewalPriceWorkRow): string {
  const number = row.contract_number ?? row.customer_contract_reference
  return `${row.contract_name ?? 'Elavtal'}${number ? ` (${number})` : ''}`
}

function statusText(row: RenewalPriceWorkRow, today: string): string {
  if (!row.decision_status) return today >= row.reminder_on ? 'Bolaget påminns i dag' : 'Inte påmint ännu'
  const label = RENEWAL_PRICE_STATUS_LABELS[row.decision_status]
  return row.decision_status === 'blocked' && row.blocked_reason && !choiceRefusal(row) ? `${label}: ${RENEWAL_PRICE_BLOCKED_LABELS[row.blocked_reason]}` : label
}

/** Why no price can be chosen today, in plain Swedish; null when a choice is possible. */
function choiceRefusal(row: RenewalPriceWorkRow): string | null {
  if (!row.notice_block || row.decision_status === 'locked' || row.decision_status === 'cancelled') return null
  return `Det går inte att välja pris: ${RENEWAL_PRICE_BLOCKED_LABELS[row.notice_block]}. Faktureringen från ${swedishLongDate(row.effective_on)} hålls för granskning.`
}

/** What a locked price still waits for: the customer notice that states it. */
function lockedNoticeText(row: RenewalPriceWorkRow, today: string): string | null {
  if (row.decision_status !== 'locked') return null
  if (row.notice_stated) return `Kunden har fått besked om priset${row.notice_sent_on ? ` ${swedishLongDate(row.notice_sent_on)}` : ''}.`
  return today <= row.last_choice_on && row.notice_status !== 'sent'
    ? `Kunden har inte fått besked om priset ännu. Beskedet måste skickas senast ${swedishLongDate(row.last_choice_on)}, annars hålls faktureringen från ${swedishLongDate(row.effective_on)}.`
    : `Kunden har inte fått besked om priset i tid (senast ${swedishLongDate(row.last_choice_on)}). Det nya priset faktureras inte; perioden från ${swedishLongDate(row.effective_on)} hålls för granskning.`
}

function priceText(row: RenewalPriceWorkRow): string | null {
  if (!row.choice) return null
  const price = lockedRenewalPrice({ status: 'locked', choice: row.choice, product_name: row.product_name,
    fixed_price_ore_per_kwh: row.fixed_price_ore_per_kwh, monthly_fee_sek: row.monthly_fee_sek })
  return price ? `${price.priceText} (exkl. moms)` : null
}

function ChoiceForm({ row, companyId, products }: { row: RenewalPriceWorkRow; companyId: string; products: FixedPriceProduct[] }) {
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-emerald-800">{row.choice ? 'Ändra val' : 'Välj pris'}</summary>
      <div className="mt-2 grid gap-3 lg:grid-cols-2">
        <form action={chooseRenewalPriceAction} className="space-y-1 rounded border border-slate-200 p-2">
          <input type="hidden" name="company_id" value={companyId} />
          <input type="hidden" name="contract_id" value={row.contract_id} />
          <input type="hidden" name="effective_on" value={row.effective_on} />
          <input type="hidden" name="choice" value="new_prices" />
          <p className="font-medium">(a) Nya priser från {swedishLongDate(row.effective_on)}</p>
          <label className="block">Fast elpris, öre/kWh exkl. moms
            <input required inputMode="decimal" name="fixed_price_ore_per_kwh" className={input} placeholder="Till exempel 89,5" /></label>
          <label className="block">Månadsavgift, kr/mån exkl. moms (valfri)
            <input inputMode="decimal" name="monthly_fee_sek" className={input} /></label>
          <p className="text-slate-600">Lämnas fältet tomt blir månadsavgiften 0 kr från {swedishLongDate(row.effective_on)}.</p>
          <button type="submit" className={button}>Spara nya priser</button>
        </form>
        <form action={chooseRenewalPriceAction} className="space-y-1 rounded border border-slate-200 p-2">
          <input type="hidden" name="company_id" value={companyId} />
          <input type="hidden" name="contract_id" value={row.contract_id} />
          <input type="hidden" name="effective_on" value={row.effective_on} />
          <input type="hidden" name="choice" value="area_product" />
          <p className="font-medium">(b) Bolagets fastprisprodukt för {row.price_area ?? 'elområdet'}</p>
          <label className="block">Produkt
            <select name="price_option_id" className={input} defaultValue={row.preferred_option_id ?? ''}>
              <option value="">Standard för elområdet</option>
              {products.map((product) => <option key={product.id} value={product.id}>{product.name}{product.isDefault ? ' (standard)' : ''}</option>)}
            </select>
          </label>
          <p className="text-slate-600">Bolagets aktuella pris för elområdet {row.price_area ?? '(okänt)'} på {swedishLongDate(row.effective_on)} används.</p>
          <p className="font-medium text-amber-900">Produktens månadsavgift följer inte med: månadsavgiften blir 0 kr från {swedishLongDate(row.effective_on)}. Välj (a) om avtalet ska ha en månadsavgift.</p>
          <button type="submit" className={button}>Välj produkten</button>
        </form>
      </div>
    </details>
  )
}

export default async function ContractRenewalPricesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams
  const access = await requireAdminPageKeyAccess('contracts.catalog')
  const companyId = typeof params.company === 'string' && isUuid(params.company) ? params.company : access.companyId
  if (companyId) await requireCompanyScopedAdminAccess(companyId)
  const today = currentStockholmCalendarDate()
  const message = params.message && (
    <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>{params.message}</p>
  )
  if (!companyId) {
    return (
      <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <AdminHeader title="Priser efter bindningstiden" />
        {message}
        <p>Välj ett bolag först.</p>
      </main>
    )
  }

  const [rows, products, settings, canChoose, isOwner] = await Promise.all([
    listRenewalPriceWork({ today, limit: 500, companyId, includeSettled: true }),
    listFixedPriceProducts(companyId),
    readRenewalPriceSettings(companyId),
    canPresentCompanyOperationalAction(CHOICE_PERMISSION, companyId),
    isContractRenewalSettingsOwner(companyId, access.userId),
  ])
  const defaultProduct = products.find((product) => product.id === settings.priceOptionId)

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Priser efter bindningstiden" subtitle="Ett fast pris får inte fortsätta efter bindningstiden. Välj nya priser eller bolagets fastprisprodukt för elområdet innan kunden informeras." />
      {message}
      <p className="text-sm"><Link href={`/admin/contracts/forlangningar?company=${companyId}`} className="underline">Tillbaka till Förlängningar</Link></p>

      {rows.length === 0 ? <p className="text-sm text-slate-700">Inga avtal med fast pris behöver ett pris efter bindningstiden just nu.</p> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-300 text-xs uppercase text-slate-600">
              <tr><th className="p-2">Kund och avtal</th><th className="p-2">Bindningstiden slutar</th><th className="p-2">Välj senast</th><th className="p-2">Pris efter bindningstiden</th></tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const price = priceText(row)
                const refusal = choiceRefusal(row)
                const noticeText = lockedNoticeText(row, today)
                const editable = canChoose && !refusal && row.decision_status !== 'locked' && row.decision_status !== 'cancelled'
                return (
                  <tr key={`${row.contract_id}:${row.effective_on}`} className="border-b border-slate-200 align-top">
                    <td className="p-2">
                      <Link href={`/admin/customers/${row.customer_id}`} className="font-medium underline-offset-2 hover:underline">{row.customer_name ?? 'Kund utan namn'}</Link>
                      <div>{contractLabel(row)}</div>
                      <div className="text-slate-600">Elområde {row.price_area ?? 'okänt'}</div>
                    </td>
                    <td className="p-2">{swedishLongDate(lastBindingDay(row.effective_on) ?? row.effective_on)}<div className="text-slate-600">Nytt pris gäller från {swedishLongDate(row.effective_on)}</div></td>
                    <td className="p-2">{swedishLongDate(row.choice_due_by)}<div className="text-slate-600">Standard används {swedishLongDate(row.lock_on)}</div><div className="text-slate-600">Sista dag att välja: {swedishLongDate(row.last_choice_on)}</div></td>
                    <td className="p-2">
                      <div className="font-medium">{statusText(row, today)}</div>
                      {refusal && <div className="text-red-800">{refusal}</div>}
                      {price && <div>{row.decision_status === 'blocked' ? 'Gäller inte: ' : ''}{price}</div>}
                      {price && Number(row.monthly_fee_sek ?? 0) === 0 && <div className="text-amber-900">Månadsavgiften blir 0 kr.</div>}
                      {noticeText && <div className="text-slate-700">{noticeText}</div>}
                      {row.decided_by && <div className="text-slate-600">{RENEWAL_PRICE_DECIDED_BY_LABELS[row.decided_by]}</div>}
                      {editable && <ChoiceForm row={row} companyId={companyId} products={products} />}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <section id="standard" className="space-y-3 rounded border border-slate-200 p-4">
        <h2 className="text-lg font-semibold">Standard om bolaget inte väljer</h2>
        <p className="text-sm text-slate-700">Utan val används produkten nedan. Är ingen vald används bolagets enda aktiva fastprisprodukt för avtalets elområde (eller den som är markerad som standard). Finns ingen blockeras avtalet: en uppgift skapas och faktureringen efter bindningstidens slut hålls. Kunden måste få besked om priset senast 60 dagar före bindningstidens slut; efter den dagen kan inget nytt pris väljas eller låsas.</p>
        <p className="text-sm font-medium text-amber-900">Med standardprodukten blir månadsavgiften 0 kr efter bindningstiden, även om produkten eller avtalet har en månadsavgift i dag. Välj nya priser för avtalet om det ska ha en månadsavgift.</p>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <dt className="text-slate-600">Standardprodukt</dt><dd>{defaultProduct?.name ?? (settings.priceOptionId ? 'Produkten är inte längre aktiv' : 'Ingen vald')}</dd>
          <dt className="text-slate-600">Bolaget påminns</dt><dd>{settings.choiceLeadDays} dagar före kundbeskedet</dd>
        </dl>
        {!isOwner ? <p className="text-sm text-slate-700">Standardvalet ändras av bolagets ägare.</p> : (
          <form action={updateRenewalPriceSettingsAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="company_id" value={companyId} />
            <label className="text-sm">Standardprodukt
              <select name="renewal_price_option_id" className={input} defaultValue={settings.priceOptionId ?? ''}>
                <option value="">Ingen (bolagets fastprisprodukt för elområdet)</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select>
            </label>
            <label className="text-sm">Dagar före kundbeskedet som bolaget påminns (14–60)
              <input required type="number" min={14} max={60} name="renewal_choice_lead_days" defaultValue={settings.choiceLeadDays} className={input} /></label>
            <div className="sm:col-span-2"><button type="submit" className={button}>Spara standardval</button></div>
          </form>
        )}
      </section>
    </main>
  )
}
