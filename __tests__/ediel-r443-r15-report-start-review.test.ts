// R44.3 R15 / T.05. Only the native partition and storage ports are synthetic.
import { beforeEach, expect, it, vi } from 'vitest'
import { applyPermissionMarketSource } from '@/lib/ediel/permissions/permissionMarketTransition'
import { buildEdielControlTowerOperationsSummary } from '@/lib/ediel/operations/controlTower'
import type { EdielMessageRow } from '@/lib/ediel/types'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ allCompanies: vi.fn(), platformGuard: vi.fn(), rpc: vi.fn(), governance: vi.fn(), event: vi.fn(), writes: vi.fn(), legal: vi.fn() }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: io.governance }))
vi.mock('@/lib/ediel/tenant/sourceLegalContext', () => ({ requireEdielInboundLegalContext: io.legal }))
vi.mock('@/lib/ediel/db', () => ({
  createEdielMessageEvent: io.event,
  listCanonicalAckConflictEvents: async () => [],
  listCanonicalDuplicateBlockEvents: async () => [],
}))
const tables: Record<string, Row[]> = {}
vi.mock('@/lib/supabase/service', () => {
  class Query {
    filters: ((r: Row) => boolean)[] = []
    constructor(readonly table: string) {}
    select() { return this }
    start = 0
    end = Number.MAX_SAFE_INTEGER
    range(start:number,end:number) { this.start=start; this.end=end; return this }
    limit() { return this }
    order() { return this }
    ilike() { return this }
    not() { return this }
    neq() { return this }
    is() { return this }
    gte() { return this }
    lte() { return this }
    eq(k: string, v: unknown) { this.filters.push(r => r[k] === v); return this }
    in(k: string, v: unknown[]) { this.filters.push(r => v.includes(r[k])); return this }
    rows() { return (tables[this.table] ?? []).filter(r => this.filters.every(f => f(r))) }
    maybeSingle() { return { data: this.rows()[0] ?? null, error: null } }
    upsert(row: Row, options: unknown) {
      expect(this.table).toBe('ediel_manual_review_items')
      expect(options).toEqual({ onConflict:'ediel_message_id,issue_type', ignoreDuplicates:true })
      const error = io.writes(row)
      const rows = tables[this.table]
      if (!error && !rows.some(r => r.ediel_message_id === row.ediel_message_id && r.issue_type === row.issue_type)) {
        rows.push({ ...row, id:id(9), created_at:'2026-12-19T13:00:00Z' })
      }
      return { error }
    }
    then(ok: (reply: unknown) => void) { return ok({ data:this.rows().slice(this.start,this.end+1), count:this.rows().length, error:null }) }
  }
  return { supabaseService:{ rpc:io.rpc, from:(table:string) => new Query(table) } }
})

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const message = { id:id(1), company_id:id(2), direction:'inbound', message_family:'PRODAT', message_code:'Z14' } as EdielMessageRow
const run = () => applyPermissionMarketSource({ actorUserId:id(7), message })
const held = (n: number) => ({
  permissionId:id(3), status:'held', reason:'permission_report_start_review_required',
  object:{ objectId:'physical-private-'+n, identityAgency:'9', messageIndex:0, messageReference:'M',
    registers:[{ lineIndex:n, lineNumber:String(n+1), registerIndex:null, registerPosition:0, segmentIndex:10+n }] },
})
const receipt = () => ({
  version:1, sourceMessageId:id(1), sourceCode:'Z14', sourcePayloadHash:'a'.repeat(64), canonicalAssessmentId:id(4),
  manifest:[held(0), held(1)], applied:false, permissionResults:[] as Row[], idempotent:false,
})
const legal = { companyId:id(2), direction:'inbound', environment:'test', actorRole:'energy_service_company',
  basisKind:'observed_source_persistence', sourceReceivedAt:'2026-12-19T12:01:02.345678Z' }
