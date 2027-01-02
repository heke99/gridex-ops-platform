import { adminProblem } from '@/lib/admin/adminProblem'
import { isPlatformSuperAdminRole } from '@/lib/rbac/roleKeys'
import { DiagnosticDetails } from '@/components/admin/ediel/OperatorFeedback'
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ReactNode } from 'react'
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { EdielMessageRuleRow } from '@/lib/ediel/types'
import { settingsRuleVersions } from '@/lib/ediel/settingsRuleVersions'

export const dynamic = 'force-dynamic'

type RuleRow = Pick<EdielMessageRuleRow,
 'id' | 'message_family' | 'message_code' | 'message_standard' | 'version_code' | 'is_active'>

type CountFilter = {
 column: string
 value: string | string[] | boolean | null
 op?: 'eq' | 'in' | 'is' | 'neq'
}

function applyFilter(query: any, filter: CountFilter): any {
 if (filter.op === 'in') return query.in(filter.column, Array.isArray(filter.value) ? filter.value : [])
 if (filter.op === 'is') return query.is(filter.column, filter.value)
 if (filter.op === 'neq') return query.neq(filter.column, filter.value)
 return query.eq(filter.column, filter.value)
}

async function safeCount(
 supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
 table: string,
 filters: CountFilter[] = []
): Promise<number | null> {
 try {
 let query: any = supabase.from(table).select(table === 'ediel_messages' ? 'id' : '*', { count: 'exact', head: true })
 for (const filter of filters) query = applyFilter(query, filter)
 const { count, error } = await query
 return error ? null : count
 } catch {
 return null
 }
}

