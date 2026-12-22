import Link from 'next/link'
import { notFound } from 'next/navigation'
import { readReconciliationAttempt } from '@/lib/ediel/outbox/readReconciliationAttempt'
import { readWithdrawalWatchForOutbox, withdrawalFeedback, withdrawalReviewText, type WithdrawalWatch } from '@/lib/ediel/sla/withdrawalWatch'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { formatAdminDateTime } from '@/lib/ui/format'
import { recordWithdrawalFactAction } from './actions'

const dispositions = {
  not_recorded: 'Ingen matchande post i transportjournalen.',
  ambiguous: 'Flera journalposter matchar. Försöket behöver manuell avstämning.',
  prepared: 'Försöket förbereddes. Inget transportinträde är dokumenterat.',
  entered: 'Försöket gick in i transporten. Kontrollera utfallet i journalen.',
  provider_accepted: 'SMTP accepterade försöket. Mottagarleverans och affärssvar avstäms separat.',
} as const

export const dynamic = 'force-dynamic'

const FIELD = 'mt-1 block w-full rounded border border-slate-300 px-3 py-2 text-sm'
const OUTCOMES = { received: 'Motparten har tagit emot meddelandet', missing: 'Motparten saknar meddelandet', unknown: 'Motparten kunde inte svara' } as const

function OffsetChoice({ id }: { id: string }) {
  return <label htmlFor={id}>Om klockslaget inträffar två gånger
    <select id={id} name="offset" defaultValue="" className={FIELD}><option value="">Välj automatiskt</option><option value="120">Sommartid</option><option value="60">Vintertid</option></select>
  </label>
}