const queue = () => tables.ediel_manual_review_items
beforeEach(() => {
  vi.resetAllMocks()
  tables.ediel_manual_review_items = []
  tables.ediel_messages = [{...message,environment:'test'}]
  io.legal.mockResolvedValue(legal)
  io.rpc.mockResolvedValue({ data:receipt(), error:null })
})

// KQ7: ett hållet besked ska besvaras i tid. Uppgiften som inte kunde sparas stoppar därför inte
// svaret. Felet sparas i stället på meddelandet, och inget säger att uppgiften finns.
async function expectUnverified() {
  expect(await run()).toMatchObject({ applied:false, reviewRequired:true })
  expect(io.event).toHaveBeenCalledOnce()
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({ eventStatus:'error', edielMessageId:id(1), payload:{ rule:'T.05', reviewProjection:'unverified' } }))
}

it('a held notice continues to its reply when the task cannot be stored', async () => {
  io.writes.mockReturnValueOnce(new Error('private database details'))
  await expectUnverified()
  expect(JSON.stringify(io.event.mock.calls)).not.toContain('private database details')
})
it('routes only held physical scopes in the correct company without guessing K02 or persisting raw identifiers', async () => {
  const result = await run()
  expect(result).toMatchObject({ applied:false, reviewRequired:true })
  expect(queue()).toHaveLength(1)
  expect(io.governance).toHaveBeenCalledWith(id(2))
  expect(io.legal).toHaveBeenCalledWith(id(2),id(1))
  expect(queue()[0]).toMatchObject({ company_id:id(2), ediel_message_id:id(1), status:'open', issue_type:'ediel_z14v_f302_review',
    payload:{ environment:'test', canonicalAssessmentId:id(4), sourcePayloadHash:'a'.repeat(64), rule:'T.05', owner:'Tillståndsansvarig',
      deadlineRule:'KQ7', k02:null, dueAt:null, held:[{permissionId:id(3), messageIndex:0, segments:[10]}, {permissionId:id(3), messageIndex:0, segments:[11]}] } })
  expect(JSON.stringify(queue())).not.toContain('physical-private')
  expect(io.rpc).toHaveBeenCalledTimes(1)
  const view = (companyId:string) => buildEdielControlTowerOperationsSummary({companyId,scope:'platform'})
  expect((await view(id(2))).reportStarts?.items).toMatchObject([{title:expect.stringContaining('F302'),href:'/admin/ediel/messages/'+id(1)}])
  expect((await view(id(8))).reportStarts?.items).toEqual([])
  queue()[0].status = 'resolved'
  io.rpc.mockResolvedValue({data:{...receipt(),idempotent:true},error:null})
  await run()
  expect(queue()).toHaveLength(1)
  expect(queue()[0].status).toBe('resolved')
  expect((await view(id(2))).reportStarts?.items).toEqual([])
})
it('keeps already committed sibling effects when task storage fails and heals from the exact replay', async () => {
  const data = { ...receipt(), applied:true, manifest:[held(0), {...held(1),status:'applied',reason:null}],
    permissionResults:[{permissionId:id(3),applied:true}] }
  io.rpc.mockResolvedValue({data,error:null})
  io.writes.mockReturnValueOnce(new Error('private database details'))
  expect(await run()).toMatchObject({ applied:true, fullyApplied:false, reviewRequired:true })
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({eventStatus:'error',edielMessageId:id(1)}))
  expect(JSON.stringify(io.event.mock.calls)).not.toContain('private database details')
  io.rpc.mockResolvedValue({data:{...data,idempotent:true},error:null})
  expect(await run()).toMatchObject({applied:true,idempotent:true})
  expect(queue()).toMatchObject([{payload:{held:[{segments:[10]}]}}])
})
it.each([{companyId:id(8)},{direction:'outbound'},{actorRole:'supplier'},{environment:'invalid'}])('no queue entry when legal scope is inconsistent %o', async change => {
  io.legal.mockResolvedValue({...legal,...change})
  await expectUnverified()
  expect(io.writes).not.toHaveBeenCalled()
})
it('never accepts a cross-company conflict as a successfully persisted review', async () => {
  queue().push({company_id:id(8),issue_type:'ediel_z14v_f302_review',ediel_message_id:id(1)})
  await expectUnverified()
})
it('other holds and historical results do not enqueue date review', async () => {
  io.rpc.mockResolvedValueOnce({data:{...receipt(),manifest:[{...held(0),reason:'other'}]},error:null})
  await run()
  io.rpc.mockResolvedValueOnce({data:{applied:true,idempotent:true},error:null})
  await run()
  expect(io.writes).not.toHaveBeenCalled()
  expect(io.legal).not.toHaveBeenCalled()
})
it('limits links to an open item with its own inbound Z14 source and environment, on the platform only', async () => {
  await run()
  const view = (scope:'tenant'|'platform') => buildEdielControlTowerOperationsSummary({companyId:id(2),scope})
  expect((await view('tenant')).reportStarts).toBeNull()
  queue()[0].status = 'in_review'
  expect((await view('platform')).reportStarts?.items).toHaveLength(1)
  for (const change of [{company_id:id(8)},{environment:'production'},{direction:'outbound'},{message_code:'Z15'},{id:id(101)}]) {
    tables.ediel_messages = [{...message,environment:'test',...change}]
    expect((await view('platform')).reportStarts?.items).toEqual([])
  }
})
it('limits the all-companies report queue to the guarded company directory, including counts', async () => {
  await run()
  const view = (companyId: string | null) => buildEdielControlTowerOperationsSummary({scope:'platform',companyId})
  queue().push({...queue()[0], id:id(18), company_id:id(8), ediel_message_id:id(17)})
  tables.ediel_messages.push({...message, id:id(17), company_id:id(8), environment:'test'})
  expect((await view(id(2))).reportStarts).toMatchObject({total:1,items:[{href:'/admin/ediel/messages/'+id(1)}]})
  expect(io.allCompanies).not.toHaveBeenCalled()
  io.platformGuard.mockRejectedValueOnce(new Error('access denied'))
  expect((await view(null)).reportStarts).toMatchObject({total:null,items:[],incomplete:true})
  expect(io.allCompanies).not.toHaveBeenCalled()
  tables.companies = [{id:id(2)}]
  io.allCompanies.mockResolvedValueOnce([{id:id(2)}]).mockResolvedValueOnce([{id:id(2)},{id:id(8)}])
    .mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('directory unavailable'))
  expect((await view(null)).reportStarts).toMatchObject({total:1,items:[{href:'/admin/ediel/messages/'+id(1)}]})
  tables.companies.push({id:id(8)})
  expect((await view(null)).reportStarts).toMatchObject({total:2,items:[{href:'/admin/ediel/messages/'+id(1)},{href:'/admin/ediel/messages/'+id(17)}]})
  for (let n=0; n<2; n++) expect((await view(null)).reportStarts).toMatchObject({total:null,items:[],incomplete:true})
  expect(io.platformGuard).toHaveBeenCalledTimes(5)
})

