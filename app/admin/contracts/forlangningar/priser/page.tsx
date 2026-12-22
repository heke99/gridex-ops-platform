import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { requireAdminPageKeyAccess, requireCompanyScopedAdminAccess } from '@/lib/admin/guards'
import { isContractRenewalSettingsOwner } from '@/lib/contract-renewals/db'
import { swedishLongDate } from '@/lib/contract-renewals/facts'
import { RENEWAL_NOTICE_RULE } from '@/lib/contract-renewals/noticeDeadline'
import { requirePageCompany } from '@/lib/contract-renewals/pageCompany'
import {
  lockedRenewalPrice,
  RENEWAL_PRICE_BLOCKED_LABELS,
  RENEWAL_PRICE_DECIDED_BY_LABELS,
  RENEWAL_PRICE_STATUS_LABELS,
  type RenewalPriceWorkRow,
} from '@/lib/contract-renewals/renewalPrice'
import { listRenewalPriceWork, listRenewalProducts, readRenewalPriceSettings, type FixedPriceProduct } from '@/lib/contract-renewals/renewalPriceDb'
import { lastBindingDay } from '@/lib/customer-contracts/contractDocumentTerms'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { chooseRenewalPriceAction, updateRenewalPriceSettingsAction } from './actions'

// QB23 renewal pricing (owner decision 2026-12-20): an expired fixed price must not continue.
// Before a renewing fixed-price contract's binding ends the company chooses (a) new prices or
// (b) its fixed-price product for the contract's elområde, or (c) the variable monthly price when
// the contract the customer signed allows it (F2), always with the reason the customer reads.
// Without a choice the default applies on the lock day. The customer notice states the locked
// price and must be sent in time (noticeDeadline.ts): after that day no price can be chosen or
// locked. Then the old price continues if the signed text says so; otherwise billing is held.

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

function withoutNoticeText(row: RenewalPriceWorkRow): string {
  return `Det tidigare priset fortsätter från ${swedishLongDate(row.effective_on)} om avtalet kunden signerade säger det; annars hålls faktureringen för granskning.`
}

function continuedText(row: RenewalPriceWorkRow): string {
  return `Kunden fick inte besked i tid. Det tidigare priset fortsätter därför från ${swedishLongDate(row.effective_on)}, enligt avtalet.`
}

/** Why no price can be chosen today, in plain Swedish; null when a choice is possible. */
function choiceRefusal(row: RenewalPriceWorkRow): string | null {
  if (!row.notice_block || row.decision_status === 'locked' || row.decision_status === 'cancelled') return null
  return `Det går inte att välja pris: ${RENEWAL_PRICE_BLOCKED_LABELS[row.notice_block]}. ${row.continued_snapshot_id ? continuedText(row) : withoutNoticeText(row)}`
}

/** What a locked price still waits for: the customer notice that states it. */
function lockedNoticeText(row: RenewalPriceWorkRow, today: string): string | null {
  if (row.decision_status !== 'locked') return null
  if (row.continued_snapshot_id) return continuedText(row)
  if (row.notice_stated) return `Kunden har fått besked om priset${row.notice_sent_on ? ` ${swedishLongDate(row.notice_sent_on)}` : ''}.`
  return today <= row.last_choice_on && row.notice_status !== 'sent'
    ? `Kunden har inte fått besked om priset ännu. Beskedet måste skickas senast ${swedishLongDate(row.last_choice_on)}, annars gäller det inte. ${withoutNoticeText(row)}`
    : `Kunden har inte fått besked om priset i tid (senast ${swedishLongDate(row.last_choice_on)}). Det nya priset faktureras inte. ${withoutNoticeText(row)}`
}

function priceText(row: RenewalPriceWorkRow): string | null {
  if (!row.choice) return null
  const price = lockedRenewalPrice({ status: 'locked', choice: row.choice, product_name: row.product_name,
    fixed_price_ore_per_kwh: row.fixed_price_ore_per_kwh, monthly_fee_sek: row.monthly_fee_sek,
    price_area: row.price_area, mixed_share_terms: row.mixed_share_terms, spot_markup_ore_per_kwh: row.spot_markup_ore_per_kwh, variable_terms: row.variable_terms })
  return price ? `${price.priceText} (exkl. moms)` : null
}

/** The reason is the company's own words; nothing is filled in for it. */
function ReasonField({ row }: { row: RenewalPriceWorkRow }) {
  return (
    <label className="block">Skäl till det nya priset (visas för kunden)
      <textarea required name="price_change_reason" minLength={10} maxLength={500} defaultValue={row.price_change_reason ?? ''} className={input} /></label>
  )
}

