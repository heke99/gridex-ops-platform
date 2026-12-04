import Link from 'next/link'
import { notFound } from 'next/navigation'

import AdminHeader from '@/components/admin/AdminHeader'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { ERASURE_CATEGORY_LABELS, erasureErrorMessage, type ErasureCategoryKey } from '@/lib/gdpr/erasure'
import {
  CUSTOMER_RESTRICTION_PERMISSION,
  RESTRICTION_EXCEPTION_GROUNDS,
  RESTRICTION_LIFT_GROUNDS,
  RESTRICTION_OPERATION_LABELS,
  RESTRICTION_REASON_LABELS,
  RESTRICTION_STATUS_LABELS,
} from '@/lib/gdpr/restriction'
import { listRestrictionHandlers, readRestriction } from '@/lib/gdpr/restrictionView'
import { formatAdminDateTime } from '@/lib/ui/format'
import { isUuid } from '@/lib/validation/uuid'
import {
  decideRestrictionLiftAction,
  liftRestrictionAction,
  reassessRestrictionAction,
  recordRestrictionExceptionAction,
  recordRestrictionLiftNoticeAction,
  revokeRestrictionExceptionAction,
} from '../../actions'

export const dynamic = 'force-dynamic'

const OK_MESSAGES: Record<string, string> = {
  restriction_applied: 'Begränsningen gäller. En omprövningsuppgift har lagts i arbetskön.',
  restriction_reassessed: 'Omprövningen registrerades med nytt datum.',
  exception_recorded: 'Undantaget registrerades för behandlingen.',
  exception_revoked: 'Undantaget återkallades.',
  lift_decided: 'Beslutet att häva registrerades. Begränsningen gäller tills den registrerade underrättats och hävningen registrerats.',
  subject_notified: 'Underrättelsen registrerades.',
  restriction_lifted: 'Begränsningen är hävd.',
}

const AUDIT_LABELS: Record<string, string> = {
  'customer_restriction.applied': 'Begränsning tillämpad',
  'customer_restriction.reassessed': 'Omprövad – nytt datum',
  'customer_restriction.exception_recorded': 'Undantag (art. 18.2) registrerat',
  'customer_restriction.exception_revoked': 'Undantag återkallat',
  'customer_restriction.lift_decided': 'Beslut att häva',
  'customer_restriction.subject_notified': 'Den registrerade underrättad (art. 18.3)',
  'customer_restriction.lifted': 'Hävd',
}

const CHANNEL_LABELS: Record<string, string> = {
  letter: 'Brev', email: 'E-post', portal: 'Kundportal', phone: 'Telefon', in_person: 'Personligen', other: 'Annat',
}

