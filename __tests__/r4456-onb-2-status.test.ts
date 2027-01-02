// r4456: NY.53, NY.58, B06, B13
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import Status from '@/app/admin/ediel/anslutningsstatus/page'

const io = vi.hoisted(() => ({ rpc: vi.fn(), guard: vi.fn(), scope: vi.fn(), from: vi.fn(), ids: [] as string[][] }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: io.guard }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: io.scope }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))

const companies = ['Alfa', 'Beta', 'Gridex'].map(name => ({ name, id: name.toLowerCase() }))
const render = async () => renderToStaticMarkup(await Status({ searchParams: Promise.resolve({}) }))
beforeEach(() => {
  io.ids = []
  io.rpc.mockReset().mockImplementation((_name,{p_company_id})=>({data:p_company_id==="alfa"?{daysLeft:14,publishedOn:"2026-03-01",deadline:"2026-05-30",taskOpen:true}:null}))
  io.guard.mockReset().mockResolvedValue({ companyId: 'alfa', userId: 'u', isPlatformAdmin: false })
  io.scope.mockReset().mockResolvedValue({ companyId: 'alfa', memberships: [{ companyId: 'alfa', status: 'active' }] })
  io.from.mockReset().mockImplementation((table: string) => {
    const records: Record<string, Array<Record<string, unknown>>> = {
      companies,
      tenant_counterparty_relations: ['alfa', 'beta'].map(company_id => ({
        company_id, relation_type: 'ediel_transport_agent', environment: 'production',
        valid_from: '2021-01-01T00:00:00Z', valid_to: company_id === 'alfa' ? '2021-03-01T00:00:00Z' : null,
        is_enabled: true, id: company_id,
      })),
      ediel_agt_readiness: companies.map(({ id }) => ({
        company_id: id, actor_role: 'supplier', message_family: 'PRODAT', portal_status: 'approved',
        evidence_approved_at: '2021-01-01T00:00:00Z', needs_retest: id === 'alfa',
      })),
    }
    let rows = records[table]
    const q = {
      select: () => q, order: () => q, range: () => q,
      eq(k: string, v: string) { rows = rows.filter(r => r[k] === v); return q },
      in(k: string, ids: string[]) { io.ids.push(ids); rows = rows.filter(r => ids.includes(String(r[k]))); return q },
      then(resolve: (result: unknown) => void) { resolve({ data: rows, count: rows.length, error: null }) },
    }
    return q
  })
})

it('visar bara det aktiva medlemskapets status', async () => {
  const page = await render()
  expect(io.guard).toHaveBeenCalledWith({ allOf: ['communication.read'] })
  expect(io.ids).toEqual([['alfa'], ['alfa']])
  expect(page).toContain('Alfa')
  expect(page).toContain('Avslutat')
  expect(page).toContain('Nytt test krävs')
  expect(page).not.toMatch(/Beta|Gridex|ny-elhandlare|Godkänt/)
})

it('visar alla uppdrag enbart för plattformsadministratör', async () => {
  io.guard.mockResolvedValue({ isPlatformAdmin: true })
  const page = await render()
  for (const { name } of companies) expect(page).toContain(name)
  expect(page).toContain('Godkänt')
  expect(page).toContain('ny-elhandlare')
})

it('läser inga uppgifter om behörighetens bolag och aktivt val skiljer sig', async () => {
  io.guard.mockResolvedValue({ companyId: 'gridex', userId: 'u', isPlatformAdmin: false })
  expect(await render()).toContain('Välj ett bolag')
  expect(io.from).not.toHaveBeenCalled()
})

it('låter inte Gridex elhandel se uppdragsbolagen', async () => {
  io.guard.mockResolvedValue({ companyId: 'gridex', userId: 'u', isPlatformAdmin: false })
  io.scope.mockResolvedValue({ companyId: 'gridex', memberships: [{ companyId: 'gridex', status: 'active' }] })
  const page = await render()
  expect(page).toContain('Gridex')
  expect(page).not.toMatch(/Alfa|Beta|Avslutat|Nytt test krävs/)
  expect(io.ids).toEqual([['gridex'], ['gridex']])
})

it('visar publiceringsfristen för rätt bolag utan att läsa andra bolags uppgifter',async()=>{
  expect(await render()).toContain('14 dagar kvar')
  expect(io.rpc.mock.calls).toEqual([['ediel_attested_actor_tests_v1',{p_company_ids:['alfa']}],['gridex_agent_publication_v1',{p_company_id:'alfa'}]])
  io.guard.mockResolvedValue({isPlatformAdmin:true})
  const page=await render()
  expect(page.match(/Följ upp bolagets aktörstest/g)).toHaveLength(1)
})

it('visar vilken typ som saknas även när ett test har godkänts', async () => {
  io.guard.mockResolvedValue({ isPlatformAdmin: true })
  expect((await render()).match(/Mätvärden · Teststatus saknas/g)).toHaveLength(3)
})

it('följer valt bolag när samma handläggare växlar mellan två aktiva medlemskap', async () => {
  const memberships = ['alfa', 'beta'].map(companyId => ({ companyId, status: 'active' }))
  for (const companyId of ['alfa', 'beta', 'alfa']) {
    io.ids = []
    io.rpc.mockClear()
    io.guard.mockResolvedValue({ companyId, userId: 'u', isPlatformAdmin: false })
    io.scope.mockResolvedValue({ companyId, memberships })
    const page = await render()
    expect(page).toContain(companyId === 'alfa' ? 'Alfa' : 'Beta')
    expect(page).not.toContain(companyId === 'alfa' ? 'Beta' : 'Alfa')
    expect(io.ids).toEqual([[companyId], [companyId]])
    expect(io.rpc.mock.calls).toEqual([['ediel_attested_actor_tests_v1', { p_company_ids: [companyId] }], ['gridex_agent_publication_v1', { p_company_id: companyId }]])
  }
})

it('kräver nytt bolagsval när medlemskapet upphör trots kvarvarande roll i annat bolag', async () => {
  io.scope.mockResolvedValue({
    companyId: 'alfa',
    memberships: [{ companyId: 'alfa', status: 'inactive' }, { companyId: 'beta', status: 'active' }],
  })
  expect(await render()).toContain('Välj ett bolag')
  expect(io.from).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})
