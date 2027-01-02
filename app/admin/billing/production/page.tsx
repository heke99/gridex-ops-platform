import { adminProblem } from '@/lib/admin/adminProblem'
import AdminHeader from '@/components/admin/AdminHeader'
import CompensationFields, { CompensationNotes } from '@/components/admin/production/company/CompensationFields'
import MonthReportSection from '@/components/admin/production/company/MonthReportSection'
import { pageFrom } from '@/components/admin/production/company/PageLinks'
import PayoutSection, { WithoutInvoiceSection } from '@/components/admin/production/company/PayoutSection'
import SelfBillingFields, { selfBillingFormClass } from '@/components/admin/production/company/SelfBillingFields'
import SettingsForm from '@/components/admin/production/company/SettingsForm'
import SettlementForm, { type ExamplePrice } from '@/components/admin/production/company/SettlementForm'
import SpecificationSection from '@/components/admin/production/company/SpecificationSection'
import TermsFields from '@/components/admin/production/company/TermsFields'
import { canPresentOperationalAction } from '@/lib/admin/actionPresentation'
import { requireAnyPermissionServer } from '@/lib/auth/requirePermissionServer'
import { readCompensationSettings, readProductionSettings, readSettlementHistory, readSettlementSettings, type CompensationSettings, type ProductionSettings, type TermKind } from '@/lib/production/companySettings'
import { customerDrafts } from '@/lib/production/customerTexts'
import { readMonthReport, readProductionRetention } from '@/lib/production/monthReport'
import { kronorFromOre } from '@/lib/production/oreText'
import { readPayoutOverview, readProductionWithoutInvoice } from '@/lib/production/payouts'
import { selfBillingRpc, type Configuration } from '@/lib/production/selfBilling'
import { readSpecifications } from '@/lib/production/specification'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { getCompanyById } from '@/lib/tenant/governance'
import { parseBillingMonth, previousStockholmBillingMonth, stockholmDateForInstant } from '@/lib/time/stockholm'
import { saveCompanyCompensationAction, saveCompanySelfBillingAction, saveCompanyTermsAction } from './actions'

export const dynamic = 'force-dynamic'

const card = 'space-y-4 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm', title = 'text-lg font-black text-slate-950'
const TERMS: ReadonlyArray<readonly [TermKind, string, string]> = [
  ['receipt_terms', 'Kunder utan eget produktionsavtal', 'Gäller när kunden köper el av er och ni tar emot kundens överskott.'],
  ['production_contract', 'Kunder med produktionsavtal', 'Gäller när kunden har tecknat ett avtal om sin produktion.'],
]
const unread = (what: string) => <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-900">{adminProblem('GX-BILLING-PRODUCTION-01', what + ' kunde inte läsas.')}</p>

/** Räkneexemplet börjar med bolagets egna pris. Utan sparat pris är siffrorna bara exempel, vilket sidan säger. */
function examplePrice(settings: ProductionSettings | null, compensation: CompensationSettings | null): ExamplePrice & { own: boolean } {
  const model = settings?.terms.receipt_terms?.price_model ?? settings?.terms.production_contract?.price_model ?? null
  const value = (key: string, fallback: string) => typeof model?.[key] === 'string' ? model[key] : fallback
  return { own: model !== null, priceOrePerKwh: value('fixedOrePerKwh', '100'), adjustmentOrePerKwh: value('adjustmentOrePerKwh', '0'), monthlyFeeSekExVat: value('monthlyFeeSekExVat', '0'),
    feeVatPercent: compensation?.feeVatPercent ?? '25', feeVatConfirmed: Boolean(compensation?.feeVatConfirmedBy), quarterHour: model?.kind === 'quarter_hour', negativePrice:
      model?.negativePrice === 'pay_negative' || model?.negativePrice === 'pay_negative_spot_only' ? model.negativePrice : 'floor_zero' }
}