function ChoiceForm({ row, companyId, products, variableProducts }: {
  row: RenewalPriceWorkRow; companyId: string; products: FixedPriceProduct[]; variableProducts: FixedPriceProduct[]
}) {
  const mixed = row.contract_type === 'mixed'
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-emerald-800">{row.choice ? 'Ändra val' : 'Välj pris'}</summary>
      <div className="mt-2 grid gap-3 lg:grid-cols-3">
        <form action={chooseRenewalPriceAction} className="space-y-1 rounded border border-slate-200 p-2">
          <input type="hidden" name="company_id" value={companyId} />
          <input type="hidden" name="contract_id" value={row.contract_id} />
          <input type="hidden" name="effective_on" value={row.effective_on} />
          <input type="hidden" name="choice" value="new_prices" />
          <p className="font-medium">(a) {mixed ? 'Nytt fast pris för den fasta andelen' : 'Nya priser'} från {swedishLongDate(row.effective_on)}</p>
          <label className="block">Fast elpris, öre/kWh exkl. moms
            <input required inputMode="decimal" name="fixed_price_ore_per_kwh" className={input} placeholder="Till exempel 89,5" /></label>
          {mixed ? <p className="text-slate-600">Andelarna, påslaget och månadsavgiften ändras inte.</p> : <>
            <label className="block">Månadsavgift, kr/mån exkl. moms (valfri)
              <input inputMode="decimal" name="monthly_fee_sek" className={input} /></label>
            <p className="text-slate-600">Lämnas fältet tomt blir månadsavgiften 0 kr från {swedishLongDate(row.effective_on)}.</p>
          </>}
          <ReasonField row={row} />
          <button type="submit" className={button}>Spara nya priser</button>
        </form>
        {mixed ? (
          <p className="rounded border border-slate-200 p-2 text-slate-700">(b) Bolagets fastprisprodukt används inte för mixavtal, eftersom dess pris kan innehålla påslag som mixavtalet redan har.</p>
        ) : (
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
            <ReasonField row={row} />
            <button type="submit" className={button}>Välj produkten</button>
          </form>
        )}
        {row.variable_allowed ? (
          <form action={chooseRenewalPriceAction} className="space-y-1 rounded border border-slate-200 p-2">
            <input type="hidden" name="company_id" value={companyId} />
            <input type="hidden" name="contract_id" value={row.contract_id} />
            <input type="hidden" name="effective_on" value={row.effective_on} />
            <input type="hidden" name="choice" value="variable_monthly" />
            <p className="font-medium">(c) Rörligt månadspris {mixed ? 'för den fasta andelen ' : ''}i {row.price_area ?? 'elområdet'}</p>
            {!mixed && <label className="block">Produkt
              <select name="price_option_id" className={input} defaultValue="">
                <option value="">Standard för elområdet</option>
                {variableProducts.map((product) => <option key={product.id} value={product.id}>{product.name}{product.isDefault ? ' (standard)' : ''}</option>)}
              </select>
            </label>}
            <p className="text-slate-600">{mixed ? 'Även den fasta andelen får månadens medelspotpris. Andelarna, påslaget och månadsavgiften ändras inte.'
              : `Månadens medelspotpris plus produktens publicerade påslag och avgifter från ${swedishLongDate(row.effective_on)}.`} Kunden får ingen ny bindningstid eller startavgift.</p>
            <ReasonField row={row} />
            <button type="submit" className={button}>Välj rörligt månadspris</button>
          </form>
        ) : (
          <p className="rounded border border-slate-200 p-2 text-slate-700">(c) Rörligt månadspris går inte att välja: avtalet kunden signerade säger inte att priset kan bli rörligt efter bindningstiden.</p>
        )}
      </div>
    </details>
  )
}