function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'emerald' | 'amber' | 'red' | 'slate' }) {
 const toneClass =
 tone === 'emerald'
 ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
 : tone === 'amber'
 ? 'border-amber-200 bg-amber-50 text-amber-800'
 : tone === 'red'
 ? 'border-red-200 bg-red-50 text-red-800'
 : 'border-slate-200 bg-slate-50 text-slate-700'

 return <span className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${toneClass}`}>{children}</span>
}

function MetricCard({ label, value, description, tone = 'slate' }: { label: string; value: number | null; description: string; tone?: 'emerald' | 'amber' | 'red' | 'slate' }) {
 const toneClass =
 value === null ? 'border-amber-200 bg-amber-50' :
 tone === 'emerald'
 ? 'border-emerald-200 bg-emerald-50'
 : tone === 'amber'
 ? 'border-amber-200 bg-amber-50'
 : tone === 'red'
 ? 'border-red-200 bg-red-50'
 : 'border-slate-200 bg-white'

 return (
 <div className={`rounded-3xl border p-5 shadow-sm ${toneClass}`}>
 <p className="text-sm font-semibold text-slate-700">{label}</p>
 <p className="mt-2 text-3xl font-black tracking-tight text-slate-950">{value ?? 'Kan inte läsas'}</p>
 <p className="mt-2 text-sm leading-6 text-slate-700">{description}</p>
 </div>
 )
}

export default async function PlatformEdielRuntimePage() {
 const admin = await requirePlatformAdminAccess()
 const supabase = await createSupabaseServerClient()

 const { data, error } = await supabase
 .from('ediel_message_rules')
 .select('id,message_family,message_code,message_standard,version_code,is_active,direction,valid_from,valid_to')
 .order('message_family', { ascending: true })
 .order('message_code', { ascending: true })
 .order('valid_from', { ascending: false, nullsFirst: false })

 const rules = error ? [] : (data ?? []) as RuleRow[]
 const runtimeGroups = await settingsRuleVersions(rules)

 const [companies, companiesMissingActor, activeRoutes, enabledRouteProfiles, failedMessages, pendingAcks] = await Promise.all([
 safeCount(supabase, 'companies', [{ column: 'status', op: 'neq', value: 'deleted_test_only' }]),
 safeCount(supabase, 'companies', [{ column: 'ediel_id', op: 'is', value: null }]),
 safeCount(supabase, 'communication_routes', [{ column: 'is_active', value: true }]),
 safeCount(supabase, 'ediel_route_profiles', [{ column: 'is_enabled', value: true }]),
 safeCount(supabase, 'ediel_messages', [{ column: 'status', value: 'failed' }]),
 safeCount(supabase, 'ediel_messages', [{ column: 'status', op: 'in', value: ['queued', 'prepared', 'sent', 'validated'] }]),
 ])

 const ambiguous = runtimeGroups.filter((row) => row.activeCount > 1).length
 const missingSelected = runtimeGroups.filter((row) => !row.outbound?.selectedVersion).length

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Kontroll av Ediel"
 subtitle="Plattformsadministratören kan kontrollera versioner, anslutningar, bolagsuppgifter och risk för uteblivna kvittenser."
 userEmail={admin.email}
 workspaceName="Gridex Platform"
 workspaceMode="platform"
 />

 <div className="space-y-6 p-6 xl:p-8">
 <section className="rounded-[2rem] border border-emerald-200 bg-gradient-to-br from-emerald-50 via-white to-white p-6 shadow-sm">
 <div className="flex flex-wrap items-start justify-between gap-5">
 <div>
 <p className="text-xs font-black uppercase tracking-[0.2em] text-emerald-800">Regler för meddelanden</p>
 <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-950">Samma beslut som används i liveflöden</h2>
 <p className="mt-2 max-w-5xl text-sm font-semibold leading-6 text-slate-700">
 Här ser du vilken version som används för utskick, vilka versioner som får tas emot och vilka äldre versioner som finns sparade.
 </p>
 </div>
 <div className="flex flex-wrap gap-2">
 <Badge tone="emerald">Avtalsärenden</Badge>
 <Badge tone="emerald">Mätvärden</Badge>
 <Badge tone="emerald">Mottagningskvitto och svar</Badge>
 </div>
 </div>
 </section>

 <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
 <MetricCard label="Bolag" value={companies} description="Bolag som finns på plattformen." tone="emerald" />
 <MetricCard label="Saknar Ediel-id" value={companiesMissingActor} description="Bolag som ännu inte får skicka meddelanden." tone={companiesMissingActor !== null && companiesMissingActor > 0 ? 'amber' : 'emerald'} />
 <MetricCard label="Aktiva meddelandevägar" value={activeRoutes} description="Anslutningar som är aktiva." />
 <MetricCard label="Inställningar för meddelanden" value={enabledRouteProfiles} description="Aktiva inställningar för meddelanden." />
 <MetricCard label="Ediel-fel" value={failedMessages} description="Meddelanden i felstatus." tone={failedMessages !== null && failedMessages > 0 ? 'red' : 'emerald'} />
 <MetricCard label="Väntar på kvittens" value={pendingAcks} description="Köade/skickade meddelanden som behöver följas." tone={pendingAcks !== null && pendingAcks > 0 ? 'amber' : 'emerald'} />
 </section>

 <section className="grid gap-4 md:grid-cols-3">
 <MetricCard label="Regelgrupper" value={error ? null : runtimeGroups.length} description="Regler per meddelandetyp och version." />
 <MetricCard label="Motstridiga regler" value={error ? null : ambiguous} description="Fler än en aktiv regel i samma grupp ska granskas." tone={ambiguous > 0 ? 'amber' : 'emerald'} />
 <MetricCard label="Saknar version för utskick" value={error ? null : missingSelected} description="Det gick inte att välja version för utskick." tone={missingSelected > 0 ? 'red' : 'emerald'} />
 </section>

 <section className="rounded-3xl border border-slate-200 bg-white shadow-sm">
 <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 px-6 py-5">
 <div>
 <h2 className="text-lg font-semibold text-slate-950">Versioner i bruk</h2>
 <p className="mt-1 text-sm text-slate-700">Kontrollera vilken version som används för utskick och vilka versioner som får tas emot.</p>
 </div>
 <Link href="/admin/platform/ediel/rules" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-100">
 Öppna globala regler
 </Link>
 </div>
 <DiagnosticDetails title="Visa versioner och koder" allowed={admin.isPlatformAdmin && admin.roles.some(isPlatformSuperAdminRole)}>
 <div className="overflow-x-auto">
 <table className="min-w-full text-sm">
 <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-600">
 <tr>
 <th className="px-4 py-3">Meddelandetyp</th>
 <th className="px-4 py-3">Meddelande</th>
 <th className="px-4 py-3">Standard</th>
 <th className="px-4 py-3">Skickas</th>
 <th className="px-4 py-3">Tas emot</th>
 <th className="px-4 py-3">Regler</th>
 <th className="px-4 py-3">Status</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-slate-100">
 {runtimeGroups.length === 0 ? (
 <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-700">{error ? adminProblem('GX-PLATFORM-EDIEL-RUNTIME-01', 'Reglerna kunde inte läsas.') : 'Inga Ediel-regler finns att visa.'}</td></tr>
 ) : runtimeGroups.map((row) => (
 <tr key={row.key} className="hover:bg-slate-50">
 <td className="px-4 py-3 font-semibold text-slate-950">{row.source ? `APERAK för ${row.source}` : row.family}</td>
 <td className="px-4 py-3 text-slate-700">{row.code}</td>
 <td className="px-4 py-3 text-slate-700">{row.standard}</td>
 {row.error ? (
 <td colSpan={2} className="px-4 py-3 text-amber-900">
 {row.rows.map(rule => rule.version_code).join(', ')} · {row.error}
 </td>
 ) : (
 <>
 <td className="px-4 py-3 text-slate-700">
 <div className="font-semibold text-slate-950">{row.outbound?.selectedVersion ?? 'Saknas'}</div>
 <div className="text-xs text-slate-500">Nuvarande {row.outbound?.currentVersion ?? '–'} · föregående {row.outbound?.previousVersion ?? '–'}</div>
 </td>
 <td className="px-4 py-3 text-slate-700">{row.inbound?.acceptedVersions.length ? row.inbound.acceptedVersions.join(', ') : 'Saknas'}</td>
 </>
 )}
 <td className="px-4 py-3 text-slate-700">{row.activeCount}/{row.rows.length} aktiva</td>
 <td className="px-4 py-3">
 {row.activeCount > 1 ? <Badge tone="amber">Granska</Badge> : row.outbound?.selectedVersion ? <Badge tone="emerald">Klar</Badge> : <Badge tone="red">Blockerad</Badge>}
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 </DiagnosticDetails>
 </section>
 </div>
 </div>
 )
}
