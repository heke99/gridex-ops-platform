import { adminProblem } from '@/lib/admin/adminProblem'
import { formatSwedishTime } from '@/lib/time/swedishTime'
import {
 ACTIVE_SUPPLY_END_TASK_STATUSES, SUPPLY_END_REVIEW_READ, SUPPLY_END_TASK_CONFIRMATION_COPY,
 SUPPLY_END_TASK_REVIEW_COPY, SUPPLY_END_TASK_TYPE, finalInvoiceDeadline, SUPPLY_END_TASK_UNVERIFIED_COPY,
 readSupplyEndTaskReviewIds,
} from '@/lib/admin/supplyEndTaskReview'
import { InvalidReadModelResponseError, readResult } from '@/lib/read-models/readResult'
import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import { canOpenCustomerDetail } from '@/lib/admin/accessModel'
import CustomerName from '@/components/admin/CustomerName'
//app/admin/operations/tasks/page.tsx
import Link from 'next/link'
import AdminHeader from '@/components/admin/AdminHeader'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { requireAdminPageKeyAccess } from '@/lib/admin/guards'
import { resolveAdminSelectedCompanyReadScope, resolveAdminTenantReadScope } from '@/lib/tenant/adminScope'
import { readWritableSwitchCompanyIds as readWritableCompanyIds } from '@/lib/operations/switchCompanyWriteScope'
import { listMeteringPointsBySiteIds } from '@/lib/masterdata/db'
import { withRejectionReasons } from '@/lib/operations/rejectionReasons'
import { canWriteOperationTaskCompany, listAllOperationTasks } from '@/lib/operations/db'
import {
 runOperationsTaskAutoResolutionSweepAction,
 updateOperationTaskStatusFromAdminAction,
} from '@/app/admin/operations/actions'
import { isTaskLikelyResolved } from '@/lib/operations/taskResolution'
import { needsUnderlayCorrectionDecision, UNDERLAY_CORRECTION_TASK_TYPE, UNDERLAY_DECISION_MESSAGES, UNDERLAY_DECISION_SAVED, UNDERLAY_RELEASE_SETTLED } from '@/lib/billing/underlayCorrectionTask'
import { readCorrectedUnderlayExits } from '@/lib/billing/correctedInvoiceHolds'
import { ACTOR_TEST_CASE_MESSAGES, ACTOR_TEST_CASE_SAVED, ACTOR_TEST_TASK_TYPE } from '@/lib/ediel/sla/actorTestWatch'
import UnderlayCorrectionDecision from './UnderlayCorrectionDecision'
import ProductionCreditDecision from './ProductionCreditDecision'
import { needsProductionCreditDecision, PRODUCTION_CREDIT_MESSAGES, PRODUCTION_CREDIT_SAVED } from '@/lib/billing/productionCreditDecision'
import ActorTestCase from './ActorTestCase'
import AnswerAlarmNote from './AnswerAlarmNote'
import { readAnswerAlarmStatus } from '@/lib/ediel/operations/answerAlarm'
import AnswerSection from './AnswerSection'
import TaskGuide from './TaskGuide'
import { operationTaskLabel, PORTAL_WITHDRAWAL_TASK } from '@/lib/operations/taskGuide'
import { StaffText } from '@/components/admin/StaffText'
import { isUuid } from '@/lib/validation/uuid'
import ProductionReceiptButton from './ProductionReceiptButton'
import { waitingProduction } from '@/lib/ediel/production/productionReceipt'
import type {
 CustomerSiteRow,
 MeteringPointRow,
} from '@/lib/masterdata/types'
import type {
 CustomerOperationTaskRow,
 PowerOfAttorneyRow,
} from '@/lib/operations/types'
import { formatStatusLabel } from '@/lib/ui/format'

export const dynamic = 'force-dynamic'

type TasksPageProps = {
 searchParams: Promise<{
 status?: string
 page?: string
 priority?: string
 q?: string
 decision?: string
 taskId?: string
 actorTest?: string
 }>
}

function TaskDescription({ task, technical }: { task: CustomerOperationTaskRow; technical: boolean }) {
 if (task.task_type === 'cancelled_permission_request') {
   return <div role="note" aria-label="Annullerad begäran" className="rounded-xl bg-amber-50 p-3 text-amber-950">
     <strong>Ingen ny begäran skickades. </strong>
     <StaffText value={task.description} technical={technical} />
   </div>
 }
 const codes = task.task_type === 'ediel_negative_aperak' ? task.metadata?.rejectionCodes : null
 return <>
 <StaffText value={task.description} technical={technical} />
 {technical && typeof codes === 'string' && codes ? <details className="mt-1 text-xs text-slate-600">
   <summary className="cursor-pointer font-semibold">Nätägarens felkoder</summary>{codes}
 </details> : null}
 </>
}

