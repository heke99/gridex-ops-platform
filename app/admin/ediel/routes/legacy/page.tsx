import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import { gridOwnerUtiltsProtection } from '@/lib/ediel/gridOwnerTransport'
import { postgrestEq } from '@/lib/ediel/matching/postgrestFilter'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isPlatformAdminContext, requirePlatformAdminAccess } from '@/lib/admin/guards'
import { getOperationalCompanyScope } from '@/lib/tenant/scope'
import {
 explainEdielRouteRuntime,
 getEdielRouteRuntimeByCommunicationRouteId,
 type EdielRouteRuntimeExplanation,
 type EdielRouteRuntimeRow,
} from '@/lib/ediel/config'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import EdielReceiverPresetPicker, {
 type EdielReceiverPreset,
} from '@/components/admin/ediel/EdielReceiverPresetPicker'
import {
 createEdielBootstrapRouteAction,
 quickFixEdielProfileBasicsAction,
 quickFixEdielRouteActivationAction,
 quickFixEdielTargetEmailAction,
 quickFixGridOwnerEdielIdAction,
 saveEdielCommunicationRouteAction,
 saveEdielRouteProfileAction,
} from '@/app/admin/ediel/routes/actions'

export const dynamic = 'force-dynamic'

type CommunicationRouteRow = {
 id: string
 company_id?: string | null
 route_name: string
 is_active: boolean
 route_scope: string
 route_type: string
 grid_owner_id: string | null
 target_system: string
 endpoint: string | null
 target_email: string | null
 supported_payload_version: string | null
 notes: string | null
 updated_at: string
}

type GridOwnerRow = {
 is_active: boolean
 id: string
 name: string
 ediel_id: string | null
 owner_code: string | null
}

type RouteRuntimeViewRow = {
 route: CommunicationRouteRow
 gridOwner: GridOwnerRow | null
 runtime: EdielRouteRuntimeRow | null
 explanation: EdielRouteRuntimeExplanation | null
 ready: boolean
 issueCount: number
 errorCount: number
 profileBlocked: boolean
}

function isEdielCandidateRoute(route: CommunicationRouteRow): boolean {
 if (route.route_type === 'ediel_partner') return true
 if (route.target_system?.toLowerCase().includes('ediel')) return true
 if (route.target_email?.toLowerCase().includes('ediel')) return true
 return false
}

function formatDate(value: string | null | undefined) {
 if (!value) return '—'
 const date = new Date(value)
 if (Number.isNaN(date.getTime())) return value
 return formatSwedishTime(date)
}

