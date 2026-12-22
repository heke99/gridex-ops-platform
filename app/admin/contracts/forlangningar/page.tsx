import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageKeyAccess, requireCompanyScopedAdminAccess } from '@/lib/admin/guards'
import { canPresentCompanyOperationalAction } from '@/lib/admin/actionPresentation'
import { isContractRenewalSettingsOwner, readContractRenewalSettings } from '@/lib/contract-renewals/db'
import { swedishLongDate } from '@/lib/contract-renewals/facts'
import { requirePageCompany } from '@/lib/contract-renewals/pageCompany'
import {
  CONTRACT_NOTICE_KIND_LABELS,
  CONTRACT_NOTICE_STATUS_LABELS,
  listContractTermOverview,
  type ContractRenewalOverview,
} from '@/lib/contract-renewals/overview'
import { lastBindingDay } from '@/lib/customer-contracts/contractDocumentTerms'
import { companySenderVerified } from '@/lib/contract-renewals/send'
import { noticeReasonText } from '@/lib/contract-renewals/verdict'
import { addCalendarDays, currentStockholmCalendarDate } from '@/lib/time/stockholm'
import {
  registerNoticeSentByPostAction,
  sendContractNoticeNowAction,
  sendFixedTermEndNoticeAction,
  updateContractRenewalSettingsAction,
} from './actions'

// QB23 (owner request 2026-12-20): contracts whose binding or term ends soon, what happens then,
// and the renewal and end notices (SFS 2026:1281 12 kap. 11 § and 15 §). Notices are mejlade
// only from the company's verified domain; until then they wait ("Väntar på verifierad
// avsändare") and five days before the deadline they go to a letter task.

export const dynamic = 'force-dynamic'

const SENDER_SETTINGS_PATH = '/admin/company-settings/avsandare-och-f-skatt'
const NOTICE_PERMISSION = { allOf: ['contracts.read', 'communication.send'] }
const VIEWS = { attention: 'Behöver åtgärd', all: 'Alla', sent: 'Skickade' } as const
type View = keyof typeof VIEWS
const HORIZONS = [60, 120, 180, 365]

const input = 'mt-1 block w-full rounded border border-slate-400 p-2'
const button = 'rounded bg-slate-900 px-3 py-1.5 text-sm text-white'

type SearchParams = { company?: string; view?: string; horizon?: string; status?: string; message?: string }

function needsAttention(row: ContractRenewalOverview): boolean {
  return row.noticeState === 'due' || row.noticeState === 'overdue' ||
    row.notices.some((notice) => ['held_unverified_sender', 'manual_post_required', 'manual_review_required', 'failed'].includes(notice.status))
}

function stateLabel(row: ContractRenewalOverview): string {
  if (row.state === 'terminated') return 'Uppsagt'
  return row.state === 'renews_tills_vidare' ? 'Förlängs tills vidare' : 'Tidsbestämt, slutar'
}

function noticeStateLabel(row: ContractRenewalOverview): string {
  switch (row.noticeState) {
    case 'sent': return row.noticeSentChannel === 'post' ? 'Skickad per brev' : 'Skickad per e-post'
    case 'due': return `Ska skickas senast ${swedishLongDate(row.noticeWindow.by)}`
    case 'overdue': return `Försenad, sista dag var ${swedishLongDate(row.noticeWindow.by)}`
    case 'not_yet': return `Skickas tidigast ${swedishLongDate(row.noticeWindow.from)}`
    case 'not_needed': return 'Behövs inte'
  }
}

/** The renewing kinds staff can send today: the 11 § notice in its window, the confirmation after the end. */
function sendableKinds(row: ContractRenewalOverview, today: string): Array<'binding_end_notice' | 'renewal_confirmation'> {
  if (row.source !== 'renewing' || row.state === 'terminated') return []
  const sent = new Set(row.notices.filter((notice) => notice.status === 'sent' || notice.status === 'cancelled').map((notice) => notice.kind))
  const kinds: Array<'binding_end_notice' | 'renewal_confirmation'> = []
  if (!sent.has('binding_end_notice') && today >= row.noticeWindow.from && today <= row.noticeWindow.by) kinds.push('binding_end_notice')
  if (!sent.has('renewal_confirmation') && today >= row.term_end_on && today <= addCalendarDays(row.term_end_on, 30)) kinds.push('renewal_confirmation')
  return kinds
}