export default async function ProductionPage({ searchParams }: { searchParams?: Promise<{ manad?: string | string[]; rapport?: string | string[]; utbetalningar?: string | string[]; specifikationer?: string | string[] }> } = {}) {
  const admin = await requireAnyPermissionServer(['billing_underlay.read', 'billing.settings.manage'])
  const { companyId } = await resolveAdminSelectedCompanyReadScope(admin, { allowMissing: true })
  const header = <AdminHeader title="Produktion" subtitle="Så får era kunder betalt för elen de producerar. Ni bestämmer själva." userEmail={admin.email} />
  if (!companyId) return <div className="min-h-screen bg-slate-50/60">{header}<main className="p-4 lg:p-6"><p className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">Välj ett bolag först.</p></main></div>

  const asked = await searchParams
  // En felskriven månad visar förra månaden.
  const monthFrom = (value: unknown) => { try { return parseBillingMonth(String(value)).value } catch { return previousStockholmBillingMonth() } }
  const month = monthFrom(asked?.manad), reportMonth = monthFrom(asked?.rapport), payoutPage = pageFrom(asked?.utbetalningar), specificationPage = pageFrom(asked?.specifikationer)
  const actor = admin.userId, today = stockholmDateForInstant(new Date())
  // Varje del läses för sig. Den som saknar behörighet till en del ser ändå resten.
  const [company, settlement, history, settings, compensation, selfBilling, overview, waiting, report, retention, specifications, canWrite, canPay] = await Promise.all([
    getCompanyById(companyId), readSettlementSettings(companyId, actor).catch(() => null), readSettlementHistory(companyId, actor).catch(() => null),
    readProductionSettings(companyId, actor, 'editor').catch(() => null), readCompensationSettings(companyId, actor).catch(() => null),
    selfBillingRpc<Configuration>('ediel_read_self_billing_v1', { p_company_id: companyId, p_actor_user_id: actor }).catch(() => null),
    readPayoutOverview(companyId, actor).catch(() => null), readProductionWithoutInvoice(companyId, actor, month).catch(() => null),
    readMonthReport(companyId, actor, reportMonth).catch(() => null), readProductionRetention(companyId, actor).catch(() => null),
    readSpecifications({ companyId, actorUserId: actor }, null, false, specificationPage).catch(() => null),
    canPresentOperationalAction(['billing.settings.manage'], companyId), canPresentOperationalAction(['billing_underlay.export'], companyId),
  ])
  const price = examplePrice(settings, compensation), names = new Map((overview?.customers ?? []).flatMap(c => c.name ? [[c.customerId, c.name] as const] : []))
  const planned = (history ?? []).filter(version => version.validFrom > today)

  return (
    <div className="min-h-screen bg-slate-50/60">
      {header}
      <main className="space-y-6 p-4 lg:p-6">
        <nav aria-label="På sidan" className="flex flex-wrap gap-2 text-sm">
          {[['avdrag', '1. Avdrag på fakturan'], ['pris', '2. Pris och villkor'], ['moms', '3. Moms'], ['sjalvfaktura', '4. Självfakturering'], ['utan-elfaktura', '5. Utan elfaktura'], ['saldo', '6. Sparat och utbetalningar'], ['manadsrapport', '7. Månadsrapport'], ['specifikationer', '8. Specifikationer att skicka'], ['texter', '9. Texter till kunden']].map(([id, name]) =>
            <a key={id} href={`#${id}`} className="rounded-xl border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700">{name}</a>)}
        </nav>
        {canWrite ? null : <p className="rounded-2xl bg-slate-100 p-4 text-sm text-slate-700">Du kan läsa valen men inte ändra dem.</p>}

        <section id="avdrag" className={card}>
          <h2 className={title}>Avdrag på fakturan</h2>
          {settlement ? <>
            <p className="text-sm text-slate-700">{settlement.mode === 'pay_out' ? 'I dag betalar ni ut hela ersättningen.' : settlement.surplus === 'pay_out' ? 'I dag dras ersättningen av på elfakturan. Överskottet betalas ut.' : 'I dag dras ersättningen av på elfakturan. Överskottet sparas till nästa faktura.'}{settlement.validFrom ? ` Gäller sedan ${settlement.validFrom}.` : ' Ni har inte ändrat något, så standardvalet gäller.'}</p>
            {planned.map(version => <p key={version.id} className="text-sm text-slate-700">Från {version.validFrom} gäller: {version.mode === 'pay_out' ? 'hela ersättningen betalas ut' : version.surplus === 'pay_out' ? 'avdrag, överskottet betalas ut' : 'avdrag, överskottet sparas'}.</p>)}
            {price.own ? null : <p className="text-sm text-slate-700">Ni har inget sparat pris. Siffrorna i exemplet är påhittade.</p>}
            <SettlementForm companyId={companyId} settings={settlement} today={today} price={price} canWrite={canWrite} />
          </> : unread('Valen för avdrag')}
          {history?.length ? <details className="text-sm"><summary className="cursor-pointer font-semibold">Tidigare val</summary><ul className="mt-2 space-y-1">{history.map(version => <li key={version.id}>Från {version.validFrom}: {version.mode === 'pay_out' ? 'betala ut allt' : version.surplus === 'pay_out' ? 'avdrag, betala ut överskott' : 'avdrag, spara överskott'}{version.minimumPayoutOre !== null ? `, minst ${kronorFromOre(version.minimumPayoutOre)} kr` : ''}. Sparat {stockholmDateForInstant(version.savedAt)} av {version.savedBy ?? 'okänd'}.</li>)}</ul></details> : null}
        </section>

        <section id="pris" className={card}>
          <h2 className={title}>Pris, avgifter och villkor</h2>
          <p className="text-sm text-slate-700">Här väljer ni vad kunden får per kWh, vad ni drar av och om ni tar en månadsavgift. Varje sparning blir en ny version. Den gamla finns kvar.</p>
          {settings ? TERMS.map(([kind, name, about]) => (
            <details key={kind} className="rounded-2xl border border-slate-200 p-4"><summary className="cursor-pointer font-bold">{name}{settings.terms[kind] ? ` · gäller sedan ${settings.terms[kind].valid_from}` : ' · inget sparat'}</summary>
              <p className="my-3 text-sm text-slate-700">{about}</p>
              <SettingsForm action={saveCompanyTermsAction} companyId={companyId} button="Spara ny version" canWrite={canWrite}><input type="hidden" name="kind" value={kind} /><fieldset disabled={!canWrite} className="grid gap-4"><TermsFields receiptDraft={settings.receiptDraft} kind={kind} current={settings.terms[kind]} today={settings.today} /></fieldset></SettingsForm>
            </details>
          )) : unread('Pris och villkor')}
        </section>

        <section id="moms" className={card}>
          <h2 className={title}>Moms på er avgift och varning</h2>
          {compensation ? <><CompensationNotes settings={compensation} /><SettingsForm action={saveCompanyCompensationAction} companyId={companyId} button="Spara" canWrite={canWrite}><fieldset disabled={!canWrite} className="grid gap-4 md:grid-cols-2"><CompensationFields settings={compensation} /></fieldset></SettingsForm></> : unread('Momsen')}
        </section>

        <section id="sjalvfaktura" className={`${card} text-sm`}>
          <h2 className={title}>Självfakturering</h2>
          <p>Ni gör kundens faktura åt kunden. Kunden behöver aldrig skicka någon egen. Texten skrivs bara här och används i alla villkor.</p>
          {selfBilling ? <SettingsForm action={saveCompanySelfBillingAction} companyId={companyId} button="Spara ny version" canWrite={canWrite}><fieldset disabled={!canWrite} className={selfBillingFormClass}><SelfBillingFields settings={selfBilling.settings} today={today} /></fieldset></SettingsForm> : unread('Villkoren för självfakturering')}
        </section>

        <WithoutInvoiceSection rows={waiting} month={month} names={names} companyId={companyId} canWrite={canPay} />
        <PayoutSection page={payoutPage} overview={overview} companyId={companyId} canWrite={canPay} />
        <MonthReportSection report={report} month={reportMonth} retention={retention} />
        <SpecificationSection page={specificationPage} list={specifications} companyId={companyId} canWrite={canPay} />

        <section id="texter" className={`${card} text-sm`}>
          <h2 className={title}>Texter till kunden</h2>
          <p>Det här är utkast. Inget skickas av sig självt. Kopiera texten, byt ut det som står inom hakparentes och skicka från er egen adress.</p>
          {settlement ? customerDrafts({ companyName: company?.name ?? '[bolagets namn]', settlement, selfBilling: selfBilling?.settings ?? null, contractsOffered: settings?.open === true }).map(draft => (
            <details key={draft.key} className="rounded-2xl border border-slate-200 p-4"><summary className="cursor-pointer font-bold">{draft.title}</summary>
              <p className="mt-2 text-slate-700">{draft.when}</p><p className="mt-2"><strong>Ämne:</strong> {draft.subject}</p><p className="mt-2 whitespace-pre-line rounded-2xl bg-slate-50 p-4">{draft.body}</p></details>
          )) : unread('Texterna')}
        </section>
      </main>
    </div>
  )
}