function taskTypeLabel(value: string): string {
 if (value === 'cancelled_permission_request') return 'Annullerad begäran'
 const labels: Record<string, string> = {
   power_of_attorney_missing: 'Fullmakt saknas', power_of_attorney_not_signed: 'Fullmakt behöver signeras',
   metering_point_missing: 'Mätpunkt saknas', meter_point_id_missing: 'Mätpunktsnummer saknas',
   grid_owner_missing: 'Nätägare saknas', grid_area_missing: 'Nätområde saknas', price_area_missing: 'Elområde saknas',
   current_supplier_missing: 'Nuvarande elhandlare saknas', move_in_date_missing: 'Inflyttningsdatum saknas',
   ediel_answer_review: 'Meddelande som väntar på svar',
 }
 return operationTaskLabel(value) ?? labels[value] ?? 'Uppgift att följa upp'
}

/** R-ALLM-X-063: vem uppgiften är tilldelad, svarsfristen och vägen till meddelandet. */
function ResponseRiskNote({ task, userId }: { task: CustomerOperationTaskRow; userId: string }) {
 if (task.task_type !== 'ediel_response_risk') return null
 const metadata = task.metadata && typeof task.metadata === 'object' ? task.metadata as Record<string, unknown> : {}
 const messageId = typeof metadata.edielMessageId === 'string' ? metadata.edielMessageId : null
 const environment = metadata.environment === 'production' ? 'production' : 'test'
 return (
 <p className="mt-2 text-xs font-semibold text-slate-900">
 {task.assigned_to === userId ? 'Tilldelad dig.' : task.assigned_to ? 'Tilldelad en annan användare.' : 'Ingen ansvarig är registrerad.'}
 {messageId ? <>{' '}<Link href={`/admin/ediel/process-watches?environment=${environment}&sourceId=${encodeURIComponent(messageId)}`} className="underline focus-visible:outline">Öppna bevakningen</Link></> : null}
 </p>
 )
}

function statusStyle(status: string): string {
 if (status === 'done') {
 return 'bg-emerald-100 text-emerald-700 '
 }

 if (status === 'blocked' || status === 'cancelled') {
 return 'bg-red-100 text-red-700 '
 }

 return 'bg-amber-100 text-amber-700 '
}

function priorityStyle(priority: string): string {
 if (priority === 'critical') {
 return 'bg-red-100 text-red-700 '
 }

 if (priority === 'high') {
 return 'bg-orange-100 text-orange-700 '
 }

 if (priority === 'normal') {
 return 'bg-amber-100 text-amber-700 '
 }

 return 'bg-slate-100 text-slate-700 '
}

// Uppgifter om sistahandsleverans avslutas i ärendet, där steget och underlaget registreras.
function lastResortCaseId(task: CustomerOperationTaskRow): string | null {
 const id = task.task_type.startsWith('last_resort_') ? task.metadata?.lastResortCaseId : null
 return typeof id === 'string' ? id : null
}

function LastResortCaseLink({ id }: { id: string | null }) {
 return <Link href={`/admin/ediel/last-resort/${id}`} className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 ">Öppna ärendet</Link>
}

/** Ett mottaget Z04A eller Z04D. Ärendet om sistahandsleverans öppnas när startdatumet kräver det eller när datumen inte avgör. */
function SupplyNoticeLinks({ task, canWrite }: { task: CustomerOperationTaskRow; canWrite: boolean }) {
 if (task.task_type === 'ediel_answer_review' && typeof task.metadata?.edielMessageId === 'string') {
  return <Link href={`/admin/operations/tasks?taskId=${task.id}#svara`} className="inline-flex rounded-xl bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">{task.status === 'done' || task.status === 'cancelled' ? 'Se svaret' : 'Svara nätägaren'}</Link>
 }
 const received = task.task_type === 'ediel_supply_reception'
 const id = (received || task.task_type === 'last_resort_notice') && task.status !== 'done' ? task.metadata?.lastResortMessageId : null
 if (typeof id !== 'string') return null
 const periods = Array.isArray(task.metadata?.receptionPeriods) ? task.metadata.receptionPeriods : []
 const lastResort = !received || ['last_resort', 'crosses_2027_07_01', 'undetermined'].some((period) => periods.includes(period))
 const className = 'inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 '
 const waiting = received ? waitingProduction(task.metadata) : []
 return <>
  {waiting.length ? <ul className="w-full list-disc pl-5 text-xs text-slate-700">{waiting.map(line => <li key={line}>{line}</li>)}</ul> : null}
  {received ? <Link href={`/admin/messages/${encodeURIComponent(id)}`} className={className}>Öppna meddelandet</Link> : null}
  {canWrite && received && task.status !== 'cancelled' && !periods.includes('mandatory_purchase') ?
    <Link href={`/admin/ediel/regulated-supply?message=${encodeURIComponent(id)}`} className={className}>Koppla godkänt underlag för anvisning</Link> : null}
  {canWrite && received && task.status !== 'cancelled' && periods.includes('mandatory_purchase') ? <ProductionReceiptButton taskId={task.id} /> : null}
  {lastResort ? <Link href={`/admin/ediel/last-resort?message=${encodeURIComponent(id)}`} className={className}>Registrera ärende</Link> : null}
 </>
}

