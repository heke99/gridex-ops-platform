import { adminProblem } from '@/lib/admin/adminProblem'
import { edielMessageTypeLabel } from '@/lib/ediel/businessLabels'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { DiagnosticDetails, operatorLabel } from '@/components/admin/ediel/OperatorFeedback'
import Link from 'next/link'
import type { ReactNode } from 'react'
import AdminHeader from '@/components/admin/AdminHeader'
import { isPlatformAdminContext, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { countUnattributedItems } from '@/lib/ediel/operations/unattributedNotices'
import { getEdielAutomationDashboard, type ClosedSlaBreach, type EdielAutomationRow } from '@/lib/ediel/operations/automationDashboard'

export const dynamic = 'force-dynamic'

function text(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function dateText(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : formatSwedishTime(date)
}

function tone(status: unknown): string {
  const value = String(status ?? '').toLowerCase()
  if (['sent', 'completed', 'success', 'tenant_resolved'].includes(value)) return 'border-emerald-200 bg-emerald-50 text-emerald-800'
  if (['queued', 'prepared', 'running', 'manual_review', 'warning'].includes(value)) return 'border-amber-200 bg-amber-50 text-amber-900'
  if (['failed', 'blocked', 'expired', 'error'].includes(value)) return 'border-red-200 bg-red-50 text-red-900'
  return 'border-slate-200 bg-slate-50 text-slate-700'
}

function Metric({ label, value, href, severity = 'neutral' }: { label: string; value: number | null; href?: string; severity?: 'neutral' | 'ok' | 'warn' | 'bad' }) {
  const classes = severity === 'bad'
    ? 'border-red-200 bg-red-50 text-red-950'
    : severity === 'warn'
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : severity === 'ok'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
        : 'border-slate-200 bg-white text-slate-950'
  const body = (
    <>
      <p className="text-xs font-black uppercase tracking-[0.18em] opacity-70">{label}</p>
      <p className="mt-2 text-3xl font-black">{value ?? 'Okänt'}</p>
    </>
  )
  return href ? <Link href={href} className={`rounded-3xl border p-5 shadow-sm ${classes}`}>{body}</Link> : <div className={`rounded-3xl border p-5 shadow-sm ${classes}`}>{body}</div>
}

function Pill({ children, status }: { children: ReactNode; status: unknown }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${tone(status)}`}>{children}</span>
}

function TraceCard({ row, technical }: { row: EdielAutomationRow; technical: boolean }) {
  return (
    <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">{text(row.ack_family)} · {operatorLabel(row.outcome)}</p>
          <h3 className="mt-2 text-lg font-black text-slate-950">{operatorLabel(row.decision, 'Granska beslutet')}</h3>
          <p className="mt-2 text-sm font-medium leading-6 text-slate-700">Bedömningssäkerhet: {text(row.confidence)}</p>
        </div>
        <Pill status={row.can_auto_send === true ? 'completed' : 'manual_review'}>{row.can_auto_send === true ? 'Automatiskt utskick tillåtet' : 'Granska före utskick'}</Pill>
      </div>
      <div className="mt-4 grid gap-3 text-sm md:grid-cols-3">
        <div className="rounded-2xl bg-slate-50 p-3"><span className="font-bold">Källa:</span> {row.source_message_id ? <Link className="text-emerald-700 underline" href={`/admin/ediel/messages/${row.source_message_id}`}>{text(row.source_message_id).slice(0, 8)}</Link> : '—'}</div>
        <DiagnosticDetails allowed={technical}>Beslut: {text(row.decision)} · Regelprofil: {text(row.rule_profile)} · Regelnycklar: {text(row.backend_rule_keys)}</DiagnosticDetails>
        <div className="rounded-2xl bg-slate-50 p-3"><span className="font-bold">Skapad:</span> {dateText(row.created_at)}</div>
      </div>
    </article>
  )
}

function QueueRow({ row }: { row: EdielAutomationRow }) {
  return (
    <tr className="border-b border-slate-100">
      <td className="px-4 py-3"><Pill status={row.status}>{operatorLabel(row.status)}</Pill></td>
      <td className="px-4 py-3 font-semibold text-slate-950">{edielMessageTypeLabel(text(row.message_family), text(row.message_code))}</td>
      <td className="px-4 py-3">{operatorLabel(row.ack_outcome)}</td>
      <td className="px-4 py-3">{operatorLabel(row.environment, 'Okänd miljö')}</td>
      <td className="px-4 py-3">{text(row.attempts)}</td>
      <td className="px-4 py-3">{row.ediel_message_id ? <Link className="text-emerald-700 underline" href={`/admin/ediel/messages/${row.ediel_message_id}`}>Öppna</Link> : '—'}</td>
    </tr>
  )
}

const breachLabels: Record<ClosedSlaBreach['evidence'], string> = {
  late_contrl: 'CONTRL skickades efter fristen',
  expiry_recorded: 'Förfallen innan fristen stängdes',
  breach_recorded: 'Fristbrott registrerat',
}

function slaTimerLabel(type: string) {
  if (type === 'contrl_due') return 'Teknisk CONTRL'
  if (type === 'aperak_due') return 'Affärskvittens'
  if (type === 'final_approval_deadline') return 'Slutgodkännande'
  return 'Kvittensfrist'
}

function ClosedSlaHistory({ rows }: { rows: ClosedSlaBreach[] | null }) {
  return (
    <section id="avslutade-fristbrott" className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-black text-slate-950">Avslutade kvittensfrister med registrerat fristbrott</h2>
      {rows === null ? (
        <p role="status" className="mt-2 text-sm text-amber-950">{adminProblem('GX-EDIEL-AUTOMATION-01', 'Historiken över fristbrott kunde inte läsas.')}</p>
      ) : rows.length === 0 ? (
        <p className="mt-2 text-sm text-slate-600">Inga registrerade fristbrott för avslutade kvittensfrister.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {rows.map(row => (
            <li key={row.timer_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm text-slate-700">
              <Pill status={row.status}>{row.status === 'resolved' ? 'Avslutad' : 'Avbruten'}</Pill>
              <span>{slaTimerLabel(row.timer_type)}</span>
              <span>{breachLabels[row.evidence]}</span>
              <span>Frist {dateText(row.due_at)}</span>
              <Link href={`/admin/ediel/messages/${row.ediel_message_id}`} className="text-emerald-700 underline">Öppna meddelande</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default async function EdielAutomationPage() {
  const context = await requirePlatformAdminAccess()
  const isPlatformAdmin = isPlatformAdminContext(context)
  const companyScope = await getOperationalCompanyScope(context.userId)
  const canReadHistory = isPlatformAdmin || Boolean(companyScope.companyId)
  const [dashboard, unattributedOpen] = await Promise.all([getEdielAutomationDashboard({
    companyId: companyScope.companyId, limit: 50, includeClosedSlaHistory: canReadHistory,
  }), countUnattributedItems().catch(() => null)])
  const unresolvedOpen = dashboard.metrics.unresolvedOpen
  const criticalSlaCount = dashboard.metrics.slaCritical

  return (
    <div className="min-h-screen bg-slate-50">
      <AdminHeader
        title="Automatiska Ediel-beslut"
        subtitle="Automatiska beslut, utkorg, SLA och ärenden som väntar på manuell granskning."
        userEmail={context.email}
        workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
        workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
      />
      <main className="space-y-6 p-8">
        {dashboard.warnings.length > 0 ? (
          <section role="status" className="rounded-3xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
            <h2 className="font-black">Vissa uppgifter kunde inte hämtas</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold">
              {dashboard.warnings.map((warning) => <li key={warning}>{warning}</li>)}
            </ul>
          </section>
        ) : null}

        <section className="grid gap-4 md:grid-cols-4">
          <Metric label="Beslutshistorik" value={dashboard.metrics.decisionTraces} severity="ok" />
          <Metric label="Manuell granskning" value={dashboard.metrics.manualReviews} severity={dashboard.metrics.manualReviews > 0 ? 'warn' : 'ok'} />
          <Metric label="Kö i utkorgen" value={dashboard.metrics.outboxQueued} href="/admin/ediel/outbox" severity={dashboard.metrics.outboxQueued === null ? 'neutral' : dashboard.metrics.outboxQueued > 0 ? 'warn' : 'ok'} />
          <Metric label="Fel i utkorgen" value={dashboard.metrics.outboxFailed} href="/admin/ediel/outbox" severity={dashboard.metrics.outboxFailed === null ? 'neutral' : dashboard.metrics.outboxFailed > 0 ? 'bad' : 'ok'} />
          <Metric label="SLA kritisk" value={criticalSlaCount} severity={criticalSlaCount === null ? 'neutral' : criticalSlaCount > 0 ? 'bad' : 'ok'} />
          <Metric label="Portaldiff" value={dashboard.metrics.portalMismatches} href="/admin/ediel/portal-feedback" severity={dashboard.metrics.portalMismatches > 0 ? 'warn' : 'ok'} />
          <Metric label="Osäkra matchningar" value={unresolvedOpen} href="/admin/ediel/unresolved" severity={unresolvedOpen === null ? 'neutral' : unresolvedOpen > 0 ? 'warn' : 'ok'} />
          <Metric label="Utan bolag" value={unattributedOpen} href="/admin/ediel/unresolved" severity={unattributedOpen === null ? 'neutral' : unattributedOpen > 0 ? 'warn' : 'ok'} />
        </section>

        {canReadHistory ? <ClosedSlaHistory rows={dashboard.closedSlaHistory} /> : null}

        <section className="grid gap-6 xl:grid-cols-2">
          <div className="space-y-3">
            <h2 className="text-lg font-black text-slate-950">Senaste beslut</h2>
            {dashboard.decisionTraces.length === 0 ? <p className="rounded-3xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Inga beslut ännu.</p> : null}
            {dashboard.decisionTraces.slice(0, 8).map((row) => <TraceCard key={text(row.id)} row={row} technical={isPlatformAdmin} />)}
          </div>

          <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-lg font-black text-slate-950">Översikt över utkorgen</h2>
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr><th className="px-4 py-3">Status</th><th className="px-4 py-3">Typ</th><th className="px-4 py-3">Utfall</th><th className="px-4 py-3">Miljö</th><th className="px-4 py-3">Försök</th><th className="px-4 py-3">Meddelande</th></tr>
                </thead>
                <tbody>{dashboard.outboxItems.slice(0, 12).map((row) => <QueueRow key={text(row.id)} row={row} />)}</tbody>
              </table>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}
