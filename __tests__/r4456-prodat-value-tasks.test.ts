// r4456: NY.20, NY.25, NY.23, NY.24, SV.01, R5.24
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  auth: vi.fn(), member: vi.fn(), select: vi.fn(), history: vi.fn(), review: vi.fn(), eq: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: io.auth }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.member }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.select }))
vi.mock('@/lib/ediel/reviews/ruleReviewStore', () => ({ reviewRpc: io.history }))
vi.mock('@/lib/ediel/prodat/outboundValueReview', () => ({ reviewProdatValues: io.review }))
import { readProdatValueTasks } from '@/lib/ediel/prodat/valueReviewTasks'

const company = '00000000-0000-4000-8000-000000000001'
const actor = '00000000-0000-4000-8000-000000000002'
const message = '00000000-0000-4000-8000-000000000003'
const another = '00000000-0000-4000-8000-000000000004'
const row = {
  id: message, company_id: company, message_family: 'PRODAT', environment: 'test',
  message_code: 'Z03', status: 'draft', direction: 'outbound', raw_payload: 'protected-value',
  message_sent_at: null, original_message_id: null, created_at: '2026-03-01T10:00:00Z',
}
const access = { companyId: company, userId: actor, permissions: ['communication.read', 'customers.read'] }
const values = { field: '217', line: 1, code: 'internal', severity: 'error', description: 'Kontrollera produkten.' }
const request = { environment: 'test', direction: 'outbound', page: 1 } as const
function data(rows: unknown[]) {
  const builder = {
    eq: io.eq.mockReturnThis(), in: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: rows, error: null }),
  }
  io.select.mockReturnValue(builder)
  return builder
}
beforeEach(() => {
  vi.resetAllMocks()
  io.auth.mockResolvedValue(access)
  io.review.mockReturnValue([values])
  io.history.mockResolvedValue({ data: [], error: null })
})

it.each(['draft', 'prepared', 'failed', 'validation_failed'])('offers a correction for %s without exposing original or payload', async status => {
  const query = data([{ ...row, status, original_message_id: another }])
  const result = await readProdatValueTasks(request)
  expect(io.select).toHaveBeenCalledWith(company, 'ediel_messages', expect.any(String))
  expect(io.eq).toHaveBeenCalledWith('environment', 'test')
  expect(io.eq).toHaveBeenCalledWith('direction', 'outbound')
  expect(query.is).toHaveBeenCalledWith('message_sent_at', null)
  expect(io.review).toHaveBeenCalledWith(row.raw_payload, 'outbound')
  expect(result.tasks).toMatchObject([{ messageId: message, retry: true, field: '217', line: 1, severity: 'error' }])
  expect(JSON.stringify(result)).not.toContain('protected-value')
  expect(JSON.stringify(result)).not.toContain(another)
  expect(io.history).not.toHaveBeenCalled()
})

it('rejects a foreign company, a different environment and already sent originals before examining content', async () => {
  for (const patch of [{ company_id: another }, { environment: 'production' }, { message_sent_at: row.created_at }, { status: 'sent' }]) {
    data([{ ...row, ...patch }])
    await expect(readProdatValueTasks(request)).rejects.toThrow()
  }
  expect(io.review).not.toHaveBeenCalled()
})

it('requires both staff permissions and active membership before reading any payload', async () => {
  io.auth.mockResolvedValueOnce({ ...access, permissions: ['communication.read'] })
  await expect(readProdatValueTasks(request)).rejects.toThrow()
  io.member.mockRejectedValueOnce(new Error('inactive'))
  await expect(readProdatValueTasks(request)).rejects.toThrow()
  expect(io.select).not.toHaveBeenCalled()
})

it('combines received notes with history for exactly the selected messages, never as rejection', async () => {
  data([{ ...row, direction: 'inbound', status: 'received' }])
  const fields = ['226', '319', '325', '262']
  io.history.mockResolvedValue({ data: fields.map(field => ({
    messageId: message, environment: 'test', messageCode: 'Z03', lineIndex: 1, field, extra: 'protected-value',
  })), error: null })
  const result = await readProdatValueTasks({ ...request, direction: 'inbound' })
  expect(io.history).toHaveBeenCalledWith('gridex_prodat_received_value_reviews_v1', {
    p_company_id: company, p_actor_user_id: actor, p_environment: 'test', p_message_ids: [message],
  })
  expect(result.tasks.map(t => t.field)).toEqual(['217', ...fields])
  expect(result.tasks.every(t => t.severity === 'warning')).toBe(true)
  expect(result.tasks.slice(1).every(t => t.line === 2)).toBe(true)
  expect(JSON.stringify(result)).not.toContain('protected-value')
})

it('does not present a history failure as a clean check or hide independent warnings', async () => {
  data([{ ...row, direction: 'inbound', status: 'parsed' }])
  io.history.mockResolvedValue({ error: new Error('protected-value') })
  const result = await readProdatValueTasks({ ...request, direction: 'inbound' })
  expect(result.historyUnavailable).toBe(true)
  expect(result.tasks.map(t => t.field)).toEqual(['217'])
  expect(JSON.stringify(result)).not.toContain('protected-value')
})