// Bolagets egen uppsägning stängs av bevis på sidan Lagkrav, inte med ett statusbyte.
function TerminationNoticeLink() {
 return <Link href="/admin/operations/lagkrav#uppsagning" className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 ">Öppna uppsägningen</Link>
}

function ActionButton({
 editionVersion,
 taskId,
 status,
 label,
 canWrite = false,
}: {
 editionVersion?: string
 taskId: string
 status: string
 label: string
 canWrite?: boolean
}) {
 if (!canWrite) return null
 return (
 <form action={updateOperationTaskStatusFromAdminAction}>
 <input type="hidden" name="task_id" value={taskId} />
 <input type="hidden" name="status" value={status} />
 {editionVersion ? <label>Skäl utan personuppgifter
 <input type="hidden" name="version" value={editionVersion} />
 <textarea required name="reason" maxLength={1000} className="block rounded border p-2" />
 </label> : null}
 <button className="inline-flex rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 ">
 {label}
 </button>
 </form>
 )
}

function KpiCard({
 label,
 value,
 hint,
}: {
 label: string
 value: number
 hint: string
}) {
 return (
 <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="text-sm font-medium text-slate-700 ">
 {label}
 </div>
 <div className="mt-3 text-3xl font-semibold text-slate-950 ">
 {value}
 </div>
 <div className="mt-2 text-sm text-slate-700 ">
 {hint}
 </div>
 </div>
 )
}

function taskSiteLabel(
 task: CustomerOperationTaskRow,
 sites: CustomerSiteRow[]
): string {
 if (!task.site_id) return '—'
 const site = sites.find((site) => site.id === task.site_id && site.customer_id === task.customer_id)
 return site ? [site.site_name, site.street, site.facility_id].filter(Boolean).join(' · ') || 'Anläggningsuppgifter saknas' : 'Anläggningsuppgifter saknas'
}

function taskMeteringPointLabel(
 task: CustomerOperationTaskRow,
 meteringPoints: MeteringPointRow[]
): string {
 if (!task.metering_point_id) return '—'
 return (
 meteringPoints.find((point) => point.id === task.metering_point_id && point.site_id === task.site_id)?.meter_point_id ??
 'Mätpunktsnummer saknas'
 )
}

function FinalInvoiceDeadline({ task }: { task: CustomerOperationTaskRow }) {
  const deadline = task.task_type === SUPPLY_END_TASK_TYPE && ACTIVE_SUPPLY_END_TASK_STATUSES.includes(task.status) ? finalInvoiceDeadline(task.due_at) : null
  return deadline ? <p className={`mt-1 text-sm font-semibold ${deadline.urgent ? 'text-red-800' : 'text-slate-800'}`}>{deadline.text}</p> : null
}