function isoDateInDays(days: number): string {
  const date = new Date()
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function GdprRestrictionPage({
  params,
  searchParams,
}: {
  params: Promise<{ restrictionId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const access = await requireAdminPageAccess({ allOf: [CUSTOMER_RESTRICTION_PERMISSION] })
  const { restrictionId } = await params
  const query = await searchParams
  if (!access.companyId || !isUuid(restrictionId)) notFound()
  const [loaded, handlers] = await Promise.all([readRestriction(access.companyId, restrictionId), listRestrictionHandlers(access.companyId)])
  if (!loaded) notFound()
  const { restriction, exceptions, audit } = loaded
  const error = erasureErrorMessage(single(query.error))
  const ok = OK_MESSAGES[single(query.ok) ?? '']
  const inForce = restriction.status !== 'lifted'
  const today = new Date().toISOString().slice(0, 10)
  const maxReassessment = isoDateInDays(730)
  const activeExceptions = exceptions.filter((item) => !item.revoked_at)

  return (
    <>
      <AdminHeader
        title={`Begränsning ${restriction.reference}`}
        subtitle={`Kund ${restriction.customer_number ?? restriction.customer_id} · ${RESTRICTION_STATUS_LABELS[restriction.status] ?? restriction.status}`}
        userEmail={access.email}
      />
      <div className="space-y-6 p-4 text-sm lg:p-6">
        <Link href="/admin/gdpr" className="text-emerald-800 underline">GDPR</Link>
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">{error}</p> : null}
        {ok ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-800">{ok}</p> : null}

        <section aria-labelledby="scope-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="scope-heading" className="text-base font-semibold text-slate-950">Omfattning</h2>
          <dl className="mt-2 grid gap-2 md:grid-cols-2">
            <div><dt className="text-slate-500">Skäl</dt><dd>{RESTRICTION_REASON_LABELS[restriction.reason_code] ?? restriction.reason_code}</dd></div>
            <div><dt className="text-slate-500">Gäller från</dt><dd>{formatAdminDateTime(restriction.effective_from)}</dd></div>
            <div>
              <dt className="text-slate-500">Uppgifter</dt>
              <dd>{restriction.categories.map((key) => ERASURE_CATEGORY_LABELS[key as ErasureCategoryKey]?.label ?? key).join(', ')}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Behandlingar som stoppas</dt>
              <dd>{restriction.operations.map((key) => RESTRICTION_OPERATION_LABELS[key]?.label ?? key).join(', ')}</dd>
            </div>
            <div><dt className="text-slate-500">Gridex roll</dt><dd>{restriction.gridex_role === 'processor' ? 'Personuppgiftsbiträde' : 'Personuppgiftsansvarig'}</dd></div>
            <div><dt className="text-slate-500">Elbolagets instruktion</dt><dd>{restriction.instruction ? `Referens ${restriction.instruction.reference}` : '—'}</dd></div>
            <div><dt className="text-slate-500">Omprövas senast</dt><dd>{inForce ? restriction.reassessment_due : '—'}</dd></div>
          </dl>
          <p className="mt-2 whitespace-pre-wrap text-slate-700">{restriction.reason}</p>
        </section>

        {inForce ? (
          <section aria-labelledby="reassess-heading" className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 id="reassess-heading" className="text-base font-semibold text-slate-950">Omprövning</h2>
            <form action={reassessRestrictionAction} className="mt-3 grid gap-3 md:grid-cols-3">
              <input type="hidden" name="restriction_id" value={restriction.id} />
              <label>Nytt omprövningsdatum
                <input name="reassessment_due" type="date" required min={today} max={maxReassessment} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label>Ansvarig
                <select name="reassessment_responsible" defaultValue="self" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                  <option value="self">Jag</option>
                  {handlers.filter((handler) => handler.userId !== access.userId).map((handler) => (
                    <option key={handler.userId} value={handler.userId}>{handler.label}</option>
                  ))}
                </select>
              </label>
              <label>Bedömning (5–2000 tecken)
                <input name="note" required minLength={5} maxLength={2000} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <div><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Registrera omprövning</button></div>
            </form>
          </section>
        ) : null}

        <section aria-labelledby="exceptions-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="exceptions-heading" className="text-base font-semibold text-slate-950">Undantag enligt art. 18.2</h2>
          <p className="mt-1 text-slate-600">Ett undantag släpper igenom en enda behandling och kräver dokumenterad grund.</p>
          {exceptions.length === 0 ? <p className="mt-2 text-slate-600">Inga undantag.</p> : (
            <ul className="mt-2 space-y-2">
              {exceptions.map((item) => (
                <li key={item.id} className="rounded-lg border border-slate-100 p-2">
                  {RESTRICTION_OPERATION_LABELS[item.operation]?.label ?? item.operation} – {RESTRICTION_EXCEPTION_GROUNDS[item.ground] ?? item.ground}
                  {' '}(referens {item.evidence_reference}, {formatAdminDateTime(item.recorded_at)})
                  {item.revoked_at ? <span className="block text-slate-500">Återkallat {formatAdminDateTime(item.revoked_at)}</span> : null}
                  <span className="block whitespace-pre-wrap text-slate-700">{item.documentation}</span>
                  {!item.revoked_at && inForce ? (
                    <form action={revokeRestrictionExceptionAction} className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="restriction_id" value={restriction.id} />
                      <input type="hidden" name="exception_id" value={item.id} />
                      <label>Orsak (5–500 tecken)
                        <input name="revoke_reason" required minLength={5} maxLength={500} className="mt-1 block rounded-lg border border-slate-300 px-3 py-1.5" />
                      </label>
                      <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5">Återkalla</button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {inForce ? (
            <form action={recordRestrictionExceptionAction} className="mt-3 grid gap-3 md:grid-cols-2">
              <input type="hidden" name="restriction_id" value={restriction.id} />
              <label>Behandling
                <select name="operation" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                  {restriction.operations.filter((key) => !activeExceptions.some((item) => item.operation === key)).map((key) => (
                    <option key={key} value={key}>{RESTRICTION_OPERATION_LABELS[key]?.label ?? key}</option>
                  ))}
                </select>
              </label>
              <label>Grund
                <select name="ground" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                  {Object.entries(RESTRICTION_EXCEPTION_GROUNDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="md:col-span-2">Dokumentation (10–2000 tecken)
                <textarea name="documentation" required minLength={10} maxLength={2000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label>Underlagsreferens
                <input name="evidence_reference" required maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <div className="self-end"><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Registrera undantag</button></div>
            </form>
          ) : null}
        </section>

        <section aria-labelledby="lift-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="lift-heading" className="text-base font-semibold text-slate-950">Hävning (art. 18.3)</h2>
          <p className="mt-1 text-slate-600">
            Hävningen kräver ett dokumenterat beslut och att den registrerade underrättats innan hävningen får verkan.
          </p>
          {restriction.lift_decided_at ? (
            <p className="mt-2">
              Beslut {formatAdminDateTime(restriction.lift_decided_at)}
              {restriction.lift_ground ? ` – grund: ${RESTRICTION_LIFT_GROUNDS[restriction.lift_ground] ?? restriction.lift_ground}` : ''}:{' '}
              <span className="whitespace-pre-wrap">{restriction.lift_rationale}</span>
            </p>
          ) : null}
          {restriction.subject_notified_at ? (
            <p className="mt-1">
              Underrättad {formatAdminDateTime(restriction.subject_notified_at)} via {CHANNEL_LABELS[restriction.subject_notification_channel ?? ''] ?? restriction.subject_notification_channel}
              {restriction.subject_notification_reference ? ` (${restriction.subject_notification_reference})` : ''}.
            </p>
          ) : null}
          {restriction.lifted_at ? <p className="mt-1 font-semibold">Hävd {formatAdminDateTime(restriction.lifted_at)}.</p> : null}

          {restriction.status === 'active' ? (
            <form action={decideRestrictionLiftAction} className="mt-3 grid gap-3 md:grid-cols-2">
              <input type="hidden" name="restriction_id" value={restriction.id} />
              <label className="md:col-span-2">Grund för hävningen
                <select name="lift_ground" required defaultValue="" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                  <option value="" disabled>Välj grund</option>
                  {Object.entries(RESTRICTION_LIFT_GROUNDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="md:col-span-2">Beslut och motivering (10–2000 tecken)
                <textarea name="rationale" required minLength={10} maxLength={2000} rows={2} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              {restriction.gridex_role === 'processor' ? (
                <>
                  <label>Elbolagets instruktion att häva – referens
                    <input name="instruction_reference" required maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                  <label>Instruktionen mottagen
                    <input name="instruction_received_at" type="date" required max={today} defaultValue={today} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
                  </label>
                </>
              ) : null}
              <div><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Besluta om hävning</button></div>
            </form>
          ) : null}

          {restriction.status === 'lift_decided' && !restriction.subject_notified_at ? (
            <form action={recordRestrictionLiftNoticeAction} className="mt-3 grid gap-3 md:grid-cols-3">
              <input type="hidden" name="restriction_id" value={restriction.id} />
              <label>Underrättad (tidpunkt)
                <input name="notified_at" type="datetime-local" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <label>Kanal
                <select name="channel" required className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2">
                  {Object.entries(CHANNEL_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label>Referens (valfri)
                <input name="notice_reference" maxLength={200} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
              </label>
              <div><button type="submit" className="rounded-lg border border-slate-300 px-4 py-2">Registrera underrättelse</button></div>
            </form>
          ) : null}

          {restriction.status === 'lift_decided' && restriction.subject_notified_at ? (
            <form action={liftRestrictionAction} className="mt-3">
              <input type="hidden" name="restriction_id" value={restriction.id} />
              <button type="submit" className="rounded-lg bg-slate-950 px-4 py-2 font-semibold text-white">Häv begränsningen</button>
            </form>
          ) : null}
        </section>

        <section aria-labelledby="audit-heading" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="audit-heading" className="text-base font-semibold text-slate-950">Revisionslogg</h2>
          <ol className="mt-2 space-y-1">
            {audit.map((row, index) => (
              <li key={`${row.action}-${row.created_at}-${index}`}>
                {formatAdminDateTime(row.created_at)} – {AUDIT_LABELS[row.action] ?? row.action}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  )
}
