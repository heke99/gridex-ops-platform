import Link from 'next/link'
import { notFound } from 'next/navigation'

import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { erasureErrorMessage } from '@/lib/gdpr/erasure'
import { CUSTOMER_RESTRICTION_PERMISSION, RESTRICTION_EXCEPTION_GROUNDS } from '@/lib/gdpr/restriction'
import { EDIEL_CASE_PROCESS_LABELS, daysUntilDeadline, listRestrictionEdielCases } from '@/lib/gdpr/restrictionEdielQueue'
import { stockholmBusinessDate } from '@/lib/ediel/core/executionContext'
import { formatAdminDateTime } from '@/lib/ui/format'
import { approveRestrictionEdielExceptionAction, recordRestrictionConsentAction, withdrawRestrictionConsentAction } from '../../actions'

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
  const okCode = single(query.ok)
  const recordedConsent = single(query.consent)
  const ok = okCode === 'ediel_exception_approved'
    ? 'Undantaget registrerades. Meddelandet släpps och kontrolleras igen före sändning.'
    : okCode === 'consent_recorded'
      ? `Samtycket registrerades${recordedConsent ? ` (id ${recordedConsent})` : ''}. Ange id:t vid godkännande med grunden samtycke.`
      : okCode === 'consent_withdrawn' ? 'Samtycket återkallades. Meddelanden som bygger på det hålls igen före sändning.' : null
  const today = stockholmBusinessDate()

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
        <p className="text-slate-600">
          Avsändaren kontrolleras: PRODAT Z13 (begäran om mätvärden) får skickas av ett energitjänsteföretag till nätägaren
          med giltig fullmaktsgrundad behörighet för anläggningen; övriga meddelanden kräver elleverantör. Grunden samtycke kräver
          ett registrerat samtycke – kundens begäran om åtgärden räcker inte – som gäller vid sändning och täcker uppgifterna och
          mottagaren. Kontaktuppgifter (CTA/COM) i det färdiga meddelandet kontrolleras: personliga valfria uppgifter ska utelämnas,
          en funktionsbrevlåda eller ett växelnummer får passera om meddelandeprofilen tillåter det, och ett obligatoriskt
          kontaktfält som omfattas av begränsningen stoppar godkännandet.
        </p>
        <form action={withdrawRestrictionConsentAction} className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <label>Återkalla samtycke (id)
            <input name="consent_id" required className="mt-1 w-80 rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <label>Referens till återkallelsen
            <input name="withdrawal_reference" required maxLength={200} className="mt-1 w-64 rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Återkalla</button>
        </form>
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
                {item.routed_reason === 'mandatory_contact_restricted' ? (
                  <div className="md:col-span-2" role="alert"><dt className="text-slate-500">Stoppat</dt><dd className="font-semibold text-red-800">
                    Ett obligatoriskt kontaktfält omfattas av begränsningen. Behörig handläggare måste pröva ärendet.</dd></div>
                ) : null}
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
                <label>Samtyckes-id (endast vid grunden samtycke)
                  <input name="consent_id" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                </label>
                <div className="self-end"><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Godkänn undantag för meddelandet</button></div>
              </form>
              {item.restriction_ids.length === 1 ? (
                <details className="mt-3">
                  <summary className="cursor-pointer text-emerald-800">Registrera samtycke för meddelandet</summary>
                  <form action={recordRestrictionConsentAction} className="mt-2 grid gap-3 md:grid-cols-2">
                    <input type="hidden" name="restriction_id" value={item.restriction_ids[0]} />
                    <input type="hidden" name="message_types" value={item.message_type} />
                    <input type="hidden" name="recipients" value={item.recipient_actor ?? ''} />
                    <label className="md:col-span-2">Vad kunden godkände (exakt behandling, 10–2000 tecken)
                      <textarea name="approved_processing" required minLength={10} maxLength={2000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                    </label>
                    <label className="md:col-span-2">Information kunden fick (10–4000 tecken)
                      <textarea name="information_provided" required minLength={10} maxLength={4000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                    </label>
                    <label>När samtycket lämnades
                      <input type="datetime-local" name="consented_at" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                    </label>
                    <label>Underlag
                      <select name="evidence_kind" required defaultValue="" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                        <option value="" disabled>Välj underlag</option>
                        <option value="recorded_call">Inspelat samtal</option>
                        <option value="signed_document">Undertecknat dokument</option>
                        <option value="written_message">Skriftligt meddelande</option>
                        <option value="in_person_record">Anteckning från personligt möte</option>
                      </select>
                    </label>
                    <label>Referens till underlaget
                      <input name="evidence_reference" required maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                    </label>
                    <label>Uppgifter som omfattas (segment, kommaseparerade)
                      <input name="segments" defaultValue={item.disclosed_segments.filter((segment) => !['NAD+FR', 'NAD+DO'].includes(segment)).join(', ')} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                    </label>
                    <fieldset className="md:col-span-2 flex flex-wrap gap-4">
                      <legend className="text-slate-500">Samtycket är</legend>
                      <label><input type="checkbox" name="freely_given" /> frivilligt</label>
                      <label><input type="checkbox" name="specific" /> specifikt</label>
                      <label><input type="checkbox" name="informed" /> informerat</label>
                      <label><input type="checkbox" name="unambiguous" /> otvetydigt</label>
                    </fieldset>
                    <div><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Registrera samtycke</button></div>
                  </form>
                </details>
              ) : null}
            </section>
          )
        })}
      </div>
    </>
  )
}
