import Link from 'next/link'
import { notFound } from 'next/navigation'
import { readReconciliationAttempt } from '@/lib/ediel/outbox/readReconciliationAttempt'
import { readResendContactForOutbox, readWithdrawalWatchForOutbox, withdrawalFeedback, withdrawalReviewText, type ResendContactCase, type WithdrawalContact, type WithdrawalWatch } from '@/lib/ediel/sla/withdrawalWatch'
import { readRequeueReadiness, requeueFeedback, requeueText, type RequeueReadiness } from '@/lib/ediel/outbox/requeueReadiness'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { formatAdminDateTime } from '@/lib/ui/format'
import { contrlDecisionFeedback, readContrlAfterResend, type ContrlAfterResend } from '@/lib/ediel/outbox/contrlAfterResend'
import { decideContrlAfterResendAction, recordWithdrawalFactAction, requeueAttemptAction } from './actions'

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

const CHANNELS: Record<WithdrawalContact['channel'], string> = { phone: 'Telefon', email: 'E-post', ediel_portal: 'Edielportalen', other: 'Annat sätt' }

function contactText(contact: WithdrawalContact | null) {
  if (!contact) return 'Inte registrerad'
  return [formatAdminDateTime(contact.contactedAt), CHANNELS[contact.channel], contact.counterpartyContact, OUTCOMES[contact.outcome], contact.confirmation, contact.resendAgreed ? 'Ny sändning godkänd' : null, contact.reference].filter(Boolean).join(' · ')
}

function OffsetChoice({ id }: { id: string }) {
  return <label htmlFor={id}>Om klockslaget inträffar två gånger
    <select id={id} name="offset" defaultValue="" className={FIELD}><option value="">Välj automatiskt</option><option value="120">Sommartid</option><option value="60">Vintertid</option></select>
  </label>
}