/** A letter posted in time may be registered up to 14 days later (registerContractNoticeSentByPost). */
function postableKinds(row: ContractRenewalOverview, today: string): Array<'binding_end_notice' | 'renewal_confirmation'> {
  const kinds = sendableKinds(row, today)
  const notice = row.notices.find((candidate) => candidate.kind === 'binding_end_notice')
  const late = row.source === 'renewing' && row.state !== 'terminated' && notice?.status !== 'sent' && notice?.status !== 'cancelled' &&
    today > row.noticeWindow.by && today <= addCalendarDays(row.noticeWindow.by, 14)
  return late ? ['binding_end_notice', ...kinds] : kinds
}

/** Main's task for a fixed-term 11 § notice, when it is waiting for staff. */
function fixedTermTaskId(row: ContractRenewalOverview): string | null {
  if (row.source !== 'fixed_term' || row.state === 'terminated' || row.noticeState === 'sent') return null
  const record = row.end_notice_record
  return record?.channel === 'manual_review_required' && record.notice_reference ? record.notice_reference : null
}

function RowActions({ row, companyId, today }: { row: ContractRenewalOverview; companyId: string; today: string }) {
  const kinds = sendableKinds(row, today)
  const postable = postableKinds(row, today)
  const taskId = fixedTermTaskId(row)
  const termConflict = row.auto_renew_term_months !== null && row.binding_months !== null && row.auto_renew_term_months !== row.binding_months
  if (postable.length === 0 && !taskId) return null
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-emerald-800">Skicka eller registrera</summary>
      <div className="mt-2 space-y-3">
        {kinds.map((kind) => (
          <form key={kind} action={sendContractNoticeNowAction} className="space-y-1 rounded border border-slate-200 p-2">
            <input type="hidden" name="company_id" value={companyId} />
            <input type="hidden" name="contract_id" value={row.contract_id} />
            <input type="hidden" name="kind" value={kind} />
            <p className="font-medium">{CONTRACT_NOTICE_KIND_LABELS[kind]}</p>
            <label className="flex items-start gap-2"><input type="checkbox" name="channel_confirmed" value="yes" className="mt-1" />
              Kunden har avtalat e-post som kommunikationssätt (krävs om avtalet inte anger e-postfaktura).</label>
            {termConflict && (
              <label className="flex items-start gap-2"><input type="checkbox" name="renewal_term_confirmed" value="yes" className="mt-1" />
                Jag har kontrollerat att avtalet fortsätter tills vidare utan ny bindningstid.</label>
            )}
            <button type="submit" className={button}>Skicka nu</button>
          </form>
        ))}
        {taskId && (
          <form action={sendFixedTermEndNoticeAction} className="space-y-1 rounded border border-slate-200 p-2">
            <input type="hidden" name="company_id" value={companyId} />
            <input type="hidden" name="task_id" value={taskId} />
            <p className="font-medium">{CONTRACT_NOTICE_KIND_LABELS.fixed_term_end_notice}</p>
            <label className="flex items-start gap-2"><input type="checkbox" name="channel_confirmed" value="yes" className="mt-1" />
              Kunden har avtalat e-post som kommunikationssätt (krävs om avtalet inte anger e-postfaktura).</label>
            <button type="submit" className={button}>Skicka förberett besked</button>
          </form>
        )}
        {(postable.length > 0 || taskId) && (
          <form action={registerNoticeSentByPostAction} className="space-y-1 rounded border border-slate-200 p-2">
            <input type="hidden" name="company_id" value={companyId} />
            {taskId ? <input type="hidden" name="task_id" value={taskId} /> : (
              <>
                <input type="hidden" name="contract_id" value={row.contract_id} />
                <label className="block">Besked
                  <select name="kind" className={input} defaultValue={postable[0]}>
                    {postable.map((kind) => <option key={kind} value={kind}>{CONTRACT_NOTICE_KIND_LABELS[kind]}</option>)}
                  </select>
                </label>
              </>
            )}
            <label className="block">Brevet skickades<input required type="date" name="posted_on" defaultValue={today} max={today} className={input} /></label>
            {!taskId && row.contract_type === 'fixed' && postable.includes('binding_end_notice') && (
              <label className="block">Angav brevet det låsta priset efter bindningstiden? (gäller informationen inför bindningstidens slut)
                <select name="price_stated" defaultValue="" className={input}>
                  <option value="">Välj</option>
                  <option value="yes">Ja, exakt det låsta priset, skälet till prisändringen och rätten att säga upp</option>
                  <option value="no">Nej (det nya priset kan då inte faktureras)</option>
                </select>
              </label>
            )}
            <button type="submit" className={button}>Registrera skickat per brev</button>
          </form>
        )}
      </div>
    </details>
  )
}

