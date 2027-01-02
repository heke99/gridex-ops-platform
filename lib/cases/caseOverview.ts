import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import 'server-only'
import { FINAL_INVOICE_WARN_DAYS, finalInvoiceDeadline } from '@/lib/admin/supplyEndTaskReview'
import { workQueueCustomerHref } from '@/app/admin/work-queue/customerHref'
import { canOpenCustomerDetail, getAdminPageRequirement, hasPermissionRequirement } from '@/lib/admin/accessModel'
import { canOpenAdminHref } from '@/lib/admin/hrefAccess'
import { protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { readByIds } from '@/lib/db/completeRead'
import { InvalidReadModelResponseError, readResult } from '@/lib/read-models/readResult'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { checkWithOwner, missingReason, refusalTitle } from '@/lib/operations/gridOwnerRejection'
import { switchDeadlines } from './switchDeadlines'
import { isRefusalTask, readSwitchRefusals, readTaskRefusals, type Refusal } from './refusalReasons'
import { caseNextStep, caseReason, caseStatus, caseTitle, isRefused, plainText } from './casePresentation'
import { CASE_SOURCES, type CaseSourceRow, type CaseSourceScope } from './caseSources'
import { CASE_TABS, isCaseTab, isCaseType, type CaseActor, type CaseFilter, type CaseItem, type CaseList, type CaseTab } from './caseTypes'

export const CASES_PER_PAGE = 50
const SOURCE_LABELS: Record<string, string> = {
  automatiskt_nej: 'automatiska nej', customer_operation_tasks: 'uppgifter', customer_info_requests: 'uppgiftsbegäran', grid_owner_data_requests: 'begäran till nätägare',
  grid_owner_information_requests: 'anläggningsuppgifter', supplier_switch_requests: 'leverantörsbyten', ediel_inbound_cases: 'inkommande meddelanden',
  customer_operation_events: 'händelser', customer_operation_jobs: 'automatiska steg', outbound_requests: 'utskick', customer_cases: 'kundärenden',
}
const QUEUE_SOURCES = ['automatiskt_nej', 'customer_operation_tasks', 'grid_owner_data_requests', 'grid_owner_information_requests',
  'supplier_switch_requests', 'customer_operation_events', 'customer_operation_jobs', 'outbound_requests']

type Row = {
  source: string; id: string; company_id: string | null; bolag: string | null; customer_id: string | null; customer_name: string | null; customer_number: string | null; customer_status?: string | null; ref?: string | null
  type: string; tab: string; kind: string | null; party: string | null; title: string | null; status: string | null; grid_owner_id: string | null
  updated_at: string | null; due_at: string | null; resolved_at: string | null; resolved_by: string | null; last_editor: string | null
  recorded: boolean; message: string | null; extra: (CaseSourceRow & { detail?: string | null }) | null
}
type Answer = { rows: Row[]; counts: Record<CaseTab, number>; gridOwners: string[]; companyId: string | null }
type Rpc = (name: 'gridex_case_overview_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
type Reader = Pick<CaseSourceScope, 'isPlatformAdmin'> & { permissions: string[] }

/** Varje källa kräver samma behörighet som sin egen sida: supportärenden, uppgiftsbegäran och arbetskön. */
export function readableCaseSources(reader: Reader): string[] {
  const may = (key: 'operations.tasks' | 'support.cases' | 'customer.info_requests') => reader.isPlatformAdmin || hasPermissionRequirement(reader.permissions, getAdminPageRequirement(key))
  return [...(may('operations.tasks') ? QUEUE_SOURCES : []), ...(may('customer.info_requests') ? ['customer_info_requests'] : []),
    ...(may('support.cases') ? ['customer_cases'] : []), ...(reader.isPlatformAdmin ? ['ediel_inbound_cases'] : [])]
}

function answerOf(data: unknown, scope: CaseSourceScope): Answer {
  const answer = data as Answer | null
  if (!answer || !Array.isArray(answer.rows) || !Array.isArray(answer.gridOwners)
    || CASE_TABS.some(tab => !Number.isSafeInteger(answer.counts?.[tab.id]))
    || answer.rows.some(row => !isCaseTab(row.tab) || !isCaseType(row.type) || (typeof row.company_id !== 'string' && !(scope.isPlatformAdmin && row.source === 'ediel_inbound_cases'))
      || (scope.companyId !== null && row.company_id !== scope.companyId)
      || (scope.customerId !== null && row.customer_id !== scope.customerId))) throw new InvalidReadModelResponseError()
  return answer
}

/** Länken till ärendet, eller till kundkortet när läsaren inte får öppna ärendets egen sida. */
export function caseHref(row: Pick<Row, 'source' | 'id' | 'customer_id' | 'kind' | 'extra' | 'ref'>, reader: Reader): string | null {
  const id = encodeURIComponent(row.id)
  const own = row.extra ? row.extra.href
    : row.source === 'customer_operation_tasks' ? `/admin/operations/tasks?taskId=${id}`
    : row.source === 'grid_owner_data_requests' ? `/admin/operations/grid-owner-requests/${id}`
    : row.source === 'supplier_switch_requests' ? `/admin/operations/switches/${id}`
    : row.source === 'ediel_inbound_cases' ? row.ref ? `/admin/ediel/messages/${encodeURIComponent(row.ref)}` : null
    : row.source === 'outbound_requests' ? `/admin/outbound?requestId=${id}`
    : row.source === 'customer_cases' && row.kind === 'support'
      ? reader.isPlatformAdmin ? row.customer_id && `/admin/customer-cases?customer=${row.customer_id}` : `/admin/customer-cases/${id}`
    : row.source === 'customer_cases' && reader.isPlatformAdmin ? `/admin/ediel/operational-cases?caseId=${id}`
    : null
  const mayOpenCard = reader.isPlatformAdmin || canOpenCustomerDetail(reader.permissions)
  if (own?.startsWith('/admin/customers/')) return mayOpenCard ? workQueueCustomerHref(own, reader.isPlatformAdmin, false) : null
  if (own && canOpenAdminHref(reader, own)) return own
  if (!row.customer_id || !mayOpenCard) return null
  const tab = row.source === 'customer_info_requests' || row.source === 'grid_owner_information_requests' ? '?tab=data-requests' : ''
  return workQueueCustomerHref(`/admin/customers/${row.customer_id}${tab}`, reader.isPlatformAdmin, false)
}

/** Namn på dem som löste ärenden. Bolagets personal får bara namn på den som har eller har haft ett konto i ärendets bolag. */
async function resolverNames(rows: Row[], isPlatformAdmin: boolean): Promise<(row: Row, userId: string) => string> {
  const ids = [...new Set(rows.flatMap(row => [row.resolved_by, row.last_editor].filter((id): id is string => Boolean(id))))]
  if (ids.length === 0) return () => ''
  // Superadmin ser alla namn. För bolagets personal läses medlemmarna i radernas bolag, som alltid är läsarens eget.
  const companies = isPlatformAdmin ? [] : [...new Set(rows.flatMap(row => row.company_id ?? []))]
  // Kontot har inget bolag. Något av radernas bolag behövs bara för att öppna läsningen.
  const anyCompany = rows.find(row => row.company_id)?.company_id
  if (!anyCompany) return () => 'Gridex'
  const [profiles, members] = await Promise.all([
    // Vem som får se namnet avgörs av medlemskapet nedan.
    readByIds<{ id: string; full_name: string | null; email: string | null }>(ids, (chunk, from, to) =>
      tenantDb(anyCompany).unscoped().from('user_profiles').select('id,full_name,email').in('id', chunk).order('id').range(from, to)),
    mapWithConcurrency(companies, 6, companyId => readByIds<{ id: string; company_id: string; user_id: string }>(ids, (chunk, from, to) =>
      tenantSelect(companyId, 'company_memberships', 'id,company_id,user_id').in('user_id', chunk).order('id').range(from, to))).then(lists => lists.flat()),
  ])
  const names = new Map(profiles.map(profile => [profile.id, profile.full_name?.trim() || profile.email?.trim() || null]))
  const memberships = new Set(members.map(member => `${member.company_id}:${member.user_id}`))
  return (row, userId) => isPlatformAdmin || memberships.has(`${row.company_id}:${userId}`)
    ? names.get(userId) ?? 'En användare som inte finns kvar' : 'Gridex'
}

/** Namnen på nätägarna i läsarens egna ärenden. Gemensamma nätägare går inte att läsa med bolagets roll. */
async function gridOwnerNames(ids: string[], companyId: string | undefined): Promise<Map<string, string>> {
  if (!companyId) return new Map()
  // Gemensamma nätägare har inget bolag. Bara id från läsarens egna rader slås upp.
  const owners = await readByIds<{ id: string; name: string | null }>(ids, (chunk, from, to) =>
    tenantDb(companyId).unscoped().from('grid_owners').select('id,name').in('id', chunk).order('id').range(from, to))
  return new Map(owners.flatMap(owner => owner.name ? [[owner.id, owner.name] as const] : []))
}

function resolvedByText(row: Row, nameOf: (row: Row, userId: string) => string): string {
  if (row.source === 'automatiskt_nej') return 'Systemet'
  if (row.resolved_by) return nameOf(row, row.resolved_by)
  if (!row.recorded) return 'Inte sparat vem'
  return row.last_editor ? `Systemet. Senast hanterat av ${nameOf(row, row.last_editor)}` : 'Systemet'
}

function item(row: Row, reader: Reader, owners: Map<string, string>, refusal: Refusal | undefined, nameOf: (row: Row, userId: string) => string, now: Date): CaseItem {
  const facts = { ...row, tab: row.tab as CaseTab, type: row.type as CaseItem['type'] }
  // Källans egna texter prövas också: en teknisk kod ersätts av den allmänna texten.
  const rejectedTask = isRefusalTask(row)
  if (rejectedTask) {
    facts.title = refusalTitle
    facts.message = null
    refusal ??= { reason: missingReason, step: checkWithOwner }
  }
  const general = caseNextStep(facts)
  const next = row.extra ? { step: plainText(row.extra.step) ?? general.step, who: row.extra.who as CaseActor } : general
  return {
    key: `${row.source}:${row.id}`, tab: facts.tab, type: facts.type, title: caseTitle(facts),
    companyId: row.company_id, companyName: row.bolag, customerId: row.customer_id, customerName: row.customer_name, customerNumber: row.customer_number,
    customerArchived: facts.tab !== 'arkiv' && row.customer_status === 'archived',
    gridOwnerName: (row.grid_owner_id && owners.get(row.grid_owner_id)) || row.extra?.gridOwnerName || null, status: (row.extra && plainText(row.extra.status)) ?? caseStatus({ ...facts, status: row.extra ? null : row.status }), step: facts.tab === 'arkiv' ? next.step : refusal?.step ?? next.step, who: next.who,
    reason: row.extra ? facts.tab === 'atgard' ? plainText(row.extra.detail) : null : refusal?.reason ?? caseReason(facts),
    invoiceDeadline: row.kind === 'final_invoice_pending' ? finalInvoiceDeadline(row.due_at, now) : null,
    late: Boolean(row.due_at && Date.parse(row.due_at) <= now.getTime()),
    dueAt: facts.tab === 'arkiv' ? null : row.due_at, updatedAt: row.updated_at, resolvedAt: row.resolved_at,
    resolvedBy: facts.tab === 'arkiv' ? resolvedByText(row, nameOf) : null, href: caseHref(row, reader),
    technical: reader.isPlatformAdmin ? [
      { label: 'Nätägarens felkoder', value: refusal?.codes ?? '' },
      { label: 'Källa', value: row.source }, { label: 'Id', value: row.id }, { label: 'Typ', value: row.kind ?? '' },
      { label: 'Status', value: row.status ?? '' }, { label: 'Rubrik', value: row.title ?? '' }, { label: 'Orsak', value: row.message ?? '' },
    ].filter(entry => entry.value) : null,
  }
}

type ExtraRows = Awaited<ReturnType<typeof readExtraCases>>
/** Raderna från de registrerade källorna. Läs dem en gång när flera flikar visas samtidigt. */
export async function readExtraCases(scope: CaseSourceScope): Promise<{ rows: Array<CaseSourceRow & Record<string, unknown>>; missing: string[] }> {
  const reads = await mapWithConcurrency(CASE_SOURCES.filter(source => source.allowed(scope)), 1, async source => ({
    source, result: await readResult(() => source.read(scope), { definitionVersion: 'case_overview_v1', errorCode: 'CASE_SOURCE_UNAVAILABLE' }),
  }))
  return {
    missing: reads.flatMap(({ source, result }) => result.kind === 'unavailable' ? [source.label] : []),
    rows: reads.flatMap(({ source, result }) => result.kind === 'unavailable' ? [] : result.data
      // En källa får aldrig ge rader utanför det bolag och den kund som efterfrågas.
      .filter(row => (scope.companyId === null || row.companyId === scope.companyId) && (scope.customerId === null || row.customerId === scope.customerId))
      .map(row => ({ ...row, source: source.key, detail: row.reason, reason: null }))),
  }
}

/** Anropas först när sidan har kontrollerat behörigheten och bestämt bolaget. Databasen prövar bolagsgränsen en gång till. */
export async function readCaseOverview(input: {
  scope: CaseSourceScope; filter: CaseFilter; page: number; perPage?: number; extra?: ExtraRows
  /** Räkna bara den egna fliken. Kundkortet läser alla flikar var för sig. */
  ownCount?: boolean
}): Promise<CaseList> {
  const { scope, filter } = input
  const reader = { isPlatformAdmin: scope.isPlatformAdmin, permissions: [...scope.permissions] }
  const perPage = input.perPage ?? CASES_PER_PAGE
  const search = filter.search.trim().slice(0, 120)
  const [supabase, extra, hidden] = await Promise.all([
    createSupabaseServerClient(), input.extra ?? readExtraCases(scope), search ? protectedCustomerIds(scope.companyId) : new Set<string>(),
  ])
  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc
  // Det lösta läses bara i arkivet. På de andra flikarna räknas det för sig, utan rader.
  const own = filter.tab === 'arkiv' ? 'arkiv' : 'oppna', other = own === 'arkiv' ? 'oppna' : 'arkiv'
  // Av den andra delens rader från källorna skickas bara vilka rader i arbetskön de ersätter.
  const extrasFor = (part: string) => extra.rows.flatMap((row): Array<Record<string, unknown>> => (row.tab === 'arkiv') === (part === 'arkiv') ? [row]
    : row.replaces?.length ? [{ source: row.source, id: row.id, companyId: row.companyId, customerId: row.customerId, tab: row.tab, replaces: row.replaces }] : [])
  const ask = async (page: number, sources: string[], extras: unknown[], limit: number, part = own) => {
    const { data, error } = await rpc('gridex_case_overview_v1', {
      p_company_id: scope.companyId, p_customer_id: scope.customerId, p_sources: sources,
      p_filter: { part, tab: filter.tab, type: filter.type, search, gridOwnerId: filter.gridOwnerId, from: filter.from, to: filter.to, protectedIds: [...hidden],
        finalInvoiceWarnDays: FINAL_INVOICE_WARN_DAYS },
      p_extra: extras, p_limit: limit, p_offset: (page - 1) * perPage,
    })
    if (error) throw error
    return answerOf(data, scope)
  }
  let sources = readableCaseSources(reader)
  const missing = [...extra.missing]
  const names = { definitionVersion: 'case_overview_v1', errorCode: 'CASE_NAMES_UNAVAILABLE' }
  const countOther = () => input.ownCount ? null : readResult(() => ask(1, sources, extrasFor(other), 0, other), names)
  const read = (page: number) => ask(page, sources, extrasFor(own), perPage)
  let page = Math.max(1, input.page)
  const [first, firstCount] = await Promise.all([readResult(() => read(page), { definitionVersion: 'case_overview_v1', errorCode: 'CASE_OVERVIEW_UNAVAILABLE' }), countOther()])
  let counted = firstCount
  let answer: Answer
  if (first.kind === 'ready') answer = first.data
  else {
    // En källa som inte går att läsa får inte dölja de andra. Pröva dem var för sig och läs om med dem som svarar.
    const checks = await mapWithConcurrency(sources, 6, async source => ({
      source, ok: (await readResult(() => ask(1, [source], [], 1), { definitionVersion: 'case_overview_v1', errorCode: 'CASE_SOURCE_UNAVAILABLE' })).kind === 'ready',
    }))
    if (!checks.some(check => check.ok)) throw new Error('case_overview_unavailable')
    sources = checks.filter(check => check.ok).map(check => check.source)
    missing.push(...checks.filter(check => !check.ok).map(check => SOURCE_LABELS[check.source]))
    ;[answer, counted] = await Promise.all([read(page), countOther()])
  }
  const pages = Math.max(1, Math.ceil(answer.counts[filter.tab] / perPage))
  if (page > pages) { page = pages; answer = await read(page) }
  if (counted && counted.kind !== 'ready') missing.push(own === 'arkiv' ? 'antalet öppna ärenden' : 'antalet lösta ärenden')
  const counts = counted?.kind === 'ready' ? Object.fromEntries(CASE_TABS.map(({ id }) => [id, ((id === 'arkiv') === (own === 'arkiv') ? answer : counted.data).counts[id]])) as Record<CaseTab, number>
    : { ...answer.counts, ...(counted ? Object.fromEntries(CASE_TABS.flatMap(({ id }) => (id === 'arkiv') === (own === 'arkiv') ? [] : [[id, null]])) : {}) }
  const ownerIds = [...new Set([...answer.gridOwners, ...(counted?.kind === 'ready' ? counted.data.gridOwners : [])])]
  const [people, ownerNames, refused, rejectedTasks, deadlines] = await Promise.all([
    readResult(() => resolverNames(answer.rows, scope.isPlatformAdmin), names), readResult(() => gridOwnerNames(ownerIds, scope.companyId ?? answer.companyId ?? undefined), names),
    readResult(() => readSwitchRefusals(supabase, answer.rows.flatMap(row => row.source === 'supplier_switch_requests' && row.tab === 'atgard' && row.company_id && isRefused(row) ? [{ id: row.id, company_id: row.company_id }] : [])), names),
    readResult(() => readTaskRefusals(supabase, answer.rows, reader.isPlatformAdmin), names),
    readResult(() => switchDeadlines(answer.rows.filter(row => row.source === 'supplier_switch_requests'
      && row.tab === 'vantar' && row.status === 'submitted' && !row.due_at)), names),
  ])
  if (deadlines.kind !== 'ready') missing.push('svarstider för leverantörsbyten')
  else for (const row of answer.rows) {
    if (row.source === 'supplier_switch_requests' && row.status === 'submitted') row.due_at ??= deadlines.data.get(row.id) ?? null
  }
  if (people.kind !== 'ready') missing.push('namn på handläggare')
  if (refused.kind !== 'ready' || rejectedTasks.kind !== 'ready') missing.push('nätägarens skäl')
  if (ownerNames.kind !== 'ready') missing.push('namn på nätägare')
  const nameOf = people.kind === 'ready' ? people.data : () => 'namnet kunde inte läsas'
  const owners = ownerNames.kind === 'ready' ? ownerNames.data : new Map<string, string>()
  const refusalOf = (row: Row) => {
    if (row.source === 'supplier_switch_requests' && refused.kind === 'ready') return refused.data.get(row.id)
    if (isRefusalTask(row) && rejectedTasks.kind === 'ready') return rejectedTasks.data.get(row.id)
  }
  const now = new Date()
  return {
    items: answer.rows.map(row => item(row, reader, owners, refusalOf(row), nameOf, now)), counts, page, pages,
    gridOwners: [...owners].map(([id, name]) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name, 'sv')), missing,
  }
}