export default async function AdminOperationsTasksPage({
 searchParams,
}: TasksPageProps) {
 const context = await requireAdminPageKeyAccess('operations.tasks')
 const tenantScope = await resolveAdminTenantReadScope(context)
 const companyId = tenantScope.companyId
 const canReadCustomer = tenantScope.isPlatformAdmin || canOpenCustomerDetail(context.permissions)

 const resolvedSearchParams = await searchParams
 const supabase = await createSupabaseServerClient()
 const {
 data: { user },
 } = await supabase.auth.getUser()

 const status = (resolvedSearchParams.status ?? 'all').trim()
 const priority = (resolvedSearchParams.priority ?? 'all').trim()
 const query = (resolvedSearchParams.q ?? '').trim()

 const taskId = resolvedSearchParams.taskId
 if (taskId !== undefined && !isUuid(taskId)) throw new InvalidReadModelResponseError()
 const requestedPage = Number(resolvedSearchParams.page)
 const result = await listAllOperationTasks(supabase, {
 page: Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1,
 taskId,
 status,
 priority,
 query,
 companyId,
 })

 const { page, pages } = result
 const tasks = await withRejectionReasons(result.tasks)
 // Bolaget hämtas alltid från den behörighetskontrollerade sessionen.
 function pageLink(destination: number) {
   const params = new URLSearchParams({ status, priority, page: String(destination) })
   if (query) params.set('q', query)
   if (taskId) params.set('taskId', taskId)
   return '/admin/operations/tasks?' + params.toString()
 }
 if (taskId && tasks.some(task => task.id !== taskId)) throw new InvalidReadModelResponseError()
 if (companyId && tasks.some(task => task.company_id !== companyId)) throw new InvalidReadModelResponseError()

 const withdrawals = tasks.some(task => task.task_type === PORTAL_WITHDRAWAL_TASK)
   ? await (await import('@/lib/operations/portalWithdrawalGuide')).readPortalWithdrawals(
       supabase, tasks, { ...tenantScope, permissions: context.permissions },
     )
   : undefined

 const reviewCandidates = tasks.flatMap(task =>
   task.company_id && task.customer_id && task.task_type === SUPPLY_END_TASK_TYPE && ACTIVE_SUPPLY_END_TASK_STATUSES.includes(task.status)
     ? [{ id: task.id, companyId: task.company_id, customerId: task.customer_id, isSupplyEndTask: true }]
     : [])
 const reviewRead = await readResult(
   () => readSupplyEndTaskReviewIds(supabase, companyId, reviewCandidates, ACTIVE_SUPPLY_END_TASK_STATUSES),
   SUPPLY_END_REVIEW_READ,
 )
 const review = reviewRead.kind === 'unavailable' ? null : reviewRead.data
 const knownSupplyEndTaskIds = new Set(reviewCandidates.map(task => task.id))
 const taskReviewCopy = (id: string) => {
   if (!knownSupplyEndTaskIds.has(id)) return null
   if (review?.taskIds.has(id)) return SUPPLY_END_TASK_REVIEW_COPY
   if (!review || review.unverifiedTaskIds.has(id)) return SUPPLY_END_TASK_UNVERIFIED_COPY
   return SUPPLY_END_TASK_CONFIRMATION_COPY
 }

 const selectedCompany = await resolveAdminSelectedCompanyReadScope(context, { allowMissing: true })
 const canEditTasks = await canPresentAdminAction(['masterdata.write'])
 const decisionCode = resolvedSearchParams.decision ?? ''
 const decisionMessages = { ...UNDERLAY_DECISION_MESSAGES, ...PRODUCTION_CREDIT_MESSAGES }
 const decisionMessage = Object.hasOwn(decisionMessages, decisionCode) ? decisionMessages[decisionCode] : null
 const decisionSaved = [...UNDERLAY_DECISION_SAVED, ...PRODUCTION_CREDIT_SAVED].includes(decisionCode)
 const actorTestCode = resolvedSearchParams.actorTest ?? ''
 const actorTestMessage = Object.hasOwn(ACTOR_TEST_CASE_MESSAGES, actorTestCode) ? ACTOR_TEST_CASE_MESSAGES[actorTestCode] : null
 const canWriteCommunication = await canPresentAdminAction(['communication.write'])
 const answerAlarms = await readAnswerAlarmStatus(tasks)
 const decisionSettled = decisionCode === UNDERLAY_RELEASE_SETTLED
 const canDecideCorrection = await canPresentAdminAction(['billing_underlay.write'])
 const correctionTasks = tasks.filter(task => task.task_type === UNDERLAY_CORRECTION_TASK_TYPE && !['done', 'cancelled', 'completed'].includes(task.status))
 const correctionExits = canDecideCorrection && correctionTasks.length > 0 ? await readCorrectedUnderlayExits(correctionTasks).catch(() => null) : undefined
 let writableCompanyIds = new Set<string>()
 if (canEditTasks && tenantScope.isPlatformAdmin) {
   writableCompanyIds = await readWritableCompanyIds(supabase, [selectedCompany.companyId, ...tasks.map(task => task.company_id)])
 } else if (canEditTasks && companyId && await canWriteOperationTaskCompany(supabase, companyId)) {
   writableCompanyIds.add(companyId)
 }
 const canWriteTask = (task: CustomerOperationTaskRow) => Boolean(task.company_id && writableCompanyIds.has(task.company_id))
 const canSweep = Boolean(selectedCompany.companyId && writableCompanyIds.has(selectedCompany.companyId))

 // Bara rader som kan påverka de visade uppgifterna. Behåll sessionsklienten,
 // radskyddet och samma bolagsfilter även i plattformens bolagsvy.
 const siteIds = [...new Set(tasks.flatMap(task => task.site_id ? [task.site_id] : []))]
 const poaCustomers = [...new Set(tasks.flatMap(task =>
   task.customer_id && ['power_of_attorney_missing', 'power_of_attorney_not_signed'].includes(task.task_type)
     ? [task.customer_id] : []))]
 const sites: CustomerSiteRow[] = []
 const meteringPoints: MeteringPointRow[] = []
 const powersOfAttorney: PowerOfAttorneyRow[] = []
 // Håll även långa urval under gränsen för en enskild fråge-URL.
 for (let offset = 0; offset < siteIds.length; offset += 100) {
   let query = supabase.from('customer_sites').select('*').in('id', siteIds.slice(offset, offset + 100))
   if (companyId) query = query.eq('company_id', companyId)
   const { data, error } = await query.order('created_at', { ascending: false })
   if (error) throw error
   const visible = (data ?? []) as CustomerSiteRow[]
   sites.push(...visible)
   meteringPoints.push(...await listMeteringPointsBySiteIds(supabase, visible.map(site => site.id), { companyId }))
 }
 for (let offset = 0; offset < poaCustomers.length; offset += 100) {
   let query = supabase.from('powers_of_attorney').select('*')
     .in('customer_id', poaCustomers.slice(offset, offset + 100)).eq('scope', 'supplier_switch')
   if (companyId) query = query.eq('company_id', companyId)
   const { data, error } = await query.order('created_at', { ascending: false })
   if (error) throw error
   powersOfAttorney.push(...(data ?? []) as PowerOfAttorneyRow[])
 }

 const openTasks = tasks.filter((task) =>
 ['open', 'in_progress', 'blocked', 'action_required'].includes(task.status)
 )
 const ownResponseRisks = openTasks.filter((task) => task.task_type === 'ediel_response_risk' && task.assigned_to === context.userId)
 const criticalTasks = tasks.filter((task) => task.priority === 'critical')
 const likelyResolvedTasks = openTasks.filter((task) =>
 isTaskLikelyResolved({
 task,
 sites,
 meteringPoints,
 powersOfAttorney,
 })
 )

 const blockerFirst = [...openTasks].sort((a, b) => {
 const priorityRank = (value: string): number => {
 switch (value) {
 case 'critical':
 return 4
 case 'high':
 return 3
 case 'normal':
 return 2
 default:
 return 1
 }
 }

 const statusRank = (value: string): number => {
 switch (value) {
 case 'blocked':
 return 3
 case 'in_progress':
 return 2
 case 'open':
 return 1
 default:
 return 0
 }
 }

 const byStatus = statusRank(b.status) - statusRank(a.status)
 if (byStatus !== 0) return byStatus

 const byPriority = priorityRank(b.priority) - priorityRank(a.priority)
 if (byPriority !== 0) return byPriority

 return (
 new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
 )
 })

 return (
 <div className="min-h-screen">
 <AdminHeader
 title="Driftuppgifter"
 subtitle="Hantera öppna, blockerade, prioriterade och sannolikt lösta uppgifter i driftkön."
 userEmail={user?.email ?? null}
 />

 <div className="min-w-0 space-y-4 p-4 lg:p-6">
 {taskId && tasks.some(task => task.task_type === 'ediel_answer_review') ? <AnswerSection client={supabase} taskId={taskId} isPlatformAdmin={tenantScope.isPlatformAdmin} canReadCustomer={canReadCustomer} /> : null}
 {actorTestMessage ? <p role={actorTestCode === ACTOR_TEST_CASE_SAVED ? 'status' : 'alert'} className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-900">{actorTestMessage}</p> : null}
 {correctionExits === null ? (
 <p role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
 {adminProblem('GX-OPERATIONS-TASKS-01', 'Utkast och stoppade exporter för rättade mätvärden kunde inte läsas. Ladda om sidan.')}
 </p>
 ) : null}
 {decisionMessage ? (
 <p role={decisionSaved || decisionSettled ? 'status' : 'alert'} className={`rounded-2xl border p-4 text-sm font-semibold ${decisionSaved ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : decisionSettled ? 'border-slate-200 bg-slate-50 text-slate-800' : 'border-red-200 bg-red-50 text-red-950'}`}>
 {decisionMessage}
 </p>
 ) : null}
 {ownResponseRisks.length > 0 ? (
 <section role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-950">
 {ownResponseRisks.length === 1 ? 'Ett Ediel-svar är tilldelat dig och svarstiden hotas.' : `${ownResponseRisks.length} Ediel-svar är tilldelade dig och svarstiden hotas.`}
 </section>
 ) : null}
 <section className="grid gap-4 xl:grid-cols-4">
 <KpiCard
 label="Öppna uppgifter"
 value={result.open}
 hint="Alla som kräver handläggning med valda filter."
 />
 <KpiCard
 label="Blockerade"
 value={result.blocked}
 hint="Uppgifter som stoppar nästa steg."
 />
 <KpiCard
 label="Kritiska"
 value={criticalTasks.length}
 hint="Högsta prioritet på den här sidan."
 />
 <KpiCard
 label="Kan sannolikt stängas"
 value={likelyResolvedTasks.length}
 hint="Uppgifter på den här sidan som verkar vara kompletterade."
 />
 </section>

 <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm ">
 <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
 <div>
 <h2 className="text-lg font-semibold text-slate-950 ">
 Filter och synk
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Kontrollera om uppgifter kan avslutas efter att kunduppgifter, fullmakter eller fakturaunderlag har uppdaterats.
 </p>
 </div>

 {answerAlarms === null ? <p role="alert" className="text-sm text-amber-900">{adminProblem('GX-OPERATIONS-TASKS-02', 'Det gick inte att läsa om mejlen om svar har gått iväg. Läs in sidan igen.', 'verify')}</p> : null}
 {canEditTasks && !selectedCompany.companyId ? <p className="text-sm text-slate-600">Välj ett bolag innan du kör automatisk uppföljning.</p> : null}
 {canSweep ? <form action={runOperationsTaskAutoResolutionSweepAction}>
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Kör automatisk uppföljning
 </button>
 </form> : null}
 </div>

 <form className="grid gap-4 xl:grid-cols-[1.3fr_220px_220px_auto]">
 <input aria-label="Sök på uppgift, typ, kund eller anläggning"
 name="q"
 defaultValue={query}
 placeholder="Sök på uppgift, typ, kund eller anläggning"
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm outline-none focus:border-emerald-700 "
 />

 <select aria-label="Status"
 name="status"
 defaultValue={status}
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 >
 <option value="all">Alla statusar</option>
 <option value="open">Öppen</option>
 <option value="in_progress">Pågår</option>
 <option value="blocked">Blockerad</option>
 <option value="done">Klar</option>
 <option value="cancelled">Avbruten</option>
 </select>

 <select aria-label="Prioritet"
 name="priority"
 defaultValue={priority}
 className="h-11 rounded-2xl border border-slate-300 px-4 text-sm "
 >
 <option value="all">Alla prioriteter</option>
 <option value="low">Låg</option>
 <option value="normal">Normal</option>
 <option value="high">Hög</option>
 <option value="critical">Akut</option>
 </select>

 <div className="flex gap-3">
 <button className="rounded-2xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 ">
 Filtrera
 </button>
 <Link
 href="/admin/operations/tasks"
 className="inline-flex items-center rounded-2xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 "
 >
 Rensa
 </Link>
 </div>
 </form>
 </section>

 <details className="rounded-2xl border border-slate-200 bg-white p-4"><summary className="cursor-pointer font-semibold text-slate-900">Prioritering och förslag</summary><section className="mt-3 grid items-start gap-4 xl:grid-cols-2">
 <div className="rounded-2xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Behöver hanteras först
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Prioriterade uppgifter på den här sidan.
 </p>
 </div>

 <div className="space-y-3 p-6">
 {blockerFirst.slice(0, 10).map((task) => {
 const reviewCopy = taskReviewCopy(task.id)
 return (
 <div
 key={task.id}
 className="rounded-2xl border border-slate-200 p-4 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusStyle(task.status)}`}>
 {formatStatusLabel(task.status)}
 </span>
 {review?.taskIds.has(task.id) ? <span className="text-xs font-semibold text-amber-900">Blockerad för granskning</span> : null}
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${priorityStyle(task.priority)}`}>
 {formatStatusLabel(task.priority)}
 </span>
 <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ">
 {taskTypeLabel(task.task_type)}
 </span>
 </div>

 <div className="mt-3 text-sm font-semibold text-slate-900 ">
 {reviewCopy?.title ?? <StaffText value={task.title} technical={tenantScope.isPlatformAdmin} />}
 </div>
 <div className="mt-1 whitespace-pre-line text-sm text-slate-700 ">
 {reviewCopy?.description ?? <TaskDescription task={task} technical={tenantScope.isPlatformAdmin} />}
 </div>
 <FinalInvoiceDeadline task={task} />
 <TaskGuide task={task} withdrawals={withdrawals} access={{ permissions: context.permissions, isPlatformAdmin: tenantScope.isPlatformAdmin, userId: context.userId }} />
 <ResponseRiskNote task={task} userId={context.userId} />
 <AnswerAlarmNote status={answerAlarms?.get(task.id)} />
 <ActorTestCase task={task} userId={context.userId} canClose={canWriteCommunication} />

 <div className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-3">
 <div>Kund: <CustomerName id={task.customer_id} /></div>
 <div>Anläggning: {taskSiteLabel(task, sites)}</div>
 <div>Mätpunkt: {taskMeteringPointLabel(task, meteringPoints)}</div>
 </div>

 <div className="mt-4 flex flex-wrap gap-2">
 {task.status !== 'open' ? (
 <ActionButton canWrite={canWriteTask(task)} taskId={task.id} status="open" label="Öppen" />
 ) : null}
 {task.status !== 'in_progress' ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="in_progress"
 label="Pågår"
 />
 ) : null}
 {task.status !== 'blocked' ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="blocked"
 label="Blockerad"
 />
 ) : null}
 <SupplyNoticeLinks task={task} canWrite={canWriteCommunication && canWriteTask(task)} />
 {task.task_type === 'grid_termination_notice' ? <TerminationNoticeLink /> : lastResortCaseId(task) ? <LastResortCaseLink id={lastResortCaseId(task)} /> : task.status !== 'done' && task.task_type !== 'ediel_answer_review' && task.task_type !== ACTOR_TEST_TASK_TYPE && !needsUnderlayCorrectionDecision(task) && !needsProductionCreditDecision(task) ? (
 <ActionButton canWrite={canWriteTask(task)} taskId={task.id} status="done" editionVersion={task.task_type==='ediel_prodat_edition_expired' ? task.updated_at : undefined} label={reviewCopy ? "Markera uppgiften som klar" : "Klar"} />
 ) : null}
 </div>
 <UnderlayCorrectionDecision task={task} canDecide={canDecideCorrection} exit={correctionExits?.get(task.id)} />
 <ProductionCreditDecision task={task} canDecide={canDecideCorrection} />
 </div>
 )
 })}

 {blockerFirst.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-700 ">
 Inga uppgifter matchade filtret.
 </div>
 ) : null}
 </div>
 </div>

 <div className="rounded-2xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Kan sannolikt stängas
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 Underlaget tyder på att dessa uppgifter kan vara färdiga. Kontrollera innan de avslutas.
 </p>
 </div>

 <div className="space-y-3 p-6">
 {likelyResolvedTasks.length === 0 ? (
 <div className="rounded-2xl border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-700 ">
 Inga uppgifter föreslås avslutade just nu.
 </div>
 ) : (
 likelyResolvedTasks.slice(0, 10).map((task) => (
 <div
 key={task.id}
 className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 "
 >
 <div className="flex flex-wrap items-center gap-2">
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${statusStyle(task.status)}`}>
 {formatStatusLabel(task.status)}
 </span>
 <span className={`rounded-full px-3 py-1 text-xs font-semibold ${priorityStyle(task.priority)}`}>
 {formatStatusLabel(task.priority)}
 </span>
 <span className="rounded-full bg-white/70 px-3 py-1 text-xs font-semibold text-emerald-800 ">
 Kan vara färdig
 </span>
 </div>

 <div className="mt-3 text-sm font-semibold text-slate-900 ">
 <StaffText value={task.title} technical={tenantScope.isPlatformAdmin} />
 </div>
 <div className="mt-1 whitespace-pre-line text-sm text-slate-700 ">
 <TaskDescription task={task} technical={tenantScope.isPlatformAdmin} />
 </div>

 <div className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-3">
 <div>Kund: <CustomerName id={task.customer_id} /></div>
 <div>Anläggning: {taskSiteLabel(task, sites)}</div>
 <div>Mätpunkt: {taskMeteringPointLabel(task, meteringPoints)}</div>
 </div>

 <div className="mt-4 flex flex-wrap gap-2">
 <ActionButton canWrite={canWriteTask(task)} taskId={task.id} status="done" editionVersion={task.task_type==='ediel_prodat_edition_expired' ? task.updated_at : undefined} label="Markera klar" />
 {task.status !== 'in_progress' ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="in_progress"
 label="Pågår"
 />
 ) : null}
 </div>
 </div>
 ))
 )}
 </div>
 </div>
 </section></details>

 <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ">
 <div className="border-b border-slate-200 px-6 py-5 ">
 <h2 className="text-lg font-semibold text-slate-950 ">
 Uppgiftslista
 </h2>
 <p className="mt-1 text-sm text-slate-700 ">
 {result.total} träffar. Sida {page} av {pages}.
 {openTasks.length < result.open && <span className="block">Visar {openTasks.length} av {result.open} öppna uppgifter. Fler öppna uppgifter finns på andra sidor.</span>}
 </p>
 {pages > 1 && <nav aria-label="Bläddra bland driftuppgifter" className="mt-3 flex gap-5 text-sm font-semibold">
 {page > 1 && <Link className="underline" href={pageLink(page - 1)}>Föregående sida</Link>}
 {page < pages && <Link className="underline" href={pageLink(page + 1)}>Nästa sida</Link>}
 </nav>}
 </div>

 <div className="overflow-x-auto">
 <table className="min-w-full text-sm">
 <thead className="bg-slate-50 ">
 <tr className="border-b border-slate-200 text-left ">
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Uppgift
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Status
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Prioritet
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Kund
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Anläggning
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Skapad
 </th>
 <th className="px-6 py-4 font-semibold text-slate-700 ">
 Åtgärder
 </th>
 </tr>
 </thead>

 <tbody>
 {tasks.length === 0 ? (
 <tr>
 <td
 colSpan={7}
 className="px-6 py-12 text-center text-sm text-slate-700 "
 >
 Inga uppgifter matchade filtret.
 </td>
 </tr>
 ) : (
 tasks.map((task) => {
 const reviewCopy = taskReviewCopy(task.id)
 const likelyResolved = isTaskLikelyResolved({
 task,
 sites,
 meteringPoints,
 powersOfAttorney,
 })

 return (
 <tr
 key={task.id}
 className="border-b border-slate-100 align-top "
 >
 <td className="px-6 py-4">
 <div className="font-medium text-slate-900 ">
 {reviewCopy?.title ?? <StaffText value={task.title} technical={tenantScope.isPlatformAdmin} />}
 </div>
 <div className="mt-1 flex flex-wrap items-center gap-2">
 <span className="text-xs text-slate-700 ">
 {taskTypeLabel(task.task_type)}
 </span>
 {likelyResolved ? (
 <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ">
 sannolikt löst
 </span>
 ) : null}
 </div>
 <div className="mt-2 whitespace-pre-line text-sm text-slate-700 ">
 {reviewCopy?.description ?? <TaskDescription task={task} technical={tenantScope.isPlatformAdmin} />}
 </div>
 <FinalInvoiceDeadline task={task} />
 <TaskGuide task={task} withdrawals={withdrawals} access={{ permissions: context.permissions, isPlatformAdmin: tenantScope.isPlatformAdmin, userId: context.userId }} />
 <ResponseRiskNote task={task} userId={context.userId} />
 <AnswerAlarmNote status={answerAlarms?.get(task.id)} />
 <ActorTestCase task={task} userId={context.userId} canClose={canWriteCommunication} />
 {tenantScope.isPlatformAdmin ? <details className="mt-2 text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Tekniska uppgifter</summary><p className="mt-1 break-all">Uppgift: {task.id} · Typ: {task.task_type} · Anläggning: {task.site_id} · Mätpunkt: {task.metering_point_id}</p></details> : null}
 </td>

 <td className="px-6 py-4">
 <span
 className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${statusStyle(
 task.status
 )}`}
 >
 {formatStatusLabel(task.status)}
 </span>
 {review?.taskIds.has(task.id) ? <p className="mt-2 text-xs font-semibold text-amber-900">Blockerad för granskning</p> : null}
 </td>

 <td className="px-6 py-4">
 <span
 className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold ${priorityStyle(
 task.priority
 )}`}
 >
 {formatStatusLabel(task.priority)}
 </span>
 </td>

 <td className="px-6 py-4">
 {!task.customer_id ? <span className="text-xs text-slate-600">Ingen kund</span> : canReadCustomer ? <Link
 href={`/admin/customers/${task.customer_id}`}
 className="text-sm font-medium text-slate-700 underline-offset-4 hover:underline "
 >
 Öppna kundkort
 </Link> : <span className="text-xs text-slate-600">Kundkortet kräver läsbehörighet.</span>}
 </td>

 <td className="px-6 py-4 text-xs text-slate-700 ">
 <div>{taskSiteLabel(task, sites)}</div>
 <div className="mt-1">
 {taskMeteringPointLabel(task, meteringPoints)}
 </div>
 </td>

 <td className="px-6 py-4 text-slate-700 ">
 {formatSwedishTime(task.created_at)}
 </td>

 <td className="px-6 py-4">
 {canWriteTask(task) ? <details><summary className="cursor-pointer text-sm font-semibold text-slate-700">Hantera uppgift</summary><div className="mt-2 flex flex-wrap gap-2">
 {task.status !== 'open' ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="open"
 label="Öppen"
 />
 ) : null}
 {task.status !== 'in_progress' ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="in_progress"
 label="Pågår"
 />
 ) : null}
 {task.status !== 'blocked' ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="blocked"
 label="Blockerad"
 />
 ) : null}
 <SupplyNoticeLinks task={task} canWrite={canWriteCommunication && canWriteTask(task)} />
 {task.task_type === 'grid_termination_notice' ? <TerminationNoticeLink /> : lastResortCaseId(task) ? <LastResortCaseLink id={lastResortCaseId(task)} /> : task.status !== 'done' && task.task_type !== 'ediel_answer_review' && task.task_type !== ACTOR_TEST_TASK_TYPE && !needsUnderlayCorrectionDecision(task) && !needsProductionCreditDecision(task) ? (
 <ActionButton canWrite={canWriteTask(task)}
 taskId={task.id}
 status="done" editionVersion={task.task_type==='ediel_prodat_edition_expired' ? task.updated_at : undefined}
 label={reviewCopy ? 'Markera uppgiften som klar' : likelyResolved ? 'Stäng som löst' : 'Klar'}
 />
 ) : null}
 </div></details> : task.task_type === 'ediel_answer_review' ? <SupplyNoticeLinks task={task} canWrite={false} /> : <span className="text-xs text-slate-600">Läsbehörighet</span>}
 <UnderlayCorrectionDecision task={task} canDecide={canDecideCorrection} exit={correctionExits?.get(task.id)} />
 <ProductionCreditDecision task={task} canDecide={canDecideCorrection} />
 </td>
 </tr>
 )
 })
 )}
 </tbody>
 </table>
 </div>
 </section>
 </div>
 </div>
 )
}