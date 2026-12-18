import Link from 'next/link'

import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import {
  CUSTOMER_ERASURE_PERMISSION,
  ERASURE_CATEGORY_LABELS,
  ERASURE_STATUS_LABELS,
  callErasureCommand,
  erasureErrorMessage,
  type ErasureCategoryKey,
} from '@/lib/gdpr/erasure'
import { listErasureCases } from '@/lib/gdpr/erasureView'
import {
  CUSTOMER_RESTRICTION_PERMISSION,
  RESTRICTION_OPERATIONS,
  RESTRICTION_OPERATION_LABELS,
  RESTRICTION_REASON_LABELS,
  RESTRICTION_STATUS_LABELS,
} from '@/lib/gdpr/restriction'
import { listRestrictionHandlers, listRestrictions } from '@/lib/gdpr/restrictionView'
import { formatAdminDateTime } from '@/lib/ui/format'
import { applyRestrictionAction, importErasureLedgerAction, reapplyErasureAction, registerErasureCaseAction } from './actions'

export const dynamic = 'force-dynamic'

type Reactivated = { customerId: string; customerNumber: string | null; violations: ErasureCategoryKey[] }

const OK_MESSAGES: Record<string, string> = {
  reapplied: 'Raderingen återapplicerades.',
  ledger_imported: 'Raderingsloggen importerades.',
}