/** PROV.A27: kontakten, avtalsfristen och bedömningen. Ingen knapp här sänder något. */
function WithdrawalSection({ watch, outboxId, attemptId, feedback, ok }: { watch: WithdrawalWatch | null; outboxId: string; attemptId: string; feedback: string | null; ok: boolean }) {
  if (!watch) return <section aria-labelledby="withdrawal"><h2 id="withdrawal" className="text-lg font-semibold">Återkallelse</h2>
    <p>Ingen bevakning finns för sändningen. En CONTRL har ingen mottagningsbekräftelse. För övriga meddelanden öppnas bevakningen inom en minut.</p></section>
  const ids = <><input type="hidden" name="outboxId" value={outboxId} /><input type="hidden" name="attemptId" value={attemptId} /></>
  return <section aria-labelledby="withdrawal" className="max-w-3xl space-y-4">
    <h2 id="withdrawal" className="text-lg font-semibold">Återkallelse enligt EDI-avtalet</h2>
    {feedback ? <p role={ok ? 'status' : 'alert'} className="rounded border p-3 text-sm font-semibold">{feedback}</p> : null}
    <p role={watch.review.state === 'review_now' ? 'alert' : 'status'} className="rounded border p-3 text-sm font-semibold">{withdrawalReviewText(watch.review)}</p>
    <dl className="space-y-2 text-sm">
      <div><dt className="font-semibold">Försök i bevakningen</dt><dd>{watch.attempts.length}</dd></div>
      <div><dt className="font-semibold">Svar från motparten</dt><dd>{watch.acknowledgedAt ? `Mottaget ${formatAdminDateTime(watch.acknowledgedAt)}` : 'Inget kopplat svar'}</dd></div>
      <div><dt className="font-semibold">Avtalsfrist</dt><dd>{watch.deadline ? `${formatAdminDateTime(watch.deadline.expiresAt)} · ${watch.deadline.agreementReference}` : 'Inte registrerad'}</dd></div>
      <div><dt className="font-semibold">Kontakt</dt><dd>{watch.contact ? `${formatAdminDateTime(watch.contact.contactedAt)} · ${watch.contact.counterpartyContact} · ${OUTCOMES[watch.contact.outcome]} · ${watch.contact.reference}` : 'Inte registrerad'}</dd></div>
    </dl>
    <form action={recordWithdrawalFactAction} className="grid gap-3 rounded border p-4 text-sm md:grid-cols-2">
      {ids}<input type="hidden" name="kind" value="contact" />
      <h3 className="font-semibold md:col-span-2">Registrera kontakt med motparten</h3>
      <label htmlFor="contactedAt">Kontakten togs (svensk tid)<input id="contactedAt" name="contactedAt" type="datetime-local" required className={FIELD} /></label>
      <label htmlFor="counterpartyContact">Kontakt hos motparten<input id="counterpartyContact" name="counterpartyContact" required maxLength={500} className={FIELD} /></label>
      <label htmlFor="reference">Ärendereferens<input id="reference" name="reference" required maxLength={500} className={FIELD} /></label>
      <label htmlFor="outcome">Motpartens besked<select id="outcome" name="outcome" required defaultValue="" className={FIELD}><option value="" disabled>Välj besked</option>
        {Object.entries(OUTCOMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label htmlFor="reportedReceivedAt">Uppgiven mottagningstid, om meddelandet är mottaget<input id="reportedReceivedAt" name="reportedReceivedAt" type="datetime-local" className={FIELD} /></label>
      <OffsetChoice id="contact-offset" />
      <button type="submit" className="w-fit rounded bg-slate-950 px-4 py-2 font-semibold text-white">Spara kontakt</button>
    </form>
    <form action={recordWithdrawalFactAction} className="grid gap-3 rounded border p-4 text-sm md:grid-cols-2">
      {ids}<input type="hidden" name="kind" value="deadline" />
      <h3 className="font-semibold md:col-span-2">Registrera avtalsfrist</h3>
      <label htmlFor="expiresAt">Fristen går ut (svensk tid)<input id="expiresAt" name="expiresAt" type="datetime-local" required className={FIELD} /></label>
      <label htmlFor="agreementReference">Avtal och punkt som fristen följer av<input id="agreementReference" name="agreementReference" required maxLength={500} className={FIELD} /></label>
      <label htmlFor="prescribed">Särskilt meddelande för återkallelse<select id="prescribed" name="prescribed" required defaultValue="" className={FIELD}><option value="" disabled>Välj</option>
        <option value="yes">Ja, anvisningarna föreskriver ett meddelande</option><option value="no">Nej, återkallelsen görs per e-post</option></select></label>
      <OffsetChoice id="deadline-offset" />
      <button type="submit" className="w-fit rounded bg-slate-950 px-4 py-2 font-semibold text-white">Spara avtalsfrist</button>
    </form>
  </section>
}

export default async function EdielOutboxAttemptPage({ params, searchParams }: {
  params: Promise<{ id: string; attemptId: string }>
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const route = await params
  const attempt = await readReconciliationAttempt(route)
  if (!attempt) notFound()
  const operator = await requirePlatformAdminAccess()
  const { companyId } = await getOperationalCompanyScope(operator.userId)
  const found = await readWithdrawalWatchForOutbox({ outboxId: route.id, companyId })
  const query = await searchParams
  if (!Object.hasOwn(dispositions, attempt.journalStatus)) throw new Error('ediel_outbox_reconciliation_attempt_invalid')
  const state = dispositions[attempt.journalStatus as keyof typeof dispositions]
  return <main className="space-y-3 p-6">
    <Link href="/admin/ediel/outbox#avstamningsbehov" prefetch={false} className="underline">Tillbaka till utkorgen</Link>
    <h1 className="text-xl font-semibold">Sändningsförsök</h1>
    <p>{state}</p>
    <dl>
      <dt>Köförsök</dt><dd>{attempt.attemptId}</dd>
      {attempt.journalId ? <><dt>Transportjournalens ID</dt><dd>{attempt.journalId}</dd></> : null}
      {attempt.enteredAt ? <><dt>Transportinträde</dt><dd>{attempt.enteredAt}</dd></> : null}
      {attempt.observedAt ? <><dt>Observerat utfall</dt><dd>{attempt.observedAt}</dd></> : null}
    </dl>
    <WithdrawalSection watch={found?.watch ?? null} outboxId={route.id} attemptId={attempt.attemptId}
      feedback={withdrawalFeedback(typeof query?.message === 'string' ? query.message : null)} ok={query?.status === 'ok'} />
  </main>
}
