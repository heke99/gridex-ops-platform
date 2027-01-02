import { adminProblem } from '@/lib/admin/adminProblem'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { DiagnosticDetails, operatorLabel, operatorNotice } from '@/components/admin/ediel/OperatorFeedback'
import Link from 'next/link'
import { closeWrongRecipientContrl } from './manualActions'
import ManualResponses from './ManualResponses'
import { listManualResponses } from '@/lib/ediel/operations/manualResponses'
import { countOldE66Replies, listStuckE66, stuckE66Notice } from '@/lib/ediel/operations/stuckE66'
import StuckE66 from './StuckE66'
import AdminHeader from '@/components/admin/AdminHeader'
import { isPlatformAdminContext, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { getEdielAutomationDashboard } from '@/lib/ediel/operations/automationDashboard'
import { heldPackagingFeedback, listHeldPackagingContrls, type HeldPackagingContrl } from '@/lib/ediel/ack/heldPackagingContrl'
import { listUnattributedCases, listUnattributedNotices, SMTP_MAILBOX_DOWN_ISSUE_TYPE, WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE, WRONG_RECIPIENT_NOTICE_ISSUE_TYPE, type UnattributedCase, type UnattributedNotice } from '@/lib/ediel/operations/unattributedNotices'
import { UNREADABLE_MAIL_ISSUE_TYPE } from '@/lib/inbound-mail/unreadableMailCase'
import { readAlarmMailStatus } from '@/lib/ediel/operations/alarmMail'
import { formatAdminDateTime, formatStatusLabel } from '@/lib/ui/format'
import { releaseHeldPackagingContrlAction, resolveWrongRecipientNoticeAction } from './actions'

export const dynamic = 'force-dynamic'

function text(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function dateText(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : formatSwedishTime(date)
}

/** R-ALLM-X-063: original utan bolag. Visas för plattformen oavsett vilket bolag som är valt. */
function UnattributedNotices({ items }: { items: UnattributedNotice[] | null }) {
  if (items?.length === 0) return null
  return (
    <section id="original-utan-bolag" aria-labelledby="original-utan-bolag-rubrik" className="space-y-3 rounded-3xl border border-red-200 bg-red-50 p-5 text-red-950 shadow-sm">
      <h2 id="original-utan-bolag-rubrik" className="text-lg font-black">Original utan bolag med hotad svarstid</h2>
      <p>Plattformsadministratören följer upp mejlet tills mottagaren har klarlagts.</p>
      {items === null ? <p role="alert">{adminProblem('GX-EDIEL-UNRESOLVED-01', 'Original utan bolag kunde inte läsas.')}</p> : items.map((item) => (
        <article key={item.id} role="alert" className="rounded-2xl border border-red-200 bg-white p-4 text-sm">
          <p className="font-semibold">{text(item.reason)} {item.dueAt ? `Svaret ska vara sänt senast ${formatAdminDateTime(item.dueAt)}.` : 'Svarsfristen kunde inte räknas. Kontrollera mottagningstiden.'}</p>
          <p className="mt-2 text-xs text-slate-500">Meddelande: {text(item.messageCode)} · Miljö: {operatorLabel(item.environment, 'Okänd miljö')} · {dateText(item.createdAt)}</p>
          {item.mailId ? <p className="mt-3"><Link className="font-bold underline" href={`/admin/inbound-mail/${item.mailId}`}>Öppna mejlet</Link></p> : null}
        </article>
      ))}
    </section>
  )
}

/** Ärenden utan känt bolag, till exempel oläsbara mejl. Visas för plattformen oavsett vilket bolag som är valt. */
function UnattributedCases({ cases }: { cases: { items: UnattributedCase[]; total: number } | null }) {
  if (cases?.items.length === 0) return null
  return (
    <section id="arenden-utan-bolag" aria-labelledby="arenden-utan-bolag-rubrik" className="space-y-3 rounded-3xl border border-amber-200 bg-amber-50 p-5 text-amber-950 shadow-sm">
      <h2 id="arenden-utan-bolag-rubrik" className="text-lg font-black">Ärenden utan bolag{cases ? ` (${cases.total})` : ''}</h2>
      <p>Plattformsadministratören följer upp ärendet. Underrätta avsändaren direkt vid fel mottagare.</p>
      {cases && cases.total > cases.items.length ? <p className="text-sm">De {cases.items.length} äldsta visas.</p> : null}
      {cases === null ? <p role="alert">{adminProblem('GX-EDIEL-UNRESOLVED-02', 'Ärenden utan bolag kunde inte läsas.')}</p> : cases.items.map((item) => (
        <article key={item.id} className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-amber-200 bg-white p-4 text-sm">
          <div>
            <p className="font-semibold">{item.contrlVersion ? 'Granska motpartens CONTRL vid fel mottagare.' : item.reason ?? 'Säker automatisk matchning saknas.'}</p>
            {item.issueType === UNREADABLE_MAIL_ISSUE_TYPE || item.issueType === 'ediel_unmatched_ack' || item.issueType === WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE ? <p>Ingen fastställd frist</p> : null}
            <p className="mt-2 text-xs text-slate-500">{item.issueType} · Miljö: {operatorLabel(item.environment, 'Okänd miljö')} · {dateText(item.createdAt)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {item.issueType === WRONG_RECIPIENT_NOTICE_ISSUE_TYPE || item.issueType === WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE ? (
              <form action={resolveWrongRecipientNoticeAction}>
                <input type="hidden" name="id" value={item.id} />
                <button type="submit" className="rounded-2xl border border-slate-950 px-4 py-2 text-sm font-bold text-slate-950">{item.issueType === WRONG_RECIPIENT_NOTICE_ISSUE_TYPE ? 'Avsändaren är underrättad' : 'Mejlet är hanterat'}</button>
              </form>
            ) : null}
            {item.contrlVersion ? <form action={closeWrongRecipientContrl}>
              <input type="hidden" name="itemId" value={item.id} />
              <input type="hidden" name="version" value={item.contrlVersion} />
              <label>Skäl utan personuppgifter<textarea className="block rounded border" name="note" maxLength={1000} required /></label>
              <button type="submit" className="font-bold underline">Avsluta granskningen</button>
            </form> : null}
            <CaseLink issueType={item.issueType} mailId={item.mailId} messageId={item.messageId} />
          </div>
        </article>
      ))}
    </section>
  )
}

/** Ett oläsbart mejl och ett mejl som ligger kvar granskas på mejlets egen sida. Övriga ärenden öppnas på meddelandet. */
function CaseLink({ issueType, mailId, messageId }: { issueType: unknown; mailId: unknown; messageId: unknown }) {
  const className = 'rounded-2xl bg-slate-950 px-4 py-2 text-sm font-bold text-white'
  if ((issueType === UNREADABLE_MAIL_ISSUE_TYPE || issueType === WRONG_RECIPIENT_MAIL_KEPT_ISSUE_TYPE || issueType === 'ediel_unmatched_ack') && typeof mailId === 'string' && mailId) return <Link className={className} href={`/admin/inbound-mail/${mailId}`}>Öppna mejlet</Link>
  if (issueType === SMTP_MAILBOX_DOWN_ISSUE_TYPE) return <Link className={className} href="/admin/ediel/outbox">Öppna utkorgen</Link>
  return typeof messageId === 'string' && messageId ? <Link className={className} href={`/admin/ediel/messages/${messageId}`}>Öppna meddelande</Link> : null
}

/** NY.54, PROV.A14: en fil med flera meddelanden hålls. Listan visar filens tekniska kvittens. */
function HeldPackaging({ items, feedback, ok }: { items: HeldPackagingContrl[] | null; feedback: string | null; ok: boolean }) {
  return (
    <section id="hallna-utbyten" aria-labelledby="hallna-utbyten-rubrik" className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 id="hallna-utbyten-rubrik" className="text-lg font-black text-slate-950">Hållna utbyten med planerad mottagningskvitto</h2>
      <p className="text-sm text-slate-700">Filen innehåller flera meddelanden och hålls. Kvittensen köas automatiskt när exakt ett bolag äger mottagaradressen. Annars köar du den här när felet är rättat. Beslutet köar bara den tekniska kvittensen. Det ger ingen affärseffekt och tilldelar inget bolag.</p>
      {feedback ? <p role={ok ? 'status' : 'alert'} className={`rounded-2xl border p-3 text-sm font-semibold ${ok ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-red-200 bg-red-50 text-red-950'}`}>{feedback}</p> : null}
      {items === null ? <p role="alert">{adminProblem('GX-EDIEL-UNRESOLVED-03', 'De hållna utbytena kunde inte läsas.')}</p> : items.length === 0 ? <p>Inga hållna utbyten.</p> : items.map((item) => (
        <article key={item.inboundEmailMessageId} className="space-y-2 rounded-2xl border border-slate-200 p-4 text-sm">
          <p className="font-bold text-slate-950">{item.senderEdielId} till {item.receiverEdielId} · Referens {text(item.interchangeReference)} · {item.environment === 'production' ? 'Produktion' : 'Test'}</p>
          <p>Mottaget {dateText(item.receivedAt)} · Planerad mottagningskvitto: {item.outcome === 'positive' ? 'godkänd syntax (UCI 1)' : `avvisad syntax (UCI 4)${item.rejectingDefectIds.length ? ` · ${item.rejectingDefectIds.join(', ')}` : ''}`}</p>
          {item.queued ? <p role="status">Kvittensen är skapad. Köstatus: {formatStatusLabel(item.queued.outboxStatus, 'Saknas i kön', 'Okänd')}. <Link className="underline" href={`/admin/ediel/messages/${item.queued.ackMessageId}`}>Öppna kvittensen</Link></p> : null}
          {!item.queued || !item.queued.outboxStatus ? (
            <form action={releaseHeldPackagingContrlAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="inboundEmailMessageId" value={item.inboundEmailMessageId} />
              <input type="hidden" name="planSha256" value={item.planSha256} />
              <label htmlFor={`note-${item.inboundEmailMessageId}`} className="font-semibold">Motivering till beslutet
                <input id={`note-${item.inboundEmailMessageId}`} name="decisionNote" required minLength={5} maxLength={1000} className="mt-1 block w-80 max-w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" />
              </label>
              <button type="submit" className="rounded-2xl bg-slate-950 px-4 py-2 font-bold text-white">{item.released ? 'Slutför beslutet' : 'Köa kvittensen'}</button>
            </form>
          ) : null}
        </article>
      ))}
    </section>
  )
}

export default async function EdielUnresolvedPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const context = await requirePlatformAdminAccess()
  const query = await searchParams
  const [notices, cases, held, alarmMail] = await Promise.all([
    listUnattributedNotices().catch(() => null), listUnattributedCases().catch(() => null), listHeldPackagingContrls().catch(() => null), readAlarmMailStatus().catch(() => null)])
  const isPlatformAdmin = isPlatformAdminContext(context)
  const companyScope = await getOperationalCompanyScope(context.userId)
  const selected = isPlatformAdmin && context.companyId && context.companyId === companyScope.companyId ? context.companyId : null
  const responsePage = typeof query?.responses === 'string' && /^[1-9]\d{0,6}$/.test(query.responses) ? Number(query.responses) : 1
  const responses = selected ? await listManualResponses(selected,responsePage).catch(() => null) : null
  const [stuck, oldReplies] = selected ? await Promise.all([
    listStuckE66(selected).catch(() => null), countOldE66Replies(selected).catch(() => null),
  ]) : [null, 0]
  const dashboard = await getEdielAutomationDashboard({ companyId: companyScope.companyId, limit: 100 })

  // Utan valt bolag innehåller listan även raderna i avsnitten ovanför. Visa varje ärende en gång.
  const shownAbove = new Set([...(notices ?? []), ...(cases?.items ?? [])].map((item) => item.id))
  const unresolved = dashboard.unresolvedItems.filter((item) => !shownAbove.has(String(item.id)))
  const unresolvedOpen = dashboard.metrics.unresolvedOpen
  const traceManualReviews = dashboard.decisionTraces.filter((row) => {
    const decision = String(row.decision ?? '').toLowerCase()
    return decision.includes('manual') || row.can_auto_send === false
  })
  // Exact failed/blocked total in the selected company (OPS-1711-26), never a row sample.
  const outboxStops = dashboard.metrics.outboxFailed
  const criticalSlaCount = dashboard.metrics.slaCritical

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Osäkra matchningar"
        subtitle="Meddelanden där bolag, sändningsväg, kund eller mätpunkt inte kunde avgöras säkert. De skickas inte automatiskt."
        userEmail={context.email}
        workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
        workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
      />
      <main className="space-y-6 p-8">
        <section className="grid gap-4 md:grid-cols-4">
          <div className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-amber-950"><p className="text-xs font-black uppercase tracking-[0.18em]">Osäkra matchningar</p><p className="mt-2 text-3xl font-black">{unresolvedOpen ?? 'Okänt'}</p></div>
          <div className="rounded-3xl border border-amber-200 bg-white p-5 text-slate-950"><p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Manuella beslut</p><p className="mt-2 text-3xl font-black">{traceManualReviews.length}</p></div>
          <Link href="/admin/ediel/outbox" className="rounded-3xl border border-red-200 bg-red-50 p-5 text-red-950"><p className="text-xs font-black uppercase tracking-[0.18em]">Stopp i utkorgen</p><p className="mt-2 text-3xl font-black">{outboxStops ?? 'Okänt'}</p></Link>
          <Link href="/admin/ediel/automation" className={`rounded-3xl border bg-white p-5 text-slate-950 ${criticalSlaCount ? 'border-red-200' : 'border-slate-200'}`}>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">SLA kritisk</p>
            <p className="mt-2 text-3xl font-black">{criticalSlaCount ?? 'Okänt'}</p>
          </Link>
        </section>

        {dashboard.warnings.length > 0 ? <section role="status" className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-sm font-semibold text-amber-950">{dashboard.warnings.join(' · ')}</section> : null}

        <div className="flex flex-wrap gap-2 text-sm font-bold">
          <Link className="rounded-full border border-slate-200 bg-white px-3 py-1 text-slate-700 hover:bg-slate-50" href="/admin/ediel/portal-feedback">Portalfeedback</Link>
          {isPlatformAdmin || companyScope.companyId ? (
            <Link className="rounded-full border border-slate-200 bg-white px-3 py-1 text-slate-700 hover:bg-slate-50" href="/admin/ediel/automation#avslutade-fristbrott">Avslutade fristbrott</Link>
          ) : null}
        </div>

        {alarmMail && (!alarmMail.recipientEmail || !alarmMail.sendingCompanyId) ? (
          <p role="alert" className="rounded-3xl border border-red-200 bg-red-50 p-5 text-sm font-semibold text-red-950">
            Larm om original utan bolag har ingen e-postmottagare och visas bara här. <Link className="underline" href="/admin/ediel/settings#larm-via-epost">Ange en larmadress</Link>
          </p>
        ) : null}
        <UnattributedNotices items={notices} />
        <UnattributedCases cases={cases} />
        {selected ? <ManualResponses items={responses} companyId={selected} /> : <p>Välj ett bolag för att granska stoppade svar.</p>}
        {selected ? <StuckE66 items={stuck} oldReplies={oldReplies} companyId={selected} notice={stuckE66Notice(query?.e66)} /> : null}
        <HeldPackaging items={held} feedback={heldPackagingFeedback(typeof query?.message === 'string' ? query.message : null)} ok={query?.status === 'ok'} />

        <section className="space-y-4">
          {unresolvedOpen === 0 && cases?.items.length === 0 ? <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-950"><h2 className="font-black">Inga osäkra matchningar just nu.</h2></div> : null}
          {unresolved.map((item) => {
            const messageId = item.source_message_id ?? item.ediel_message_id
            return (
              <article key={text(item.id)} className="rounded-3xl border border-amber-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-900">{operatorLabel(item.issue_type, 'Osäker matchning')} · {operatorLabel(item.status)}</span>
                    <h2 className="mt-3 text-lg font-black text-slate-950">Behöver granskas</h2>
                    <p className="mt-2 text-sm font-medium leading-6 text-slate-700">{item.issue_type === UNREADABLE_MAIL_ISSUE_TYPE
                      ? operatorNotice(item.reason, 'Öppna mejlet och kontrollera varför det inte kunde läsas.')
                      : 'Kontrollera kopplingen till bolaget och ärendet innan du går vidare.'}</p>
                    <DiagnosticDetails allowed={isPlatformAdmin}>{text(item.issue_type)} · {text(item.status)}</DiagnosticDetails>
                  </div>
                  <CaseLink issueType={item.issue_type} mailId={item.inbound_email_message_id} messageId={messageId} />
                </div>
                <p className="mt-3 text-xs text-slate-500">Bolag: {text(item.company_id)} · Miljö: {operatorLabel(item.environment, 'Okänd miljö')} · {dateText(item.created_at)}</p>
              </article>
            )
          })}
        </section>
      </main>
    </div>
  )
}