function isoDateInDays(days: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function GdprErasurePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  // Erasure (art. 17) and restriction (art. 18) have separate permissions; each section needs its own.
  const access = await requireAdminPageAccess({ anyOf: [CUSTOMER_ERASURE_PERMISSION, CUSTOMER_RESTRICTION_PERMISSION] })
  const canErase = access.isPlatformAdmin || access.permissions.includes(CUSTOMER_ERASURE_PERMISSION)
  const canRestrict = access.isPlatformAdmin || access.permissions.includes(CUSTOMER_RESTRICTION_PERMISSION)
  const params = await searchParams
  const companyId = access.companyId
  const error = erasureErrorMessage(single(params.error))
  const ok = OK_MESSAGES[single(params.ok) ?? '']

  if (!companyId) {
    return (
      <>
        <AdminHeader title="Radering av kunduppgifter" subtitle="Välj ett bolag för att hantera radering och begränsning." userEmail={access.email} />
        <p className="p-6 text-sm text-slate-700">Radering och begränsning hanteras alltid inom ett valt bolag.</p>
      </>
    )
  }

  const [cases, restrictions, handlers, reactivated] = await Promise.all([
    canErase ? listErasureCases(companyId) : Promise.resolve([]),
    canRestrict ? listRestrictions(companyId) : Promise.resolve([]),
    canRestrict ? listRestrictionHandlers(companyId) : Promise.resolve([]),
    canErase
      ? callErasureCommand<Reactivated[]>('gridex_customer_erasure_reactivation_scan_v1', {
        p_company_id: companyId,
        p_actor_user_id: access.userId,
      }).catch(() => null)
      : Promise.resolve([] as Reactivated[]),
  ])
  const today = new Date().toISOString().slice(0, 10)
  const defaultReassessment = isoDateInDays(30)
  const maxReassessment = isoDateInDays(730)

  return (
    <>
      <AdminHeader
        title="Radering och begränsning (GDPR)"
        subtitle="Raderingsbegäran med fyraögonsprincip och begränsning av behandling (art. 18)."
        userEmail={access.email}
      />
      <div className="space-y-6 p-4 lg:p-6">
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
        {ok ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{ok}</p> : null}

        {reactivated === null ? (
          <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            Raderingsloggen kunde inte kontrolleras just nu.
          </p>
        ) : reactivated.length > 0 ? (
          <section aria-labelledby="reactivated-heading" className="rounded-xl border border-red-200 bg-red-50 p-4">
            <h2 id="reactivated-heading" className="text-base font-semibold text-red-900">Raderade uppgifter har kommit tillbaka</h2>
            <p className="mt-1 text-sm text-red-900">
              Kunderna nedan finns i raderingsloggen men har åter lagrade uppgifter (t.ex. efter återställning från säkerhetskopia).
              Ändringar av kunderna blockeras tills raderingen återapplicerats.
            </p>
            <ul className="mt-3 space-y-2">
              {reactivated.map((item) => (
                <li key={item.customerId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white p-3 text-sm">
                  <span>
                    Kund {item.customerNumber ?? item.customerId}:{' '}
                    {item.violations.map((key) => ERASURE_CATEGORY_LABELS[key]?.label ?? key).join(', ')}
                  </span>
                  <form action={reapplyErasureAction}>
                    <input type="hidden" name="customer_id" value={item.customerId} />
                    <button type="submit" className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-semibold text-white">
                      Återapplicera radering
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {canErase ? (
        <section aria-labelledby="register-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="register-heading" className="text-base font-semibold text-slate-950">Registrera raderingsbegäran</h2>
          <p className="mt-1 text-sm text-slate-600">
            Skriv inte in personuppgifter i referensfältet. Kunden söks bara i valt bolag.
          </p>
          <form action={registerErasureCaseAction} className="mt-3 grid gap-3 md:grid-cols-2">
            <label className="text-sm text-slate-700">
              Kundnummer eller kund-id
              <input name="customer_ref" required maxLength={100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-sm text-slate-700">
              Begäran mottagen
              <input name="received_at" type="date" required max={today} defaultValue={today} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-sm text-slate-700">
              Begäran kom från
              <select name="request_channel" required defaultValue="customer" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="customer">Kunden</option>
                <option value="controller">Elbolaget (personuppgiftsansvarig)</option>
                <option value="other">Annan (t.ex. myndighet)</option>
              </select>
            </label>
            <label className="text-sm text-slate-700">
              Gridex roll för kunden
              <select name="gridex_role" required defaultValue="processor" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="processor">Personuppgiftsbiträde – elbolaget instruerar</option>
                <option value="controller">Personuppgiftsansvarig – Gridex beslutar</option>
              </select>
            </label>
            <label className="text-sm text-slate-700 md:col-span-2">
              Referens (ärendenummer hos kundtjänst eller elbolag)
              <input name="request_reference" maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <div className="md:col-span-2">
              <button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white">Registrera och inventera</button>
            </div>
          </form>
        </section>
        ) : null}

        {canErase ? (
        <section aria-labelledby="cases-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="cases-heading" className="text-base font-semibold text-slate-950">Raderingsärenden</h2>
          {cases.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">Inga raderingsärenden i bolaget.</p>
          ) : (
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="py-2">Ärende</th>
                  <th scope="col">Kund</th>
                  <th scope="col">Status</th>
                  <th scope="col">Roll</th>
                  <th scope="col">Registrerat</th>
                </tr>
              </thead>
              <tbody>
                {cases.map((item) => (
                  <tr key={item.id} className="border-t border-slate-100">
                    <td className="py-2">
                      <Link href={`/admin/gdpr/${item.id}`} className="font-semibold text-emerald-800 underline">{item.case_reference}</Link>
                    </td>
                    <td>{item.customer_number ?? '—'}</td>
                    <td>{ERASURE_STATUS_LABELS[item.status] ?? item.status}</td>
                    <td>{item.gridex_role === 'processor' ? 'Biträde' : 'Ansvarig'}</td>
                    <td>{formatAdminDateTime(item.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        ) : null}

        {canRestrict ? (
        <section aria-labelledby="restriction-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="restriction-heading" className="text-base font-semibold text-slate-950">Begränsning av behandling (art. 18)</h2>
          <p className="mt-1 text-sm text-slate-600">
            Uppgifterna sparas men annan behandling inom omfattningen stoppas, även exporter och bakgrundsjobb, om inte ett
            undantag enligt art. 18.2 dokumenteras för behandlingen. Begränsningen gäller direkt. Omprövningsdatumet blir en
            uppgift i arbetskön.
          </p>
          <p className="mt-1 text-sm">
            <Link href="/admin/gdpr/restrictions/ediel-queue" className="font-semibold text-emerald-800 underline">
              Hållna Ediel-meddelanden – prövning per meddelande (art. 18.2)
            </Link>
          </p>
          <form action={applyRestrictionAction} className="mt-3 grid gap-3 text-sm md:grid-cols-2">
            <label className="text-slate-700">Kundnummer eller kund-id
              <input name="customer_ref" required maxLength={100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-slate-700">Skäl
              <select name="reason_code" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                {Object.entries(RESTRICTION_REASON_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <fieldset className="text-slate-700">
              <legend>Uppgifter (kategorier)</legend>
              {(Object.keys(ERASURE_CATEGORY_LABELS) as ErasureCategoryKey[]).map((key) => (
                <label key={key} className="mt-1 flex items-center gap-2">
                  <input type="checkbox" name="categories" value={key} /> {ERASURE_CATEGORY_LABELS[key].label}
                </label>
              ))}
            </fieldset>
            <fieldset className="text-slate-700">
              <legend>Behandlingar som stoppas</legend>
              {RESTRICTION_OPERATIONS.map((key) => (
                <label key={key} className="mt-1 flex items-start gap-2">
                  <input type="checkbox" name="operations" value={key} className="mt-1" />
                  <span>{RESTRICTION_OPERATION_LABELS[key].label}<span className="block text-xs text-slate-500">{RESTRICTION_OPERATION_LABELS[key].description}</span></span>
                </label>
              ))}
            </fieldset>
            <label className="text-slate-700 md:col-span-2">Motivering (10–2000 tecken)
              <textarea name="reason" required minLength={10} maxLength={2000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-slate-700">Gäller från (tomt = nu)
              <input name="effective_from" type="datetime-local" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-slate-700">Omprövas senast
              <input name="reassessment_due" type="date" required min={today} max={maxReassessment} defaultValue={defaultReassessment} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-slate-700">Ansvarig för omprövning
              <select name="reassessment_responsible" defaultValue="self" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="self">Jag</option>
                {handlers.filter((handler) => handler.userId !== access.userId).map((handler) => (
                  <option key={handler.userId} value={handler.userId}>{handler.label}</option>
                ))}
              </select>
            </label>
            <label className="text-slate-700">Begäran kom från
              <select name="request_channel" required defaultValue="customer" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="customer">Kunden</option>
                <option value="controller">Elbolaget (personuppgiftsansvarig)</option>
                <option value="other">Annan</option>
              </select>
            </label>
            <label className="text-slate-700">Gridex roll för kunden
              <select name="gridex_role" required defaultValue="processor" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                <option value="processor">Personuppgiftsbiträde – elbolaget instruerar</option>
                <option value="controller">Personuppgiftsansvarig – Gridex beslutar</option>
              </select>
            </label>
            <label className="text-slate-700">Elbolagets instruktion – referens (biträde)
              <input name="instruction_reference" maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <label className="text-slate-700">Instruktionen mottagen (biträde)
              <input name="instruction_received_at" type="date" max={today} defaultValue={today} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <div className="md:col-span-2">
              <button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white">Begränsa behandlingen nu</button>
            </div>
          </form>
          {restrictions.length > 0 ? (
            <table className="mt-4 w-full text-left text-sm">
              <thead className="text-xs uppercase text-slate-500">
                <tr>
                  <th scope="col" className="py-2">Begränsning</th>
                  <th scope="col">Kund</th>
                  <th scope="col">Status</th>
                  <th scope="col">Behandlingar</th>
                  <th scope="col">Omprövas</th>
                </tr>
              </thead>
              <tbody>
                {restrictions.map((item) => (
                  <tr key={item.id} className="border-t border-slate-100">
                    <td className="py-2">
                      <Link href={`/admin/gdpr/restrictions/${item.id}`} className="font-semibold text-emerald-800 underline">{item.reference}</Link>
                    </td>
                    <td>{item.customer_number ?? '—'}</td>
                    <td>{RESTRICTION_STATUS_LABELS[item.status] ?? item.status}</td>
                    <td>{item.operations.map((key) => RESTRICTION_OPERATION_LABELS[key]?.label ?? key).join(', ')}</td>
                    <td>{item.status === 'lifted' ? '—' : item.reassessment_due}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="mt-3 text-sm text-slate-600">Inga begränsningar i bolaget.</p>}
        </section>
        ) : null}

        {canErase ? (
        <section aria-labelledby="ledger-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="ledger-heading" className="text-base font-semibold text-slate-950">Raderingslogg och återställning</h2>
          <p className="mt-1 text-sm text-slate-600">
            Exportera loggen före en återställning från säkerhetskopia och importera den efteråt, innan driften öppnas.
            Loggen innehåller bara id, ärendereferenser, kategorier och tidpunkter.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-4">
            {/* A plain GET form downloads the route handler's attachment without client-side prefetch. */}
            <form action="/admin/gdpr/ledger" method="get">
              <button type="submit" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-900">
                Exportera raderingslogg
              </button>
            </form>
            <form action={importErasureLedgerAction} className="flex flex-wrap items-end gap-2">
              <label className="text-sm text-slate-700">
                Importera raderingslogg (JSON)
                <input name="ledger" type="file" accept="application/json,.json" required className="mt-1 block text-sm" />
              </label>
              <button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-semibold text-white">Importera</button>
            </form>
          </div>
        </section>
        ) : null}
      </div>
    </>
  )
}
