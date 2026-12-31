// r4456: V32, G17
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({
  guard: vi.fn(), selected: vi.fn(), user: vi.fn(), rpc: vi.fn(), revalidate: vi.fn(),
  rows: {} as Record<string, unknown[]>,
}))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: ports.guard, requireAdminPageAccess: ports.guard }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: ports.selected }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: ports.user }, rpc: ports.rpc,
  from(table: string) {
    const query = { select: () => query, eq: () => query, in: () => query, is: () => query, order: () => query, limit: () => query,
      data: ports.rows[table] ?? [], error: null }
    return query
  },
}) }))
vi.mock('next/cache', () => ({ revalidatePath: ports.revalidate }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/ediel/operations/sharingStartReviews', () => ({ reviewSharingStart: vi.fn() }))

import Page from '@/app/admin/ediel/energy-sharing/page'
import { savePointTest } from '@/app/admin/ediel/energy-sharing/point-test-actions'

const id = (n: number) => '00440000-0000-4000-8000-' + String(n).padStart(12, '0')
const companyId = id(1), caseId = id(2), pointId = id(3)
const scope = { company_id: companyId, case_id: caseId, point_id: pointId, environment: 'test' }
const evidence = { participant: true, scopeDecision: 'beslut-A', reference: 'rapport-X', decision: 'besked-Y',
  process: 'measurementAccess', role: 'DGI', minutes: 15, purpose: 'S19', prodat: 'E2SE7A', aperak: 'E2SE7A', pointFunction: 'production' }
const report = { ...scope, evidence, recorded_at: '2027-04-02T10:00:00Z' }
function form(mode: string, extra: Record<string,string> = {}) {
  const values = new FormData()
  for (const [k,v] of Object.entries({ companyId, caseId, pointId, environment: 'test', mode, scopeDecision: 'beslut-A', ...extra })) values.set(k,v)
  return values
}
function page(rows: unknown[], error: unknown = null) {
  ports.rpc.mockImplementation(async (name: string) => name === 'gridex_sharing_point_tests_v1'
    ? { data: rows, error } : { data: name.includes('pair') ? [] : { links: [], options: [] }, error: null })
  return Page({ searchParams: Promise.resolve({}) }).then(view => renderToStaticMarkup(view))
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2027-04-03T10:00:00Z'))
  ports.guard.mockResolvedValue({ companyId, userId: id(4), isPlatformAdmin: false })
  ports.selected.mockResolvedValue(companyId)
  ports.user.mockResolvedValue({ data: { user: { id: id(4) } } })
  ports.rows = {
    energy_sharing_cases: [{ id: caseId, status: 'bekraftad', notified_at: '2027-01-02T12:00:00Z', metering_point_id: 'P1' },
      { id: id(8), status: 'anmald', notified_at: '2027-01-02T12:00:00Z', metering_point_id: 'P2' }],
    energy_sharing_case_points: [{ id: pointId, case_id: caseId, point_type: 'inmatning', metering_point_id: 'P1', share: 1 }],
  }
})
afterEach(() => { vi.useRealTimers() })

it('reads only confirmed cases, keeping both environments and the latest report separate', async () => {
  const html = await page([report, { ...report, environment: 'production', evidence: { participant: true, scopeDecision: 'prod' } }])
  expect(ports.rpc).toHaveBeenCalledWith('gridex_sharing_point_tests_v1', { p_company_id: companyId, p_case_ids: [caseId] })
  expect(html).toContain('rapport-X')
  expect(html).toContain('besked-Y')
  expect(html).toContain('Provrapport saknas')
  expect(html).toContain('E2SE7A')
  // Tjänsten beskrivs med vanliga ord. Koderna sparas i underlaget men visas inte för personalen.
  expect(html).toContain('åtkomst till mätvärden per kvart för energidelning')
  expect(html).not.toMatch(/S19|DGI/)
  expect(html).not.toContain('Registrera bevis')
})
it('distinguishes unknown participation, non-participation and the Swedish transition', async () => {
  vi.setSystemTime(new Date('2027-03-31T21:59:59Z'))
  expect(await page([])).not.toContain('Beslut om deltagande saknas')
  vi.setSystemTime(new Date('2027-03-31T22:00:00Z'))
  const html = await page([{ ...report, evidence: { participant: false, scopeDecision: 'ej-deltagare' } }])
  expect(html).toContain('Beslut om deltagande saknas')
  expect(html).toContain('Deltar inte')
  expect(html).not.toContain('Provrapport saknas')
})
it('never shows proofs from another scope or treats a failed read as an empty result', async () => {
  for (const patch of [{ company_id: id(5) }, { case_id: id(8) }, { point_id: id(8) }]) {
    expect(await page([{ ...report, ...patch }])).not.toContain('rapport-X')
  }
  const html = await page([], { message: 'secret' })
  expect(html).not.toContain('Beslut om deltagande saknas')
  expect(html).not.toContain('secret')
  expect(html).toContain('Provrapporterna kunde inte läsas')
})

it.each(['outside','watch','report'])('submits only the attested %s evidence, independently of activation', async mode => {
  ports.rpc.mockResolvedValue({ data: { result: 'recorded' }, error: null })
  const details: Record<string,string> = mode === 'report' ? { pointFunction: 'production', decision: evidence.decision, reference: evidence.reference } : {}
  await expect(savePointTest(form(mode, details))).rejects.toThrow('?ok=1')
  expect(ports.guard).toHaveBeenCalledWith({ allOf: ['ediel.energy_sharing.manage'] })
  expect(ports.rpc).toHaveBeenCalledExactlyOnceWith('gridex_sharing_point_test_v1', {
    p_company_id: companyId, p_case_id: caseId, p_point_id: pointId, p_environment: 'test',
    p_evidence: mode === 'report' ? evidence : { participant: mode === 'watch', scopeDecision: evidence.scopeDecision },
  })
})
it('verifies the selected company and current user before writing', async () => {
  await expect(savePointTest(form('watch', { companyId: id(6) }))).rejects.toThrow('energy_sharing_forbidden')
  ports.selected.mockResolvedValueOnce(id(6))
  await expect(savePointTest(form('watch'))).rejects.toThrow('energy_sharing_forbidden')
  ports.user.mockResolvedValue({ data: { user: { id: id(9) } } })
  await expect(savePointTest(form('watch'))).rejects.toThrow('energy_sharing_forbidden')
  expect(ports.rpc).not.toHaveBeenCalled()
})
it('rejects incomplete or conflicting data and does not report success without a receipt', async () => {
  for (const bad of [form('report'), form('watch',{ reference: 'x' }), form('outside',{ pointId: '' }),
    form('outside',{ environment: 'invalid' }), form('watch',{ scopeDecision: ' ' }), form('watch',{ scopeDecision: 'x'.repeat(257) }),
    form('report',{ pointFunction: 'other', decision: 'besked', reference: 'rapport' }), form('watch',{ scopeDecision: 'a\nb' })]) {
    await expect(savePointTest(bad)).rejects.toThrow('sharing_test_invalid')
  }
  expect(ports.rpc).not.toHaveBeenCalled()
  ports.rpc.mockResolvedValue({ data: { result: 'other' }, error: null })
  await expect(savePointTest(form('watch'))).rejects.toThrow('energy_sharing_failed')
  expect(ports.revalidate).not.toHaveBeenCalled()
})

it('records a withdrawal point in production and accepts an unchanged receipt', async () => {
  ports.rpc.mockResolvedValue({ data: { result: 'unchanged' }, error: null })
  await expect(savePointTest(form('report', {
    environment: 'production', pointFunction: 'consumption', reference: '  uttag  ', decision: 'besked',
  }))).rejects.toThrow('?ok=1')
  expect(ports.rpc).toHaveBeenCalledWith('gridex_sharing_point_test_v1', expect.objectContaining({
    p_environment: 'production', p_evidence: { ...evidence, pointFunction: 'consumption', reference: 'uttag', decision: 'besked' },
  }))
})

it('requires a new review if the registered function and reported function differ', async () => {
  const html = await page([{ ...report, evidence: { ...evidence, pointFunction: 'consumption' } }])
  expect(html).toContain('Kontrollera provunderlaget')
  expect(html).not.toContain('rapport-X')
})

// r4456: R21, Sak.S07
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: ports.rpc } }))
import { decideSModeRepeatHoldAction, decideSModeRetroactiveAction } from '@/app/admin/ediel/energy-sharing/s-mode-actions'

it.each([
  [decideSModeRepeatHoldAction, 'release', 'repeat_answer_pending'],
  [decideSModeRetroactiveAction, 'approved', 'retroactive_sak_s07'],
] as const)('shows a reference prompt only on a reopened decision for $2', async (action, decision, hold_reason) => {
  const values = form('test', { request_id: id(10), decision, decision_ref: 'old' })
  const error = 'ediel_smode_new_reference_required'
  ports.rpc.mockResolvedValueOnce({data:{result:'existing',request:{status:'held',hold_reason}}})
  await expect(action(values)).rejects.toThrow('/admin/ediel/energy-sharing?error='+error)
  ports.rpc.mockImplementation(async (name:string)=>({data:name.includes('pair')?[]:{links:[],options:[]},error:null}))
  const html = renderToStaticMarkup(await Page({searchParams:Promise.resolve({error})}))
  expect(html).toContain('Ange en ny referens')
  for (const data of [{result:'existing',request:{status:'ready'}},{result:'decided',request:{status:'held',hold_reason}}]) {
    ports.rpc.mockResolvedValueOnce({data})
    await expect(action(values)).rejects.toThrow('/admin/ediel/energy-sharing?ok=1')
  }
})
