import Link from 'next/link'
import { notFound } from 'next/navigation'
import AdminHeader from '@/components/admin/AdminHeader'
import { isPlatformAdminContext, requireAdminPageAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import { EDIEL_RULE_LOG_PERIODS, isEdielRuleLogPeriod, readEdielRuleLogSummary, type EdielRuleLogPeriod } from '@/lib/ediel/measurement/loggMatning'

export const dynamic = 'force-dynamic'

const procent = (andel: number) => `${(andel * 100).toFixed(1).replace('.', ',')} %`

export default async function EdielRuleLogPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const context = await requireAdminPageAccess(['communication.read'])
  const query = { ...await searchParams }
  if (Object.keys(query).some(key => !['period', 'scope'].includes(key))
    || (query.period !== undefined && !isEdielRuleLogPeriod(query.period))
    || (query.scope !== undefined && query.scope !== 'all')) notFound()
  const period = (query.period === undefined ? 28 : Number(query.period)) as EdielRuleLogPeriod
  const isPlatformAdmin = isPlatformAdminContext(context)
  const allCompanies = query.scope === 'all' && isPlatformAdmin
  const scope = await getOperationalCompanyScope(context.userId)
  const membership = scope.memberships.find(row => row.companyId === scope.companyId)
  const canRead = Boolean(scope.companyId && context.companyId === scope.companyId
    && (membership?.status === 'active' || allCompanies) && context.permissions.includes('communication.read'))
  let unavailable = !canRead
  let result: Awaited<ReturnType<typeof readEdielRuleLogSummary>> = { summaries: [], truncated: false }
  if (canRead && scope.companyId) {
    try {
      result = await readEdielRuleLogSummary({ companyId: scope.companyId, periodDays: period, ...(allCompanies ? { allCompanies: { isPlatformAdmin: true as const } } : {}) })
    } catch { unavailable = true }
  }
  const href = (p: number, all: boolean) => `/admin/ediel/rule-log?period=${p}${all ? '&scope=all' : ''}`
  return <div className="min-h-screen bg-slate-50"><AdminHeader title="Ediel regler i läget logg" userEmail={context.email} /><main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
    <h1 className="text-2xl font-semibold">Regler i läget logg</h1>
    <p className="text-sm text-slate-600">Reglerna mäts vid mottagning men styr varken kvittens eller affärseffekt. Listan visar hur ofta varje regel hade avvisat ett meddelande. En regel slås om till läget aktiv först efter minst 14 dagars mätning och när varje &quot;skulle avvisa&quot; är granskat som ett verkligt fel.</p>
    <nav aria-label="Period" className="flex flex-wrap gap-3 text-sm">
      {EDIEL_RULE_LOG_PERIODS.map(p => <Link key={p} href={href(p, allCompanies)} aria-current={p === period ? 'page' : undefined} className={`rounded border px-3 py-1 focus-visible:outline ${p === period ? 'bg-slate-800 text-white' : 'bg-white'}`}>{p} dagar</Link>)}
      {isPlatformAdmin && <Link href={href(period, !allCompanies)} className="rounded border bg-white px-3 py-1 underline focus-visible:outline">{allCompanies ? 'Visa aktuellt bolag' : 'Visa alla bolag'}</Link>}
    </nav>
    {unavailable ? <p role="status">Mätningen kunde inte hämtas för ditt aktuella bolag och dina behörigheter.</p>
      : !result.summaries.length ? <p>Inga mätta regler i perioden.</p>
      : <div className="overflow-x-auto rounded-xl border bg-white">
        {result.truncated && <p role="status" className="p-3 text-sm">Urvalet är begränsat; välj en kortare period för fullständiga tal.</p>}
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Regler sorterade på andel skulle avvisa, senaste {period} dagarna{allCompanies ? ', alla bolag' : ''}</caption>
          <thead><tr className="border-b"><th scope="col" className="p-2">Regel</th><th scope="col" className="p-2">Bedömda</th><th scope="col" className="p-2">Skulle avvisa</th><th scope="col" className="p-2">Andel</th><th scope="col" className="p-2">Per motpart</th><th scope="col" className="p-2">Per felkod</th><th scope="col" className="p-2">Senaste meddelanden</th></tr></thead>
          <tbody>{result.summaries.map(s => <tr key={s.ruleId} className="border-b align-top">
            <th scope="row" className="p-2 font-mono">{s.ruleId}</th>
            <td className="p-2">{s.assessed}</td>
            <td className="p-2">{s.wouldReject}</td>
            <td className="p-2">{procent(s.rejectShare)}</td>
            <td className="p-2">{s.byCounterparty.map(c => `${c.counterparty}: ${c.wouldReject}`).join(', ') || '–'}</td>
            <td className="p-2">{s.byErrorCode.map(c => `${c.errorCode}: ${c.wouldReject}`).join(', ') || '–'}</td>
            <td className="p-2 break-all font-mono text-xs">{s.latestMessageIds.join(', ') || '–'}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </main></div>
}