export default async function ContractRenewalPricesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams
  const access = await requireAdminPageKeyAccess('contracts.catalog')
  const companyId = requirePageCompany(params.company, access)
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

  const [rows, products, variableProducts, settings, canChoose, isOwner] = await Promise.all([
    listRenewalPriceWork({ today, limit: 500, companyId, includeSettled: true }),
    listRenewalProducts(companyId, 'fixed'),
    listRenewalProducts(companyId, 'variable_monthly'),
    readRenewalPriceSettings(companyId),
    canPresentCompanyOperationalAction(CHOICE_PERMISSION, companyId),
    isContractRenewalSettingsOwner(companyId, access.userId),
  ])
  const variableDefault = settings.defaultKind === 'variable_monthly'
  const defaultId = variableDefault ? settings.variableOptionId : settings.priceOptionId
  const defaultProduct = (variableDefault ? variableProducts : products).find((product) => product.id === defaultId)

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Priser efter bindningstiden" subtitle="Välj nytt fast pris eller, om avtalet tillåter det, rörligt månadspris innan kunden informeras. Kunden får priset, skälet och rätten att säga upp avtalet i ett eget besked." />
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
                      {row.price_change_reason && <div className="text-slate-700">Skäl till kunden: {row.price_change_reason}</div>}
                      {price && !row.mixed_share_terms && Number(row.monthly_fee_sek ?? 0) === 0 && <div className="text-amber-900">Månadsavgiften blir 0 kr.</div>}
                      {noticeText && <div className="text-slate-700">{noticeText}</div>}
                      {row.decided_by && <div className="text-slate-600">{RENEWAL_PRICE_DECIDED_BY_LABELS[row.decided_by]}</div>}
                      {editable && <ChoiceForm row={row} companyId={companyId} products={products} variableProducts={variableProducts} />}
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
        <p className="text-sm text-slate-700">Väljer bolaget inget för ett avtal används standardvalet. Ett rörligt månadspris används bara när avtalet kunden signerade säger att priset kan bli rörligt efter bindningstiden; annars skapas en uppgift. Tim- och kvartspris väljs aldrig automatiskt. Är ingen produkt vald används bolagets enda aktiva produkt för avtalets elområde (eller den som är markerad som standard). I ett mixavtal gäller valet bara den fasta andelen; nytt fast pris anges då alltid per avtal.</p>
        <p className="text-sm text-slate-700">Kunden måste få besked om priset {RENEWAL_NOTICE_RULE}. Efter den dagen kan inget nytt pris väljas eller låsas.</p>
        <p className="text-sm font-medium text-amber-900">Med en fastprisprodukt som standard blir månadsavgiften 0 kr efter bindningstiden, även om produkten eller avtalet har en månadsavgift i dag. Välj nya priser för avtalet om det ska ha en månadsavgift. Rörligt månadspris får produktens månadsavgift.</p>
        {!settings.reason && <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">Skälet till det nya priset saknas. Standardvalet kan inte användas förrän bolagets ägare har angett det.</p>}
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <dt className="text-slate-600">Standard efter bindningstiden</dt><dd>{variableDefault ? 'Rörligt månadspris' : 'Nytt fast pris'}</dd>
          <dt className="text-slate-600">Standardprodukt</dt><dd>{defaultProduct?.name ?? (defaultId ? 'Produkten är inte längre aktiv' : 'Ingen vald')}</dd>
          <dt className="text-slate-600">Skäl till kunden</dt><dd>{settings.reason ?? 'Inte angivet'}</dd>
          <dt className="text-slate-600">Bolaget påminns</dt><dd>{settings.choiceLeadDays} dagar före kundbeskedet</dd>
        </dl>
        {!isOwner ? <p className="text-sm text-slate-700">Standardvalet ändras av bolagets ägare.</p> : (
          <form action={updateRenewalPriceSettingsAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="company_id" value={companyId} />
            <label className="text-sm sm:col-span-2">Avtal utan eget val får
              <select name="renewal_default_kind" className={input} defaultValue={settings.defaultKind}>
                <option value="fixed">Nytt fast pris</option>
                <option value="variable_monthly">Rörligt månadspris (om avtalet tillåter det)</option>
              </select>
            </label>
            <label className="text-sm">Produkt för nytt fast pris
              <select name="renewal_price_option_id" className={input} defaultValue={settings.priceOptionId ?? ''}>
                <option value="">Ingen vald (produkten för elområdet)</option>
                {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select>
            </label>
            <label className="text-sm">Produkt för rörligt månadspris
              <select name="renewal_variable_option_id" className={input} defaultValue={settings.variableOptionId ?? ''}>
                <option value="">Ingen vald (produkten för elområdet)</option>
                {variableProducts.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
              </select>
            </label>
            <label className="text-sm sm:col-span-2">Skäl till det nya priset (visas för kunden, 10–500 tecken, utan marknadsföring)
              <textarea required name="renewal_price_change_reason" minLength={10} maxLength={500} defaultValue={settings.reason ?? ''} className={input} /></label>
            <label className="text-sm">Dagar före kundbeskedet som bolaget påminns (14–60)
              <input required type="number" min={14} max={60} name="renewal_choice_lead_days" defaultValue={settings.choiceLeadDays} className={input} /></label>
            <div className="sm:col-span-2"><button type="submit" className={button}>Spara standardval</button></div>
          </form>
        )}
      </section>
    </main>
  )
}