it('uses the production review and never projects object or participant values into a task', async () => {
  const { reviewProdatValues } = await vi.importActual<typeof import('@/lib/ediel/prodat/outboundValueReview')>(
    '@/lib/ediel/prodat/outboundValueReview')
  io.review.mockImplementation(reviewProdatValues)
  const payload = "UNB+UNOC:3+21660+54321+270101:1200+9++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN'BGM+Z03+10'LIN+1++protected-value:Z01'CCI++Z04'CAV+Z02'UNT+5+1'UNZ+1+9'"
  data([{ ...row, raw_payload: payload }])
  const result = await readProdatValueTasks(request)
  expect(result.tasks).toMatchObject([{ field: '217', severity: 'error', line: 1 }])
  expect(JSON.stringify(result)).not.toMatch(/21660|protected-value|54321/)
  data([{ ...row, raw_payload: payload.replace('CAV+Z02', 'CAV+Z04') }])
  expect((await readProdatValueTasks(request)).tasks).toEqual([])
})

it('rejects history for a message outside the page and keeps pagination bounded', async () => {
  const inbound = { ...row, direction: 'inbound', status: 'received' }
  const query = data(Array.from({ length: 51 }, (_, n) => ({
    ...inbound, id: '00000000-0000-4000-8000-' + String(n + 100).padStart(12, '0'),
  })))
  io.review.mockReturnValue([])
  io.history.mockResolvedValue({ data: [{ messageId: another, field: '262', lineIndex: 0, environment: 'test' }] })
  const result = await readProdatValueTasks({ ...request, direction: 'inbound', page: 2 })
  expect(query.range).toHaveBeenCalledWith(50, 100)
  expect(io.history.mock.calls[0][1].p_message_ids).toHaveLength(50)
  expect(result).toMatchObject({ historyUnavailable: true, checked: 50, hasNext: true, tasks: [] })
})

it('NY.20 och NY.25 blir uppgifter för sparat utkast och rättelse utan kundvärden', async () => {
  const { reviewProdatValues } = await vi.importActual<typeof import('@/lib/ediel/prodat/outboundValueReview')>('@/lib/ediel/prodat/outboundValueReview')
  io.review.mockImplementation(reviewProdatValues)
  const raw_payload = "UNH+1+PRODAT:D:97A:UN:E2SE6A'NAD+FR+11111:160:SVK+++++++DK'NAD+DO+22222:160:SVK+++++++SE'LIN+1'DTM+92:202707102300:203'UNT+6+1'"
  data([{ ...row, raw_payload }, { ...row, id:another, original_message_id:message, raw_payload }])
  const result=await readProdatValueTasks(request)
  expect(result.tasks.map(t=>[t.messageId,t.retry,t.field,t.severity])).toEqual([
    [message,false,'207','error'],[message,false,'210','error'],[another,true,'207','error'],[another,true,'210','error']])
  expect(JSON.stringify(result.tasks)).not.toMatch(/11111|20270710|22222/)
})

it('NY.20 och NY.25 isolerar två uppdragsbolag och egen elhandel vid samtidiga läsningar', async () => {
  const { reviewProdatValues } = await vi.importActual<typeof import('@/lib/ediel/prodat/outboundValueReview')>('@/lib/ediel/prodat/outboundValueReview')
  io.review.mockImplementation(reviewProdatValues)
  const expected = [
    { tenant:company, sender:'11111', country:'DK', time:'0000', field:'207' },
    { tenant:another, sender:'22222', country:'SE', time:'2315', field:'210' },
    { tenant:'00000000-0000-4000-8000-000000000005', sender:'21660', country:'SE', time:'0000', field:null },
  ]
  const rows = expected.map(({tenant,sender,country,time}, i) => ({
    ...row, company_id:tenant, id:'00000000-0000-4000-8000-00000000001'+i,
    raw_payload:"UNB+UNOC:3+21660+54321+270101:1200+I"+i+"++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'NAD+FR+"+
      sender+":160:SVK+++++++"+country+"'NAD+DO+54321:160:SVK+++++++SE'LIN+1'DTM+92:20270710"+time+":203'UNT+6+1'UNZ+1+I"+i+"'",
  }))
  for (const {tenant} of expected) io.auth.mockResolvedValueOnce({...access,companyId:tenant})
  io.select.mockImplementation((tenant:string) => ({
    eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range: async()=>({data:rows.filter(r=>r.company_id===tenant),error:null}),
  }))
  const results=await Promise.all(expected.map(()=>readProdatValueTasks(request)))
  for(const [i,result] of results.entries()) {
    expect(result.checked).toBe(1)
    expect(result.tasks.map(t=>[t.messageId,t.field])).toEqual(expected[i].field ? [[rows[i].id,expected[i].field]] : [])
    expect(JSON.stringify(result.tasks)).not.toMatch(/11111|22222|21660|54321/)
  }
  data(rows)
  await expect(readProdatValueTasks(request)).rejects.toThrow('prodat_row_scope')
})
