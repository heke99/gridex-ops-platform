import { beforeEach, expect, it, vi } from 'vitest'
import { createCompanyAction, setCompanyOperationalStatusAction } from '@/app/admin/companies/actions'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), guard: vi.fn(), seed: vi.fn(), retry: vi.fn(), audit: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin' } } }) } }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/tenant/scope', () => ({}))
vi.mock('@/lib/tenant/governance', () => ({ getCompanyById: async () => ({ status: 'active' }), normalizeCompanyStatus: (v: string) => v, logTenantGovernanceEvent: io.audit }))
vi.mock('@/lib/ediel/productionApprovalRetry', () => ({ retryProductionApprovalAfterSave: io.retry }))
vi.mock('@/lib/tenant/staffCommands', () => ({}))
vi.mock('@/lib/auth/companyInvitationFlow', () => ({}))
vi.mock('@/lib/email/bootstrap', () => ({ seedDefaultCompanyEmailConfiguration: io.seed }))
vi.mock('@/lib/onboarding/companyReadiness', () => ({ seedCompanyOnboardingTasks: async () => {} }))

const key = '20000000-0000-4000-8000-000000000022'
const initial = { ok: false, message: '' }
const form = (fields: Record<string, string>) => {
  const values = new FormData()
  for (const [k,v] of Object.entries(fields)) values.set(k, v)
  return values
}
const create = (extra = {}) => createCompanyAction(initial, form({ name: 'Provbolag', provision_key: key, ...extra }))
const change = (version: string) => setCompanyOperationalStatusAction(initial, form({ company_id: 'bolag', next_status: 'paused', expected_version: version, reason: 'Prov av paus' }))
beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue({ userId: 'admin' })
  io.rpc.mockImplementation(async (_name, args) => ({ data: { company_id: args.p_command?.company_id ?? 'bolag', changed: true }, error: null }))
  const row = { id: 'bolag', name: 'Provbolag', status: 'paused', lifecycle_state_version: 11 }
  const query = { select: () => query, update: () => query, eq: () => query,
    single: async () => ({ data: row }), maybeSingle: async () => ({ data: row }) }
  io.from.mockReturnValue(query)
})
it.each([{}, { legal_company_id: '20000000-0000-4000-8000-000000000011', org_number: '550000-0004' }])('ONB-03 återanvänder formulärets nyckel även för arbetsytor (%j)', async fields => {
  expect((await create(fields)).ok).toBe(true)
  expect((await create(fields)).ok).toBe(true)
  const [first, second] = io.rpc.mock.calls
  expect(first[1].p_command.idempotency_key).toBe('tenant-provision:' + key)
  expect(second).toEqual(first)
})
it('ONB-02 och PROD-43 skickar vald roll och märker bara uttryckliga testbolag', async () => {
  await create({ industry: 'energy_service_company', test_company: 'true' })
  expect(io.rpc.mock.calls[0][1].p_command).toMatchObject({ industry: 'energy_service_company', metadata: { test_company: true } })
  await create({ test_company: 'false' })
  expect(io.rpc.mock.calls[1][1].p_command.industry).toBe('electricity_supplier')
  expect(io.rpc.mock.calls[1][1].p_command.metadata).not.toHaveProperty('test_company')
})
it('ONB-02 och PROD-43 tillåter inte en främmande roll eller en obehörig märkning', async () => {
  expect((await create({ industry: 'other' })).ok).toBe(false)
  io.guard.mockRejectedValue(new Error('Nekad'))
  expect((await create({ test_company: 'true' })).ok).toBe(false)
  expect(io.rpc).not.toHaveBeenCalled()
})
it('ONB-05 visar att bolaget finns kvar även när arkivering nekas utan databasfel', async () => {
  io.seed.mockRejectedValue(new Error('Avbrutet'))
  io.rpc.mockResolvedValueOnce({ data: { company_id: 'bolag' } }).mockResolvedValueOnce({ data: { ok: false, changed: false } })
  expect((await create()).message).toContain('Bolaget finns kvar')
})
it('ONB-05 talar om att bolaget arkiverades vid bekräftad städning', async () => {
  io.seed.mockRejectedValue(new Error('Avbrutet'))
  expect((await create()).message).toContain('arkiverades')
})
it('PROD-200 skickar den visade versionen och förklarar en samtidig ändring', async () => {
  io.rpc.mockResolvedValueOnce({ error: { message: 'tenant_state_version_conflict:expected=5,actual=11' } })
  const result = await change('5')
  expect(io.rpc).toHaveBeenCalledWith('canonical_transition_tenant_lifecycle', expect.objectContaining({ p_expected_state_version: 5 }))
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining('Ladda om') })
  expect(io.audit).not.toHaveBeenCalled()
  expect(io.retry).not.toHaveBeenCalled()
})
it('PROD-200 godtar version noll och nekar en ogiltig version utan uppdatering', async () => {
  expect((await change('-1')).ok).toBe(false)
  expect((await change('')).ok).toBe(false)
  expect(io.rpc).not.toHaveBeenCalled()
  expect((await change('0')).ok).toBe(true)
  expect(io.rpc).toHaveBeenCalledWith('canonical_transition_tenant_lifecycle', expect.objectContaining({ p_expected_state_version: 0 }))
})
it('PROD-200 behandlar inte ett tidigare svar som en ny lyckad ändring', async () => {
  io.rpc.mockResolvedValueOnce({ data: { changed: true, status: 'paused', idempotent_replay: true } })
  const active = { select: () => active, eq: () => active, single: async () => ({ data: { id: 'bolag', status: 'active' } }) }
  io.from.mockReturnValue(active)
  expect(await change('5')).toMatchObject({ ok: false, message: expect.stringContaining('Ladda om') })
  expect(io.audit).not.toHaveBeenCalled()
  expect(io.retry).not.toHaveBeenCalled()
})
it('ONB-02 bekräftar energitjänst utan att ange elhandel', async () => {
  expect((await create({ industry: 'energy_service_company' })).message).toContain('Energitjänsteföretaget')
})