it('never presents a truncated company directory as a complete platform total', async () => {
  await run()
  tables.companies = [{id:id(2)},{id:id(8)}]
  io.allCompanies.mockResolvedValueOnce([{id:id(2)}])
  const view = await buildEdielControlTowerOperationsSummary({scope:'platform',companyId:null})
  expect(view.reportStarts).toMatchObject({total:null,items:[],incomplete:true})
})

it('does not mask a stale receipt on replay, or overwrite its resolution', async () => {
  await run()
  queue()[0].status='ignored'
  const first=structuredClone(queue())
  io.rpc.mockResolvedValue({data:{...receipt(),sourcePayloadHash:'b'.repeat(64),idempotent:true},error:null})
  await expectUnverified()
  expect(queue()).toEqual(first)
})
it('even a second failure recording the warning cannot suppress an already committed sibling', async () => {
  const data = { ...receipt(), applied:true, manifest:[held(0), {...held(1),status:'applied',reason:null}],
    permissionResults:[{permissionId:id(3),applied:true}] }
  io.rpc.mockResolvedValue({data,error:null})
  io.writes.mockReturnValueOnce(new Error('private database details'))
  io.event.mockRejectedValueOnce(new Error('private event details'))
  const warning = vi.spyOn(console,'warn').mockImplementation(() => undefined)
  try {
    expect(await run()).toMatchObject({applied:true,fullyApplied:false,reviewRequired:true})
    expect(warning).toHaveBeenCalledWith('ediel_report_start_review_warning_unavailable')
  } finally { warning.mockRestore() }
})
it('protects the prescribed negative path of another object when the review store fails', async () => {
  const data = { ...receipt(), manifest:[held(0),{...held(1),status:'rejected',reason:'independent'}] }
  io.rpc.mockResolvedValue({data,error:null})
  io.writes.mockReturnValueOnce(new Error('private database details'))
  expect(await run()).toMatchObject({applied:false,manifest:data.manifest,reviewRequired:true})
  expect(io.event).toHaveBeenCalledOnce()
})
it('finds the fifth case on the next page, scoped to the production source', async () => {
  await run()
  const first = queue()[0]
  for(let n=2;n<=5;n++) {
    const environment = n===5 ? 'production' : 'test'
    queue().push({...first,id:id(50+n),ediel_message_id:id(100+n),payload:{...(first.payload as Row),environment}})
    tables.ediel_messages.push({...message,id:id(100+n),environment})
  }
  const view = await buildEdielControlTowerOperationsSummary({scope:'platform',companyId:id(2),reportStartPage:2})
  expect(view.reportStarts).toMatchObject({total:5,page:2,hasMore:false,items:[{title:expect.stringContaining('Produktion'),href:'/admin/ediel/messages/'+id(105)}]})
  expect(view.incidents).toEqual([])
})