function Pill({
 text,
 tone,
}: {
 text: string
 tone: 'emerald' | 'amber' | 'red' | 'slate'
}) {
 const toneClass =
 tone === 'emerald'
 ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
 : tone === 'amber'
 ? 'border-amber-200 bg-amber-50 text-amber-700'
 : tone === 'red'
 ? 'border-red-200 bg-red-50 text-red-700'
 : 'border-slate-200 bg-slate-50 text-slate-700'

 return (
 <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-medium ${toneClass}`}>
 {text}
 </span>
 )
}

function Field({
 label,
 value,
}: {
 label: string
 value: string | number | null | undefined
}) {
 const display =
 value === null || value === undefined || String(value).trim().length === 0
 ? '—'
 : String(value)

 return (
 <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
 <div className="text-xs font-medium uppercase tracking-wide text-slate-700">
 {label}
 </div>
 <div className="mt-1 break-all text-sm text-slate-900">{display}</div>
 </div>
 )
}

function textInputClassName() {
 return 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500'
}

function selectClassName() {
 return 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900'
}

function boolTone(value: boolean): 'emerald' | 'red' {
 return value ? 'emerald' : 'red'
}

function issueTone(value: 'error' | 'warning'): 'red' | 'amber' {
 return value === 'error' ? 'red' : 'amber'
}

function sortRoutesForOps(rows: RouteRuntimeViewRow[]): RouteRuntimeViewRow[] {
 return [...rows].sort((a, b) => {
 if (a.ready !== b.ready) return a.ready ? 1 : -1
 if (a.errorCount !== b.errorCount) return b.errorCount - a.errorCount
 if (a.issueCount !== b.issueCount) return b.issueCount - a.issueCount
 return a.route.route_name.localeCompare(b.route.route_name, 'sv')
 })
}

function buildReceiverPresets(params: {
 routeRows: RouteRuntimeViewRow[]
 gridOwners: GridOwnerRow[]
}): EdielReceiverPreset[] {
 const byKey = new Map<string, EdielReceiverPreset>()
 const gridOwnerById = new Map(params.gridOwners.map((row) => [row.id, row]))

 for (const row of params.routeRows) {
 if (row.profileBlocked) continue
 const receiverEdielId =
 row.runtime?.receiver_ediel_id ?? row.gridOwner?.ediel_id ?? null
 const receiverName =
 row.runtime?.receiver_name ?? row.gridOwner?.name ?? null
 const receiverSubAddress = row.runtime?.receiver_sub_address ?? null
 const targetEmail = row.route.target_email ?? null
 const gridOwnerId = row.route.grid_owner_id ?? null

 const key = [
 receiverEdielId ?? '',
 receiverName ?? '',
 receiverSubAddress ?? '',
 targetEmail ?? '',
 gridOwnerId ?? '',
 ].join('|')

 if (!receiverEdielId && !targetEmail && !gridOwnerId) continue
 if (byKey.has(key)) continue

 const gridOwner = gridOwnerId ? gridOwnerById.get(gridOwnerId) ?? null : null
 const labelParts = [
 receiverName ?? gridOwner?.name ?? 'Okänd mottagare',
 receiverEdielId ? `Ediel ${receiverEdielId}` : null,
 targetEmail ?? null,
 ].filter(Boolean)

 byKey.set(key, {
 key,
 label: labelParts.join(' · '),
 receiverEdielId,
 receiverName,
 receiverSubAddress,
 targetEmail,
 gridOwnerId,
 })
 }

 for (const row of params.gridOwners) {
 if (!row.ediel_id) continue

 const key = [`gridowner:${row.id}`]
 if (byKey.has(key.join('|'))) continue

 byKey.set(key.join('|'), {
 key: key.join('|'),
 label: `${row.name} · Ediel ${row.ediel_id}`,
 receiverEdielId: row.ediel_id,
 receiverName: row.name,
 receiverSubAddress: null,
 targetEmail: null,
 gridOwnerId: row.id,
 })
 }

 return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, 'sv'))
}

export default async function AdminEdielRoutesPage() {
 const context = await requirePlatformAdminAccess()
 const isPlatformAdmin = isPlatformAdminContext(context)
 const companyScope = await getOperationalCompanyScope(context.userId)

 const supabase = await createSupabaseServerClient()

 let routesQuery = supabase
 .from('communication_routes')
 .select(
 'id,company_id,route_name,is_active,route_scope,route_type,grid_owner_id,target_system,endpoint,target_email,supported_payload_version,notes,updated_at'
 )

 if (companyScope.companyId) {
 routesQuery = routesQuery.eq('company_id', companyScope.companyId)
 } else if (!isPlatformAdmin) {
 routesQuery = routesQuery.eq('company_id', '00000000-0000-0000-0000-000000000000')
 }

 const owners = supabase.from('grid_owners').select('id,name,ediel_id,owner_code,is_active').order('name')
 const [routesResult, gridOwnersResult, testActor, prodActor] = await Promise.all([
 routesQuery
 .order('updated_at', { ascending: false }),
 companyScope.companyId ? owners.or(`company_id.is.null,${postgrestEq('company_id', companyScope.companyId)}`) : owners,
 resolveCanonicalActorContext('test', companyScope.companyId).catch(() => null),
 resolveCanonicalActorContext('production', companyScope.companyId).catch(() => null),
 ])

 if (routesResult.error) throw routesResult.error
 if (gridOwnersResult.error) throw gridOwnersResult.error

 const allRoutes = (routesResult.data ?? []) as CommunicationRouteRow[]
 const gridOwners = (gridOwnersResult.data ?? []) as GridOwnerRow[]
 const activeOwners = gridOwners.filter(owner => owner.is_active === true)
 const edielRoutes = allRoutes.filter(isEdielCandidateRoute)
 const gridOwnerById = new Map(gridOwners.map((row) => [row.id, row]))

 const runtimeRows: RouteRuntimeViewRow[] = await mapWithConcurrency(edielRoutes, 2, async (route) => {
 let profileBlocked = false
 const runtime = await getEdielRouteRuntimeByCommunicationRouteId(route.id, { companyId: route.company_id }).catch((error: unknown) => {
   if (!(error instanceof Error) || !('code' in error) ||
     (error.code !== 'ediel_route_profile_inactive' && error.code !== 'ediel_route_profile_ambiguous')) throw error
   profileBlocked = true
   return null
 })
 const gridOwner = route.grid_owner_id
 ? gridOwnerById.get(route.grid_owner_id) ?? null
 : null

 const explanation = runtime
 ? explainEdielRouteRuntime({
 runtime,
 gridOwnerEdielId: gridOwner?.ediel_id ?? null,
 })
 : null

 return {
 route,
 gridOwner,
 runtime,
 explanation,
 profileBlocked,
 ready: explanation?.isReadyForOutbound ?? false,
 issueCount: explanation?.issues.length ?? 1,
 errorCount:
 explanation?.issues.filter((issue) => issue.severity === 'error').length ?? 1,
 }
 })

 const sortedRoutes = sortRoutesForOps(runtimeRows)
 const receiverPresets = buildReceiverPresets({
 routeRows: sortedRoutes.filter(row => !row.route.grid_owner_id || row.gridOwner?.is_active === true),
 gridOwners: activeOwners,
 })

 const readyCount = sortedRoutes.filter((row) => row.ready).length
 const blockedCount = sortedRoutes.length - readyCount
 const missingRuntimeCount = sortedRoutes.filter((row) => !row.runtime).length
 const missingReceiverCount = sortedRoutes.filter((row) => {
 const effectiveReceiver =
 row.explanation?.effectiveReceiverEdielId ??
 row.runtime?.receiver_ediel_id ??
 row.gridOwner?.ediel_id ??
 null
 return !effectiveReceiver?.trim()
 }).length
 const missingMailboxCount = sortedRoutes.filter(
 (row) => !row.runtime?.mailbox?.trim()
 ).length

 return (
 <div className="space-y-6">
 <AdminHeader
 title="Adresser och aktörer i Ediel"
 subtitle={isPlatformAdmin ? 'Här ser du hur meddelanden skickas för alla bolag. Varje bolag ser bara sina egna meddelandevägar.' : `Spara meddelandevägar för ${companyScope.companyName ?? 'ditt bolag'}. Kontrollera nummer i Ediel, motpart, ärende och vilka kvitton som krävs.`}
 userEmail={context.email}
 workspaceName={isPlatformAdmin ? 'Gridex Platform' : companyScope.companyName}
 workspaceMode={isPlatformAdmin ? 'platform' : 'tenant'}
 />

 <section className="rounded-[2rem] border border-emerald-100 bg-white p-6 shadow-sm shadow-emerald-950/5">
 <div className="flex flex-wrap items-start justify-between gap-5">
 <div>
 <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">Inställningar för Ediel i drift</p>
 <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-950">Kontrollera avsändare, mottagare och meddelandeväg var för sig</h2>
 <p className="mt-2 max-w-5xl text-sm leading-6 text-slate-700">
 Ange bolagets uppgifter i Ediel, hur nätägaren tar emot meddelanden och vem som är leverantör och balansansvarig. Välj vägar för avtalsärenden, mätvärden, svar och kvitton. Använd aldrig testportalens uppgifter i drift.
 </p>
 </div>
 <div className="flex flex-wrap gap-2">
 <Pill text="Avtalsärenden" tone="emerald" />
 <Pill text="Mätvärden" tone="emerald" />
 <Pill text="Svar på meddelandet / mottagningskvitto" tone="emerald" />
 </div>
 </div>

 <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
 <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4">
 <div className="text-sm font-semibold text-slate-950">Eget bolag</div>
 <p className="mt-2 text-sm leading-6 text-slate-700">Hämta namn, organisationsnummer, nummer i Ediel, miljö, brevlåda, meddelandereferens och roll från bolagets inställningar.</p>
 </div>
 <div className="rounded-2xl border border-slate-200 bg-white p-4">
<div className="text-sm font-semibold text-slate-950">Nätägare</div>
<p className="mt-2 text-sm leading-6 text-slate-700">Ange nätägarens nummer i Ediel, nätområde och vilka meddelanden nätägaren tar emot. Lägg till en extra adress vid behov.</p>
 </div>
 <div className="rounded-2xl border border-slate-200 bg-white p-4">
 <div className="text-sm font-semibold text-slate-950">Leverantörer och balansansvarig</div>
 <p className="mt-2 text-sm leading-6 text-slate-700">Välj motpart och balansansvarig i registret så att samma uppgifter används i alla meddelanden.</p>
 </div>
 <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
 <div className="text-sm font-semibold text-amber-950">Kontroll före start</div>
<p className="mt-2 text-sm leading-6 text-amber-800">Ange bolag, nummer i Ediel, mottagare, meddelandeversion, sändsätt och krav på kvitton före start. Extra adress behövs bara när meddelandevägen kräver den.</p>
 </div>
 </div>
 </section>

 <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
 <h2 className="text-lg font-semibold text-slate-950">Så fungerar driftläget</h2>
 <p className="mt-1 text-sm text-slate-700">
 Meddelandevägen avgör hur meddelandet skickas, vem som får det och vilka kvitton som krävs. Lämna avsändare, referens och brevlåda tomma om bolagets uppgifter för den valda miljön ska användas.
 </p>
 <div className="mt-3 grid gap-3 md:grid-cols-3">
 <div className="rounded-xl border border-white/70 bg-white p-4">
 <div className="text-sm font-semibold text-slate-900">Aktiv test-identitet</div>
 <div className="mt-2 text-sm text-slate-700">
 {testActor
 ? `${testActor.senderEdielId} · ${testActor.senderName ?? 'utan namn'}`
 : 'Ingen aktiv test-identitet ännu'}
 </div>
 </div>
 <div className="rounded-xl border border-white/70 bg-white p-4">
 <div className="text-sm font-semibold text-slate-900">Aktiv produktionsidentitet</div>
 <div className="mt-2 text-sm text-slate-700">
 {prodActor
 ? `${prodActor.senderEdielId} · ${prodActor.senderName ?? 'utan namn'}`
 : 'Ingen aktiv produktionsidentitet ännu'}
 </div>
 </div>
 <div className="rounded-xl border border-white/70 bg-white p-4">
 <div className="text-sm font-semibold text-slate-900">Kända motparter</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950">{receiverPresets.length}</div>
 <div className="mt-1 text-xs text-slate-700">Byggs från meddelandevägar, profiler och nätägare.</div>
 </div>
 </div>
 </section>

 <section className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
 <div className="rounded-2xl border border-slate-200 bg-white p-4">
 <div className="text-sm text-slate-700">Meddelandevägar</div>
 <div className="mt-2 text-3xl font-semibold text-slate-950">{sortedRoutes.length}</div>
 </div>
 <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
 <div className="text-sm text-emerald-700">Klara för drift</div>
 <div className="mt-2 text-3xl font-semibold text-emerald-900">{readyCount}</div>
 </div>
 <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
 <div className="text-sm text-red-700">Blockerade</div>
 <div className="mt-2 text-3xl font-semibold text-red-900">{blockedCount}</div>
 </div>
 <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
 <div className="text-sm text-amber-700">Saknar profil</div>
 <div className="mt-2 text-3xl font-semibold text-amber-900">{missingRuntimeCount}</div>
 </div>
 <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
 <div className="text-sm text-amber-700">Saknar mottagare</div>
 <div className="mt-2 text-3xl font-semibold text-amber-900">{missingReceiverCount}</div>
 </div>
 <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
 <div className="text-sm text-amber-700">Saknar brevlåda</div>
 <div className="mt-2 text-3xl font-semibold text-amber-900">{missingMailboxCount}</div>
 </div>
 </section>

 {sortedRoutes.length === 0 ? (
 <section data-receiver-scope className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
 <h2 className="text-lg font-semibold text-slate-950">Den första meddelandevägen saknas</h2>
 <p className="mt-1 text-sm text-slate-700">
 Välj ärende, motpart och miljö. Kontrollera avsändare, mottagare, brevlåda, referens, meddelandeversion och krav på kvitton innan du aktiverar vägen.
 </p>

 <div className="mt-4">
 <EdielReceiverPresetPicker presets={receiverPresets} />
 </div>

 <form action={createEdielBootstrapRouteAction} className="mt-4 grid gap-4 lg:grid-cols-2">
 <div className="rounded-2xl border border-white/70 bg-white p-4">
 <div className="mb-3 text-sm font-semibold text-slate-900">Meddelandeväg</div>
 <div className="grid gap-3 md:grid-cols-2">
 <input aria-label="Namn på meddelandevägen"
 name="route_name"
 defaultValue="EDIEL mätvärden"
 className={textInputClassName()}
 placeholder="Namn på meddelandevägen"
 />
 <select aria-label="Omfattning"
 name="route_scope"
 defaultValue="meter_values"
 className={selectClassName()}
 >
 <option value="meter_values">Mätvärden</option>
 <option value="customer_masterdata">Kund- och anläggningskontroll</option>
 <option value="supplier_switch">Leverantörsbyte</option>
 <option value="billing_underlay">Faktureringsunderlag</option>
 </select>
 <select aria-label="Miljö"
 name="environment"
 defaultValue="test"
 className={selectClassName()}
 >
 <option value="test">test</option>
 <option value="production">drift</option>
 </select>
 <select aria-label="Miljötyp" name="environmentType" defaultValue="agt_test" className={selectClassName()}>
 <option value="tgt_test">Systemprov</option>
 <option value="agt_test">Anslutningsprov</option>
 <option value="bilateral_test">Prov mellan två parter</option>
 <option value="production">drift</option>
 </select>
 <input aria-label="Mottagande system"
 name="target_system"
 defaultValue="ediel"
 className={textInputClassName()}
 placeholder="Mottagande system"
 />
 <input aria-label="Mottagande e-post"
 name="target_email"
 className={textInputClassName()}
 placeholder="Mottagande e-post"
 />
 <input aria-label="Mottagarens webbadress"
 name="endpoint"
 className={textInputClassName()}
 placeholder="Mottagarens webbadress"
 />
 <select aria-label="Nätägare"
 name="grid_owner_id"
 defaultValue=""
 className={selectClassName()}
 >
 <option value="">Ingen specifik nätägare</option>
 {activeOwners.map((row) => (
 <option key={row.id} value={row.id}>
 {row.name}
 </option>
 ))}
 </select>
 <input aria-label="Version av meddelandet"
 name="supported_payload_version"
 className={textInputClassName()}
 placeholder="Version av meddelandet"
 />
 </div>
 </div>

 <div className="rounded-2xl border border-white/70 bg-white p-4">
 <div className="mb-3 text-sm font-semibold text-slate-900">Inställningar för meddelanden</div>
 <div className="grid gap-3 md:grid-cols-2">
 <input aria-label="Mottagarens nummer i Ediel"
 name="receiverEdielId"
 className={textInputClassName()}
 placeholder="Mottagarens nummer i Ediel"
 />
 <input aria-label="Mottagarens namn"
 name="receiverName"
 className={textInputClassName()}
 placeholder="Mottagarens namn"
 />
 <input aria-label="Extra mottagaradress (valfritt)"
 name="receiverSubAddress"
 className={textInputClassName()}
placeholder="Extra mottagaradress (valfritt)"
 />
<input aria-label="Extra adress för meddelandet"
name="receiverMessageSubAddress"
className={textInputClassName()}
placeholder="Extra adress för meddelandet"
/>
 <input aria-label="Brevlåda (tomt = aktörens standard)"
 name="mailbox"
 className={textInputClassName()}
 placeholder="Brevlåda (tomt = aktörens standard)"
 />
 <input aria-label="Meddelandereferens (tomt = aktörens standard)"
 name="applicationReference"
 className={textInputClassName()}
 placeholder="Meddelandereferens (tomt = aktörens standard)"
 />
 <input aria-label="Standardversion"
 name="defaultMessageVersion"
 className={textInputClassName()}
 placeholder="Standardversion"
 />
 <select aria-label="Krav på kvitton"
 name="ackMode"
 defaultValue="default"
 className={selectClassName()}
 >
 <option value="default">Standard</option>
 <option value="none">Inget kvitto</option>
 <option value="contrl_only">Bara mottagningskvitto</option>
 <option value="contrl_and_aperak">Mottagningskvitto och svar</option>
 </select>
 <select aria-label="Meddelandestandard"
 name="messageStandard"
 defaultValue="edifact"
 className={selectClassName()}
 >
 <option value="edifact">EDIFACT</option>
 <option value="xml">XML</option>
 <option value="ai_list">Enligt meddelandets regler</option>
 </select>
<label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
<input type="checkbox" name="subaddressRequired" value="true" className="h-4 w-4 rounded border-slate-300" />
Extra adress krävs för den här meddelandevägen
</label>
 </div>

 <button className="mt-4 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white">
 Skapa första meddelandevägen
 </button>
 </div>
 </form>
 </section>
 ) : null}

 <section className="space-y-5">
 {sortedRoutes.length === 0
 ? null
 : sortedRoutes.map(({ route, gridOwner, runtime, explanation, profileBlocked }) => {
 if (profileBlocked) return (
   <article key={route.id} className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
     <h2 className="text-lg font-semibold">{route.route_name}</h2>
     <p>Profilen är inaktiv eller saknar en entydig koppling. Kontrollera profilen innan vägen kan ändras.</p>
   </article>
 )
 const protection = runtime?.message_family === 'UTILTS' && runtime.environment === 'production'
   ? gridOwnerUtiltsProtection(runtime, route.grid_owner_id) : null
 const effectiveReceiver =
 explanation?.effectiveReceiverEdielId ??
 runtime?.receiver_ediel_id ??
 gridOwner?.ediel_id ??
 null

 return (
 <article
 key={route.id}
 data-receiver-scope
 className="rounded-2xl border border-slate-200 bg-white p-5"
 >
 <div className="flex flex-wrap items-start justify-between gap-4">
 <div>
 <h2 className="text-lg font-semibold text-slate-950">{route.route_name}</h2>
 <p className="mt-1 text-sm text-slate-700">
 {route.route_scope} · {route.route_type} · uppdaterad {formatDate(route.updated_at)}
 </p>
 </div>

 <div className="flex flex-wrap gap-2">
 <Pill text={route.is_active ? 'Vägen är aktiv' : 'Vägen är avstängd'} tone={boolTone(route.is_active)} />
 <Pill
 text={runtime?.is_enabled ? 'Inställningarna är aktiva' : 'Inställningarna saknas eller är avstängda'}
 tone={runtime?.is_enabled ? 'emerald' : 'red'}
 />
 <Pill
 text={explanation?.isReadyForOutbound ? 'Redo att skicka' : 'Sändning stoppad'}
 tone={explanation?.isReadyForOutbound ? 'emerald' : 'red'}
 />
 </div>
 </div>

 <div className="mt-4">
 <EdielReceiverPresetPicker
 presets={receiverPresets}
 title="Tidigare mottagare"
 description="Välj en sparad mottagare för att fylla i uppgifterna."
 />
 </div>

 <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
 <div className="text-sm font-semibold text-slate-900">Kontroll före sändning</div>
 <p className="mt-2 text-sm text-slate-700">
 {explanation?.summary ??
 'Meddelandevägen är sparad men saknar inställningar för att skicka via Ediel.'}
 </p>
 </div>

 <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
 <Field label="Nätägare" value={gridOwner?.name ?? null} />
 <Field label="Nätägarens Ediel-id" value={gridOwner?.ediel_id ?? null} />
 <Field label="Mottagarens nummer i Ediel" value={effectiveReceiver} />
 <Field label="Mottagande e-post" value={route.target_email} />
 <Field label="Brevlåda" value={runtime?.mailbox ?? null} />
 <Field label="Avsändarens nummer i Ediel" value={runtime?.sender_ediel_id ?? null} />
 <Field label="Mottagarens nummer i Ediel" value={runtime?.receiver_ediel_id ?? null} />
 <Field label="Meddelandereferens" value={runtime?.application_reference ?? null} />
<Field label="Extra adress krävs" value={runtime?.subaddress_required ? 'Ja' : 'Nej'} />
<Field label="Extra mottagaradress" value={runtime?.receiver_subaddress ?? runtime?.receiver_sub_address ?? null} />
<Field label="Extra mottagaradress för meddelandet" value={runtime?.receiver_message_subaddress ?? null} />
 <Field label="Krav på kvitton" value={runtime?.ack_mode ?? null} />
 <Field label="Meddelandestandard" value={runtime?.message_standard ?? null} />
 <Field label="Meddelandets format" value={runtime?.payload_format ?? null} />
 <Field label="Kryptering" value={runtime?.encryption_mode ?? null} />
<Field label="Signering" value={runtime?.signing_mode ?? null} />
<Field label="Certifikat" value={runtime?.certificate_id ?? null} />
<Field label="Okrypterad produktion" value={runtime?.allow_unencrypted_production ? `Ja till ${runtime.allow_unencrypted_production_expires_at ?? 'utgångstid saknas'}` : 'Nej'} />
 <Field label="Versionsstyrning" value={runtime?.default_message_version ?? null} />
 <Field label="Mottagande system" value={route.target_system} />
 <Field label="Mottagarens webbadress" value={route.endpoint} />
 <Field label="Version av meddelandet" value={route.supported_payload_version} />
 </div>

 <div className="mt-4">
 <div className="mb-2 text-sm font-semibold text-slate-900">Att åtgärda före sändning</div>
 {explanation?.issues.length ? (
 <div className="space-y-2">
 {explanation.issues.map((issue) => (
 <div
 key={issue.key}
 className={`rounded-xl border px-3 py-3 ${
 issue.severity === 'error'
 ? 'border-red-200 bg-red-50'
 : 'border-amber-200 bg-amber-50'
 }`}
 >
 <div className="flex flex-wrap items-center gap-2">
 <Pill text={issue.severity} tone={issueTone(issue.severity)} />
 <div className="text-sm font-medium text-slate-900">{issue.label}</div>
 </div>
 <div className="mt-1 text-sm text-slate-700">{issue.resolution}</div>
 </div>
 ))}
 </div>
 ) : (
 <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
 Inga hinder eller varningar just nu.
 </div>
 )}
 </div>

 <div className="mt-5 grid gap-5 xl:grid-cols-2">
 <form
 action={saveEdielCommunicationRouteAction}
 className="rounded-2xl border border-slate-200 p-4"
 >
 <input type="hidden" name="id" value={route.id} />
 <div className="mb-3 text-sm font-semibold text-slate-900">
 Meddelandeväg
 </div>

 <div className="grid gap-3 md:grid-cols-2">
 <input aria-label="Namn på meddelandevägen" name="route_name" defaultValue={route.route_name} className={textInputClassName()} />
 <select aria-label="Omfattning" name="route_scope" defaultValue={route.route_scope} className={selectClassName()}>
 <option value="supplier_switch">Leverantörsbyte</option>
 <option value="customer_masterdata">Kund- och anläggningskontroll</option>
 <option value="meter_values">Mätvärden</option>
 <option value="billing_underlay">Faktureringsunderlag</option>
 </select>
 <select aria-label="Sändsätt" name="route_type" defaultValue={route.route_type} className={selectClassName()}>
 <option value="ediel_partner">Marknadspartner</option>
 <option value="partner_api">Anslutning till partner</option>
 <option value="file_export">Fil</option>
 <option value="email_manual">Manuellt mejl</option>
 </select>
 <select aria-label="Nätägare" name="grid_owner_id" defaultValue={route.grid_owner_id ?? ''} className={selectClassName()}>
 <option value="">—</option>
 {gridOwners.filter(row => row.is_active === true || row.id === route.grid_owner_id).map((row) => (
 <option key={row.id} value={row.id}>
 {row.name}
 </option>
 ))}
 </select>
 <input aria-label="Mottagarsystem" name="target_system" defaultValue={route.target_system} className={textInputClassName()} />
 <input aria-label="Mottagarens e-post" name="target_email" defaultValue={route.target_email ?? ''} className={textInputClassName()} />
 <input aria-label="Mottagarens webbadress" name="endpoint" defaultValue={route.endpoint ?? ''} className={textInputClassName()} />
 <input aria-label="Stödd innehållsversion" name="supported_payload_version" defaultValue={route.supported_payload_version ?? ''} className={textInputClassName()} />
 <input aria-label="Anteckning om meddelandevägen" name="route_notes" defaultValue={route.notes ?? ''} className={`${textInputClassName()} md:col-span-2`} />
 </div>

 <label className="mt-3 inline-flex items-center gap-2 text-sm text-slate-700">
 <input type="checkbox" name="is_active" value="true" defaultChecked={route.is_active} className="h-4 w-4 rounded border-slate-300" />
 Meddelandeväg aktiv
 </label>

 <div className="mt-4">
 <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white">
 Spara meddelandevägen
 </button>
 </div>
 </form>

 <form
 action={saveEdielRouteProfileAction}
 className="rounded-2xl border border-slate-200 p-4"
 >
 <input type="hidden" name="communicationRouteId" value={route.id} />
 <div className="mb-3 text-sm font-semibold text-slate-900">
 Inställningar för meddelanden
 </div>
 <p className="mb-3 text-xs text-slate-700">
Lämna avsändare, referens och brevlåda tomma om bolagets uppgifter för den valda miljön ska användas. Extra adress används för att hitta rätt bolag bara när meddelandevägen kräver den.
 </p>

 <div className="grid gap-3 md:grid-cols-2">
 <input aria-label="Typ av meddelande" name="messageFamily" defaultValue={runtime?.message_family ?? 'PRODAT'} placeholder="Typ av meddelande" className={textInputClassName()} />
 <input aria-label="Ärendekod (tomt eller * för alla)" name="businessCode" defaultValue={runtime?.business_code ?? ''} placeholder="Ärendekod (tomt eller * för alla)" className={textInputClassName()} />
 <input aria-label="Avsändarens nummer i Ediel" name="senderEdielId" defaultValue={runtime?.sender_ediel_id ?? ''} placeholder="Avsändarens nummer i Ediel" className={textInputClassName()} />
 <input aria-label="Mottagarens nummer i Ediel" name="receiverEdielId" defaultValue={runtime?.receiver_ediel_id ?? ''} placeholder="Mottagarens nummer i Ediel" className={textInputClassName()} />
 <input aria-label="Avsändarnamn" name="senderName" defaultValue={runtime?.sender_name ?? ''} placeholder="Avsändarnamn" className={textInputClassName()} />
 <input aria-label="Mottagarens namn" name="receiverName" defaultValue={runtime?.receiver_name ?? ''} placeholder="Mottagarens namn" className={textInputClassName()} />
 <input aria-label="Extra avsändaradress" name="senderSubAddress" defaultValue={runtime?.sender_sub_address ?? ''} placeholder="Extra avsändaradress" className={textInputClassName()} />
<input aria-label="Extra mottagaradress (valfritt)" name="receiverSubAddress" defaultValue={runtime?.receiver_subaddress ?? runtime?.receiver_sub_address ?? ''} placeholder="Extra mottagaradress (valfritt)" className={textInputClassName()} />
<input aria-label="Extra adress för meddelandet" name="receiverMessageSubAddress" defaultValue={runtime?.receiver_message_subaddress ?? ''} placeholder="Extra adress för meddelandet" className={textInputClassName()} />
 <input aria-label="Brevlåda" name="mailbox" defaultValue={runtime?.mailbox ?? ''} placeholder="Brevlåda" className={textInputClassName()} />
 <input aria-label="Meddelandereferens" name="applicationReference" defaultValue={runtime?.application_reference ?? ''} placeholder="Meddelandereferens" className={textInputClassName()} />
 <input aria-label="Standardversion" name="defaultMessageVersion" defaultValue={runtime?.default_message_version ?? ''} placeholder="Standardversion" className={textInputClassName()} />
 <select aria-label="Krav på kvitton" name="ackMode" defaultValue={runtime?.ack_mode ?? 'default'} className={selectClassName()}>
 <option value="default">Standard</option>
 <option value="none">Inget kvitto</option>
 <option value="contrl_only">Bara mottagningskvitto</option>
 <option value="contrl_and_aperak">Mottagningskvitto och svar</option>
 </select>
 <select aria-label="Meddelandestandard" name="messageStandard" defaultValue={runtime?.message_standard ?? 'edifact'} className={selectClassName()}>
 <option value="edifact">EDIFACT</option>
 <option value="xml">XML</option>
 <option value="ai_list">Enligt meddelandets regler</option>
 </select>
 <select aria-label="Innehållsformat" name="payloadFormat" defaultValue={runtime?.payload_format ?? 'edifact'} className={selectClassName()}>
 <option value="edifact">EDIFACT</option>
 <option value="xml">XML</option>
 <option value="raw">Ursprungligt innehåll</option>
 </select>
 {isPlatformAdmin && protection && route.grid_owner_id && route.company_id === companyScope.companyId &&
   route.route_scope === 'meter_values' && route.target_system === 'production_ediel' && (
   <fieldset className="space-y-2 rounded-lg border border-slate-200 p-3 md:col-span-2">
     <legend className="px-1 text-sm font-semibold">Mätvärden till nätägare</legend>
     <p className="text-sm">En säker anslutning krävs alltid. Registrera avtalet innan du aktiverar vägen. Lämna båda fälten tomma om avtal saknas. Tomma fält tar aldrig bort ett sparat avtal.</p>
     <label className="flex items-start gap-2 text-sm">
       <input type="checkbox" name="utiltsAgreement" value="true" defaultChecked={protection.mode === 'smime'} />
       Jag bekräftar att bolaget och nätägaren har avtalat om kryptering med S/MIME för mätvärden.
     </label>
     <label className="block text-sm">Avtalsreferens
       <input name="utiltsAgreementReference" defaultValue={protection.reference ?? ''} maxLength={80} autoComplete="off" className={textInputClassName()} />
     </label>
     <p className="text-sm">Ange avtalsreferensen. Välj S/MIME och Krav på kryptering, ange mottagarens offentliga certifikat och markera att det krävs. Spara sedan för separat godkännande. Inget skickas när du sparar.</p>
   </fieldset>
 )}
 <select aria-label="Kryptering" name="encryptionMode" defaultValue={runtime?.encryption_mode ?? ''} className={selectClassName()}>
 <option value="">—</option>
 <option value="none">Ingen kryptering</option>
 <option value="smime">S/MIME</option>
 <option value="pgp">PGP</option>
 </select>
<select aria-label="Signering" name="signingMode" defaultValue={runtime?.signing_mode ?? 'none'} className={selectClassName()}>
<option value="none">Ingen signering</option>
<option value="smime">Signera med S/MIME</option>
</select>
<select aria-label="Säker anslutning" name="transportSecurityMode" defaultValue={runtime?.transport_security_mode ?? ''} className={selectClassName()}>
<option value="">Välj automatiskt</option>
<option value="required_encrypted">Krav på kryptering</option>
<option value="encrypted">Krypterat</option>
<option value="unencrypted">Okrypterat</option>
<option value="needs_verification">Behöver verifieras</option>
</select>
<input aria-label="Mottagarens offentliga certifikat" name="receiverCertificateId" defaultValue={runtime?.receiver_certificate_id ?? runtime?.certificate_id ?? ''} placeholder="Mottagarens offentliga certifikat" className={textInputClassName()} />
<input aria-label="Äldre certifikat för mottagaren" name="certificateId" defaultValue={runtime?.certificate_id ?? ''} placeholder="Äldre certifikat för mottagaren" className={textInputClassName()} />
<label className="inline-flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">
<input type="checkbox" name="allowUnencryptedProduction" value="true" defaultChecked={runtime?.allow_unencrypted_production === true} className="h-4 w-4 rounded border-red-300" />
Nödläge. Tillåt okrypterade avtalsärenden i drift
</label>
<input aria-label="Undantaget gäller till" name="allowUnencryptedProductionExpiresAt" type="datetime-local" defaultValue={runtime?.allow_unencrypted_production_expires_at ? runtime.allow_unencrypted_production_expires_at.slice(0, 16) : ''} placeholder="Undantaget gäller till" className={textInputClassName()} />
<input aria-label="Ange varför undantaget behövs" name="allowUnencryptedProductionReason" defaultValue={runtime?.allow_unencrypted_production_reason ?? ''} placeholder="Ange varför undantaget behövs" className={`${textInputClassName()} md:col-span-2`} />
 <select aria-label="Miljö" name="environment" defaultValue={runtime?.environment ?? 'test'} className={selectClassName()}>
 <option value="test">test</option>
 <option value="production">drift</option>
 </select>
 <select aria-label="Miljötyp" name="environmentType" defaultValue={(runtime as Record<string, unknown> | null)?.environment_type as string ?? (runtime?.environment === 'production' ? 'production' : 'agt_test')} className={selectClassName()}>
 <option value="tgt_test">Systemprov</option>
 <option value="agt_test">Anslutningsprov</option>
 <option value="bilateral_test">Prov mellan två parter</option>
 <option value="production">drift</option>
 </select>
 <select aria-label="Testflagga som standard" name="defaultTestFlag" defaultValue={runtime?.default_test_flag ?? 1} className={selectClassName()}>
 <option value="1">1</option>
 <option value="0">0</option>
 </select>
 <input aria-label="Standardtidszon" name="defaultTimezone" type="number" defaultValue={runtime?.default_timezone ?? 1} className={textInputClassName()} />
 <input aria-label="Server för utgående mejl" name="smtpHost" defaultValue={runtime?.smtp_host ?? ''} placeholder="Server för utgående mejl" className={textInputClassName()} />
 <input aria-label="Port för utgående mejl" name="smtpPort" type="number" defaultValue={runtime?.smtp_port ?? ''} placeholder="Port för utgående mejl" className={textInputClassName()} />
 <input aria-label="Server för inkommande mejl" name="imapHost" defaultValue={runtime?.imap_host ?? ''} placeholder="Server för inkommande mejl" className={textInputClassName()} />
 <input aria-label="Port för inkommande mejl" name="imapPort" type="number" defaultValue={runtime?.imap_port ?? ''} placeholder="Port för inkommande mejl" className={textInputClassName()} />
 <input aria-label="Anteckningar" name="notes" defaultValue={runtime?.route_profile_notes ?? ''} placeholder="Anteckningar" className={`${textInputClassName()} md:col-span-2`} />
 </div>

 <label className="mt-3 inline-flex items-center gap-2 text-sm text-slate-700">
 <input type="checkbox" name="isEnabled" value="true" defaultChecked={runtime?.is_enabled ?? false} className="h-4 w-4 rounded border-slate-300" />
 Inställningarna för Ediel är aktiva
 </label>
<label className="mt-3 ml-4 inline-flex items-center gap-2 text-sm text-slate-700">
<input type="checkbox" name="subaddressRequired" value="true" defaultChecked={runtime?.subaddress_required === true} className="h-4 w-4 rounded border-slate-300" />
Extra adress krävs
</label>
<label className="mt-3 ml-4 inline-flex items-center gap-2 text-sm text-slate-700">
<input type="checkbox" name="certificateRequired" value="true" defaultChecked={runtime?.certificate_required === true} className="h-4 w-4 rounded border-slate-300" />
Mottagarcertifikat krävs
</label>

 <div className="mt-4">
 <button className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white">
 Spara inställningar för meddelanden
 </button>
 </div>
 </form>
 </div>

 <div className="mt-5 grid gap-4 xl:grid-cols-4">
 <form action={quickFixEdielTargetEmailAction} className="rounded-2xl border border-slate-200 p-4">
 <input type="hidden" name="routeId" value={route.id} />
 <div className="mb-2 text-sm font-semibold text-slate-900">Snabb komplettering: mottagaradress</div>
 <input aria-label="Mottagarens e-postadress"
 name="targetEmail"
 defaultValue={route.target_email ?? ''}
 placeholder="Mottagarens e-postadress"
 className={textInputClassName()}
 />
 <button className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700">
 Spara e-postadress
 </button>
 </form>

 <form action={quickFixEdielProfileBasicsAction} className="rounded-2xl border border-slate-200 p-4">
 <input type="hidden" name="routeId" value={route.id} />
 <div className="mb-2 text-sm font-semibold text-slate-900">Fyll i avsändare och mottagare</div>
 <input aria-label="Avsändarens nummer i Ediel" name="senderEdielId" defaultValue={runtime?.sender_ediel_id ?? ''} placeholder="Avsändarens nummer i Ediel" className={`${textInputClassName()} mb-2`} />
 <input aria-label="Mottagarens nummer i Ediel" name="receiverEdielId" defaultValue={runtime?.receiver_ediel_id ?? ''} placeholder="Mottagarens nummer i Ediel" className={`${textInputClassName()} mb-2`} />
 <input aria-label="brevlåda" name="mailbox" defaultValue={runtime?.mailbox ?? ''} placeholder="brevlåda" className={textInputClassName()} />
 <label className="mt-3 inline-flex items-center gap-2 text-sm text-slate-700">
 <input type="checkbox" name="enableEdiel" value="true" defaultChecked={runtime?.is_enabled ?? false} className="h-4 w-4 rounded border-slate-300" />
 Aktivera profil
 </label>
 <button className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700">
 Spara uppgifterna
 </button>
 </form>

 <form action={quickFixEdielRouteActivationAction} className="rounded-2xl border border-slate-200 p-4">
 <input type="hidden" name="routeId" value={route.id} />
 <div className="mb-2 text-sm font-semibold text-slate-900">Snabb komplettering: aktivering</div>
 <label className="mb-2 inline-flex items-center gap-2 text-sm text-slate-700">
 <input type="checkbox" name="activateRoute" value="true" defaultChecked={route.is_active} className="h-4 w-4 rounded border-slate-300" />
 Aktivera meddelandeväg
 </label>
 <label className="inline-flex items-center gap-2 text-sm text-slate-700">
 <input type="checkbox" name="enableEdiel" value="true" defaultChecked={runtime?.is_enabled ?? false} className="h-4 w-4 rounded border-slate-300" />
 Aktivera Ediel-profil
 </label>
 <button className="mt-3 block rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700">
 Kör aktivering
 </button>
 </form>

 <form action={quickFixGridOwnerEdielIdAction} className="rounded-2xl border border-slate-200 p-4">
 <input type="hidden" name="gridOwnerId" value={gridOwner?.id ?? ''} />
 <div className="mb-2 text-sm font-semibold text-slate-900">Snabb komplettering: nätägarens Ediel-id</div>
 <input aria-label="nätägarens Ediel-id"
 name="edielId"
 defaultValue={gridOwner?.ediel_id ?? ''}
 placeholder="nätägarens Ediel-id"
 className={textInputClassName()}
 disabled={!gridOwner?.id}
 />
 <button
 className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
 disabled={!gridOwner?.id}
 >
 Spara Ediel-id
 </button>
 </form>
 </div>
 </article>
 )
 })}
 </section>
 </div>
 )
}