export default async function ContractRenewalsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams
  const access = await requireAdminPageKeyAccess('contracts.catalog')
  const companyId = requirePageCompany(params.company, access)
  if (companyId) await requireCompanyScopedAdminAccess(companyId)
  const view: View = params.view === 'all' || params.view === 'sent' ? params.view : 'attention'
  const horizon = HORIZONS.includes(Number(params.horizon)) ? Number(params.horizon) : 120
  const today = currentStockholmCalendarDate()
  const message = params.message && (
    <p role={params.status === 'error' ? 'alert' : 'status'} className={params.status === 'error' ? 'rounded bg-red-50 p-3 text-red-800' : 'rounded bg-emerald-50 p-3 text-emerald-800'}>{params.message}</p>
  )
  if (!companyId) {
    return (
      <main className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
        <AdminHeader title="Förlängningar och avtalsslut" />
        {message}
        <p>Välj ett bolag först.</p>
      </main>
    )
  }

  const [rows, settings, senderVerified, canAct, isOwner] = await Promise.all([
    listContractTermOverview(companyId, { today, horizonDays: horizon }),
    readContractRenewalSettings(companyId),
    companySenderVerified(companyId),
    canPresentCompanyOperationalAction(NOTICE_PERMISSION, companyId),
    isContractRenewalSettingsOwner(companyId, access.userId),
  ])
  const visible = rows.filter((row) => view === 'all' ? true : view === 'sent' ? row.noticeState === 'sent' : needsAttention(row))
  const query = (next: Partial<{ view: View; horizon: number }>) =>
    `?company=${companyId}&view=${next.view ?? view}&horizon=${next.horizon ?? horizon}`

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <AdminHeader title="Förlängningar och avtalsslut" subtitle="Avtal vars bindningstid eller avtalstid löper ut. Kunden informeras tidigast 90 dagar före slutet, och senast två månader och minst 60 dagar före när avtalet fortsätter, om slutdatum, vad som händer sedan och hur avtalet sägs upp, utan marknadsföring." />
      {message}
      {!senderVerified && (
        <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Väntar på verifierad avsändare</p>
          <p>Beskeden mejlas bara från bolagets egen verifierade domän. Tills domänen är verifierad väntar de och försöker igen varje dag; fem dagar före sista dag blir de en uppgift att skicka per brev. <Link href={SENDER_SETTINGS_PATH} className="underline">Verifiera avsändaren</Link>.</p>
        </div>
      )}
      {!settings.followOnProductName && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Produkt och pris efter slutet är inte angivna. Tidsbestämda avtal kan inte informeras automatiskt förrän de finns under <a href="#installningar" className="underline">Inställningar</a>.
        </div>
      )}

      <p className="text-sm">Avtal med fast pris får ett nytt pris efter bindningstiden: <Link href={`/admin/contracts/forlangningar/priser?company=${companyId}`} className="underline">Priser efter bindningstiden</Link>.</p>

      <nav className="flex flex-wrap items-center gap-3 text-sm" aria-label="Urval">
        {(Object.keys(VIEWS) as View[]).map((key) => (
          <Link key={key} href={query({ view: key })} aria-current={key === view ? 'page' : undefined}
            className={key === view ? 'rounded bg-slate-900 px-3 py-1 text-white' : 'rounded border border-slate-300 px-3 py-1'}>{VIEWS[key]}</Link>
        ))}
        <span className="ml-auto">Slutar inom:</span>
        {HORIZONS.map((days) => (
          <Link key={days} href={query({ horizon: days })} aria-current={days === horizon ? 'page' : undefined}
            className={days === horizon ? 'font-semibold underline' : 'underline-offset-2 hover:underline'}>{days} dagar</Link>
        ))}
      </nav>

      {visible.length === 0 ? <p className="text-sm text-slate-700">Inga avtal i urvalet.</p> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-slate-300 text-xs uppercase text-slate-600">
              <tr><th className="p-2">Kund och avtal</th><th className="p-2">Slut</th><th className="p-2">Information före slutet</th><th className="p-2">Utskick</th></tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.contract_id} className="border-b border-slate-200 align-top">
                  <td className="p-2">
                    <Link href={`/admin/customers/${row.customer_id}`} className="font-medium underline-offset-2 hover:underline">{row.customer_name ?? 'Kund utan namn'}</Link>
                    <div>{row.contract_name ?? 'Elavtal'} {row.contract_number ?? row.customer_contract_reference ? `(${row.contract_number ?? row.customer_contract_reference})` : ''}</div>
                    <div className="text-slate-600">{stateLabel(row)}</div>
                  </td>
                  <td className="p-2">
                    <div>{row.source === 'renewing' ? `Bindningstiden löper ut ${swedishLongDate(lastBindingDay(row.term_end_on) ?? row.term_end_on)}` : `Sista dag ${swedishLongDate(row.term_end_on)}`}</div>
                    {row.termination_notice_date && <div className="text-slate-600">Uppsagt {swedishLongDate(row.termination_notice_date)}</div>}
                  </td>
                  <td className="p-2">{noticeStateLabel(row)}</td>
                  <td className="p-2">
                    {row.notices.length === 0 ? <span className="text-slate-600">Inget utskick ännu</span> : (
                      <ul className="space-y-1">
                        {row.notices.map((notice) => (
                          <li key={notice.id}>
                            <span className="font-medium">{CONTRACT_NOTICE_KIND_LABELS[notice.kind]}:</span> {CONTRACT_NOTICE_STATUS_LABELS[notice.status]}
                            {notice.status !== 'sent' && notice.reasons && notice.reasons.length > 0 && (
                              <span className="block text-slate-600">{noticeReasonText(notice.reasons)}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {canAct && <RowActions row={row} companyId={companyId} today={today} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <section id="installningar" className="space-y-3 rounded border border-slate-200 p-4">
        <h2 className="text-lg font-semibold">Inställningar</h2>
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <dt className="text-slate-600">Information skickas</dt><dd>{settings.noticeLeadDays} dagar före bindningstidens slut</dd>
          <dt className="text-slate-600">Påminnelse</dt><dd>{settings.reminderEnabled ? `${settings.reminderDaysBeforeEnd} dagar före slutet` : 'Av'}</dd>
          <dt className="text-slate-600">Produkt efter slutet</dt><dd>{settings.followOnProductName ?? 'Inte angiven'}</dd>
          <dt className="text-slate-600">Pris efter slutet</dt><dd>{settings.followOnPriceReference ?? 'Inte angivet'}</dd>
          <dt className="text-slate-600">Uppsägningstid efter slutet</dt><dd>{settings.followOnNoticeMonths === null ? 'Inte angiven' : `${settings.followOnNoticeMonths} månader`}</dd>
        </dl>
        {!isOwner ? <p className="text-sm text-slate-700">Inställningarna ändras av bolagets ägare.</p> : (
          <form action={updateContractRenewalSettingsAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="company_id" value={companyId} />
            <label className="text-sm">Dagar före bindningstidens slut som informationen skickas (65–90)
              <input required type="number" min={65} max={90} name="notice_lead_days" defaultValue={settings.noticeLeadDays} className={input} /></label>
            <label className="text-sm">Dagar före slutet som påminnelsen skickas (7–59)
              <input required type="number" min={7} max={59} name="reminder_days_before_end" defaultValue={settings.reminderDaysBeforeEnd} className={input} /></label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="reminder_enabled" value="yes" defaultChecked={settings.reminderEnabled} />
              Skicka en påminnelse före slutet (valfri)</label>
            <label className="text-sm">Produkt efter bindningstiden eller avtalets slut
              <input name="follow_on_product_name" maxLength={120} defaultValue={settings.followOnProductName ?? ''} className={input} placeholder="Till exempel Rörligt månadspris" /></label>
            <label className="text-sm">Uppsägningstid för produkten (månader, 0–12)
              <input type="number" min={0} max={12} name="follow_on_notice_months" defaultValue={settings.followOnNoticeMonths ?? ''} className={input} /></label>
            <label className="text-sm sm:col-span-2">Pris eller prisreferens (visas för kunden). Skriv belopp inklusive moms med orden ”inkl. moms”, annars skickas inga besked till privatkunder.
              <input name="follow_on_price_reference" maxLength={300} defaultValue={settings.followOnPriceReference ?? ''} className={input} placeholder="Till exempel månadens spotpris + 7,5 öre/kWh och 49 kr/mån inkl. moms" /></label>
            <label className="text-sm sm:col-span-2">Kort beskrivning (valfri, utan marknadsföring)
              <textarea name="follow_on_description" maxLength={500} defaultValue={settings.followOnDescription ?? ''} className={input} /></label>
            <div className="sm:col-span-2"><button type="submit" className={button}>Spara inställningar</button></div>
          </form>
        )}
      </section>
    </main>
  )
}