vi.mock('@/components/admin/AdminHeader', () => ({default:() => null}))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess:io.platformGuard,
  requireAdminPageKeyAccess:async () => ({userId:id(7)}),
}))
vi.mock('@/lib/tenant/adminScope', () => ({resolveAdminTenantReadScope:async () => ({companyId:id(2),isPlatformAdmin:true})}))
vi.mock('@/lib/tenant/scope', () => ({getOperationalCompanyScope:async () => ({}),listPlatformCompanies:io.allCompanies}))
vi.mock('@/lib/ediel/operations/engineStatus', () => ({getEdielOperationsEngineStatus:() => ({checks:[]})}))

it('renders the authorized server page with navigable results and no private source payload', async () => {
  const {renderToStaticMarkup} = await import('react-dom/server')
  const {default: Page} = await import('@/app/admin/ediel/control-tower/page')
  const {requirePlatformAdminAccess} = await import('@/lib/admin/guards')
  await run()
  const first = queue()[0]
  for(let n=2;n<=5;n++) {
    queue().push({...first,id:id(50+n),ediel_message_id:id(100+n)})
    tables.ediel_messages.push({...message,id:id(100+n),environment:'test'})
  }
  const render = async (reportStartPage:string) => renderToStaticMarkup(await Page({searchParams:Promise.resolve({reportStartPage})}))
  // Recent messages are listed independently on the same page.
  const reviewSection = (html:string) => html.split('id="rapportstart"')[1].split('</section>')[0]
  const initial = reviewSection(await render('1'))
  expect(requirePlatformAdminAccess).toHaveBeenCalledOnce()
  expect(initial).toContain('5 öppna ärenden')
  expect(initial).toContain('reportStartPage=2#rapportstart')
  expect(initial).not.toContain('physical-private')
  expect(initial).not.toContain(id(105))
  const next = reviewSection(await render('2'))
  expect(next).toContain('reportStartPage=1#rapportstart')
  expect(next).toContain('/admin/ediel/messages/'+id(105))
  expect(next).not.toContain('Nästa sida')
})
