import Link from 'next/link'
import { notFound } from 'next/navigation'

import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { erasureErrorMessage } from '@/lib/gdpr/erasure'
import { CUSTOMER_RESTRICTION_PERMISSION, RESTRICTION_EXCEPTION_GROUNDS } from '@/lib/gdpr/restriction'
import { EDIEL_CASE_PROCESS_LABELS, daysUntilDeadline, listRestrictionEdielCases } from '@/lib/gdpr/restrictionEdielQueue'
import { stockholmDateOnly } from '@/lib/ediel/rulebook/deadlinePolicy'
import { formatAdminDateTime } from '@/lib/ui/format'
import { approveRestrictionEdielExceptionAction } from '../../actions'

export const dynamic = 'force-dynamic'

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

function deadlineText(deadline: string | null, days: number | null): string {
  if (!deadline || days === null) return 'Okänd – prövas först'
  if (days < 0) return `${deadline} (passerad för ${-days} dagar sedan)`
  return `${deadline} (${days} dagar kvar)`
}

// GDPR art. 18: Ediel messages held for restricted customers. A message is sent
// only after an art. 18.2 exception is documented for that message.
export default async function GdprRestrictionEdielQueuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requireAdminPageAccess({ allOf: [CUSTOMER_RESTRICTION_PERMISSION] })
  if (!access.companyId) notFound()
  const query = await searchParams
  const cases = await listRestrictionEdielCases(access.companyId)
  const error = erasureErrorMessage(single(query.error))
  const ok = single(query.ok) === 'ediel_exception_approved'
    ? 'Undantaget registrerades. Meddelandet släpps och kontrolleras igen före sändning.'
    : null
  const today = stockholmDateOnly()

  return (
    <>
      <AdminHeader
        title="Hållna Ediel-meddelanden (GDPR art. 18)"
        subtitle="Prövning per meddelande – tidigaste sista dag för anmälan först"
        userEmail={access.email}
      />
      <div className="space-y-6 p-4 text-sm lg:p-6">
        <Link href="/admin/gdpr" className="text-emerald-800 underline">GDPR</Link>
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">{error}</p> : null}
        {ok ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">{ok}</p> : null}
        <p className="text-slate-600">
          Kunden har en begränsning som omfattar utgående Ediel. Meddelandet skickas bara om ett undantag enligt art. 18.2
          dokumenteras för just detta meddelande. Kundens egen begäran om byte eller flytt startar prövningen men räcker inte
          som undantag. Leverantörsbyte kräver verifierat avtal; för flytt och andra meddelanden kontrolleras att
          skyldigheten gäller mottagaren och meddelandetypen. Bara det granskade meddelandet skickas.
        </p>
        {cases.length === 0 ? <p className="text-slate-600">Inga meddelanden väntar på prövning.</p> : null}
        {cases.map((item) => {
          const days = daysUntilDeadline(item.notification_deadline, today)
          const urgent = days === null || days <= 3
          return (
            <section key={item.id} aria-labelledby={`case-${item.id}`}
              className={`rounded-xl border bg-white p-4 ${urgent ? 'border-amber-400' : 'border-slate-200'}`}>
              <h2 id={`case-${item.id}`} className="text-base font-semibold text-slate-950">
                {EDIEL_CASE_PROCESS_LABELS[item.process_kind]} · kund {item.customer_number ?? item.customer_id}
              </h2>
              <dl className="mt-2 grid gap-2 md:grid-cols-2">
                <div><dt className="text-slate-500">Sista dag för anmälan</dt><dd className={urgent ? 'font-semibold text-amber-800' : ''}>{deadlineText(item.notification_deadline, days)}</dd></div>
                <div><dt className="text-slate-500">Källa för sista dag</dt><dd>{item.deadline_source}</dd></div>
                <div><dt className="text-slate-500">Meddelandetyp</dt><dd>{item.message_type}</dd></div>
                <div><dt className="text-slate-500">Mottagare (Ediel-id)</dt><dd>{item.recipient_actor ?? 'Saknas'}</dd></div>
                <div><dt className="text-slate-500">Personuppgiftssegment i meddelandet</dt><dd>{item.disclosed_segments.length ? item.disclosed_segments.join(', ') : 'Inga'}</dd></div>
                <div><dt className="text-slate-500">Hållet</dt><dd>{formatAdminDateTime(item.queued_at)}{item.assessment_basis === 'customer_request' ? ' · kundens begäran startade prövningen' : ''}</dd></div>
              </dl>
              <form action={approveRestrictionEdielExceptionAction} className="mt-3 grid gap-3 md:grid-cols-2">
                <input type="hidden" name="case_id" value={item.id} />
                <label>Meddelandetyp
                  <input name="message_type" required defaultValue={item.message_type} maxLength={40} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label>Mottagare (Ediel-id)
                  <input name="recipient_actor" required defaultValue={item.recipient_actor ?? ''} maxLength={100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label>Tillämplig marknadsregel (3–300 tecken)
                  <input name="market_rule" required minLength={3} maxLength={300} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label>Grund (art. 18.2)
                  <select name="ground" required defaultValue="" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                    <option value="" disabled>Välj grund</option>
                    {Object.entries(RESTRICTION_EXCEPTION_GROUNDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <label className="md:col-span-2">Skäl för undantaget (10–2000 tecken)
                  <textarea name="reason" required minLength={10} maxLength={2000} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <label>Referens till underlag
                  <input name="evidence_reference" required maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <div className="self-end"><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Godkänn undantag för meddelandet</button></div>
              </form>
            </section>
          )
        })}
      </div>
    </>
  )
}