/** IN.14: vem (den inloggade), när, hur, med vem och vad som bekräftades. */
function ContactForm({ outboxId, attemptId }: { outboxId: string; attemptId: string }) {
  return <form action={recordWithdrawalFactAction} className="grid gap-3 rounded border p-4 text-sm md:grid-cols-2">
    <input type="hidden" name="outboxId" value={outboxId} /><input type="hidden" name="attemptId" value={attemptId} /><input type="hidden" name="kind" value="contact" />
    <h3 className="font-semibold md:col-span-2">Registrera kontakt med motparten</h3>
    <label htmlFor="contactedAt">Kontakten togs (svensk tid)<input id="contactedAt" name="contactedAt" type="datetime-local" required className={FIELD} /></label>
    <label htmlFor="channel">Kontaktsätt<select id="channel" name="channel" required defaultValue="" className={FIELD}><option value="" disabled>Välj kontaktsätt</option>
      {Object.entries(CHANNELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label htmlFor="counterpartyContact">Kontakt hos motparten<input id="counterpartyContact" name="counterpartyContact" required maxLength={500} className={FIELD} /></label>
    <label htmlFor="reference">Ärendereferens<input id="reference" name="reference" required maxLength={500} className={FIELD} /></label>
    <label htmlFor="outcome">Motpartens besked<select id="outcome" name="outcome" required defaultValue="" className={FIELD}><option value="" disabled>Välj besked</option>
      {Object.entries(OUTCOMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label htmlFor="reportedReceivedAt">Uppgiven mottagningstid, om meddelandet är mottaget<input id="reportedReceivedAt" name="reportedReceivedAt" type="datetime-local" className={FIELD} /></label>
    <label htmlFor="confirmation" className="md:col-span-2">Vad motparten bekräftade<textarea id="confirmation" name="confirmation" required minLength={3} maxLength={500} rows={2} className={FIELD} /></label>
    <label className="flex items-start gap-2 md:col-span-2"><input type="checkbox" name="resendAgreed" value="yes" className="mt-1" />Motparten har godkänt att filen sänds igen. Det krävs för mätvärden.</label>
    <OffsetChoice id="contact-offset" />
    <button type="submit" className="w-fit rounded bg-slate-950 px-4 py-2 font-semibold text-white">Spara kontakt</button>
  </form>
}

/** NY.03: omsändningen är inaktiv med ett skäl tills en giltig kontakt är registrerad. Databasen prövar kravet igen. */
function RequeueSection({ requeue, outboxId, attemptId, feedback, ok }: { requeue: RequeueReadiness | null; outboxId: string; attemptId: string; feedback: string | null; ok: boolean }) {
  if (!requeue || requeue.denied) return <section aria-labelledby="omsandning" className="max-w-3xl space-y-3">
    <h2 id="omsandning" className="text-lg font-semibold">Köa om meddelandet</h2>
    {feedback ? <p role={ok ? 'status' : 'alert'} className="rounded border p-3 text-sm font-semibold">{feedback}</p> : null}
    {requeue ? <p className="text-sm">{requeueText('membership_required')}</p> : null}
  </section>
  const { blocker, correctionMessageId } = requeue
  return <section aria-labelledby="omsandning" className="max-w-3xl space-y-3">
    <h2 id="omsandning" className="text-lg font-semibold">Köa om meddelandet</h2>
    {feedback ? <p role={ok ? 'status' : 'alert'} className="rounded border p-3 text-sm font-semibold">{feedback}</p> : null}
    <p id="requeue-state" className="text-sm">{blocker ? requeueText(blocker) : 'Motparten har bekräftat att meddelandet saknas. Samma innehåll köas om.'}</p>
    {correctionMessageId ? <Link href={`/admin/ediel/prodat-recovery?originalMessageId=${correctionMessageId}`} prefetch={false} className="text-sm underline">Rätta meddelandet efter ett negativt svar</Link> : null}
    <form action={requeueAttemptAction}><fieldset disabled={blocker !== null} className="grid gap-3 rounded border p-4 text-sm disabled:opacity-60">
      <input type="hidden" name="outboxId" value={outboxId} /><input type="hidden" name="attemptId" value={attemptId} />
      <label htmlFor="requeue-reason">Varför meddelandet köas om<input id="requeue-reason" name="reason" required minLength={3} maxLength={500} className={FIELD} /></label>
      <button type="submit" aria-describedby="requeue-state" className="w-fit rounded bg-slate-950 px-4 py-2 font-semibold text-white disabled:cursor-not-allowed">Köa om</button>
    </fieldset></form>
  </section>
}

/** NY.03: den första filen kan ha tagits emot. Inget räknas som avvisat förrän en person har avgjort svaret. */
function ContrlSection({ cases, outboxId, attemptId, feedback, ok }: { cases: ContrlAfterResend[]; outboxId: string; attemptId: string; feedback: string | null; ok: boolean }) {
  if (cases.length === 0) return null
  return <section aria-labelledby="nekande-svar" className="max-w-3xl space-y-3">
    <h2 id="nekande-svar" className="text-lg font-semibold">Nekande mottagningskvitto efter ny sändning</h2>
    {feedback ? <p role={ok ? 'status' : 'alert'} className="rounded border p-3 text-sm font-semibold">{feedback}</p> : null}
    <p className="text-sm">Samma fil har sänts två gånger. Den första kan ha tagits emot ändå, och då avvisar mottagaren den andra som en dubblett. Kontakta motparten innan du svarar. Tills dess räknas inget som avvisat.</p>
    {cases.map(({ ackMessageId, decision, unfinished }) => <form key={ackMessageId} action={decideContrlAfterResendAction} className="grid gap-3 rounded border p-4 text-sm">
      <Link href={`/admin/messages/${ackMessageId}`} prefetch={false} className="w-fit underline">Öppna svaret</Link>
      <input type="hidden" name="outboxId" value={outboxId} /><input type="hidden" name="attemptId" value={attemptId} /><input type="hidden" name="ackMessageId" value={ackMessageId} />
      {decision ? <><p><span className="font-semibold">Avgjort: </span>{decision.outcome === 'first_received' ? 'Den första filen togs emot' : 'Motparten avvisar meddelandet'} · {decision.note}</p>
        {unfinished ? <><p role="alert">Avvisningen är inte genomförd än.</p><input type="hidden" name="decision" value="rejected" /><input type="hidden" name="note" value={decision.note} />
          <button type="submit" className="w-fit rounded bg-slate-950 px-4 py-2 font-semibold text-white">Slutför avvisningen</button></> : null}</> : <>
        <label htmlFor={`decision-${ackMessageId}`}>Motpartens besked<select id={`decision-${ackMessageId}`} name="decision" required defaultValue="" className={FIELD}><option value="" disabled>Välj besked</option>
          <option value="first_received">Den första filen togs emot</option><option value="rejected">Meddelandet avvisas</option></select></label>
        <label htmlFor={`note-${ackMessageId}`}>Vad motparten sa<input id={`note-${ackMessageId}`} name="note" required minLength={3} maxLength={500} className={FIELD} /></label>
        <button type="submit" className="w-fit rounded bg-slate-950 px-4 py-2 font-semibold text-white">Avgör svaret</button></>}
    </form>)}
  </section>
}

/** PROV.A27: kontakten, avtalsfristen och bedömningen. Inget här sänder något. */
function WithdrawalSection({ watch, resend, outboxId, attemptId, feedback, ok }: { watch: WithdrawalWatch | null; resend: ResendContactCase | null; outboxId: string; attemptId: string; feedback: string | null; ok: boolean }) {
  if (!watch && resend) return <section aria-labelledby="withdrawal" className="max-w-3xl space-y-4"><h2 id="withdrawal" className="text-lg font-semibold">Kontakt före ny sändning</h2>
    {feedback ? <p role={ok ? 'status' : 'alert'} className="rounded border p-3 text-sm font-semibold">{feedback}</p> : null}
    <p className="text-sm">Meddelandet kan ha lämnat oss utan att vi vet om det kom fram. Det kan köas om först när motparten har bekräftat att det saknas.</p>
    <p className="text-sm"><span className="font-semibold">Kontakt: </span>{contactText(resend.contact)}</p>
    <ContactForm outboxId={outboxId} attemptId={attemptId} /></section>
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
      <div><dt className="font-semibold">Kontakt</dt><dd>{contactText(watch.contact)}</dd></div>
    </dl>
    <ContactForm outboxId={outboxId} attemptId={attemptId} />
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
  const resend = found ? null : await readResendContactForOutbox({ outboxId: route.id, companyId })
  // Åtgärden gäller bara det valda bolaget. Utan medlemskap och rätt att sända visas kravet i stället för knappen.
  const requeue = companyId && operator.companyId === companyId
    ? await readRequeueReadiness({ companyId, outboxId: route.id, actorUserId: operator.userId }) : { denied: true as const }
  const query = await searchParams
  const message = typeof query?.message === 'string' ? query.message : null
  const requeueAnswer = requeueFeedback(message), contrlAnswer = contrlDecisionFeedback(message)
  const contrlCases = companyId && operator.companyId === companyId ? await readContrlAfterResend({ companyId, outboxId: route.id }) : []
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
    <ContrlSection cases={contrlCases} outboxId={route.id} attemptId={attempt.attemptId} feedback={contrlAnswer} ok={query?.status === 'ok'} />
    <WithdrawalSection watch={found?.watch ?? null} resend={resend?.attemptId === attempt.attemptId ? resend : null} outboxId={route.id} attemptId={attempt.attemptId}
      feedback={requeueAnswer || contrlAnswer ? null : withdrawalFeedback(message)} ok={query?.status === 'ok'} />
    {requeue || requeueAnswer ? <RequeueSection requeue={requeue} outboxId={route.id} attemptId={attempt.attemptId} feedback={requeueAnswer} ok={query?.status === 'ok'} /> : null}
  </main>
}
