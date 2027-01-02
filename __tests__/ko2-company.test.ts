import { beforeEach, expect, it, vi } from 'vitest'
import { createCompanyAction, deleteTestCompanyAction, setCompanyOperationalStatusAction } from '@/app/admin/companies/actions'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), guard: vi.fn(), seed: vi.fn(), retry: vi.fn(), audit: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin' } } }) } }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/tenant/scope', () => ({}))
vi.mock('@/lib/tenant/governance', () => ({ getCompanyDeleteBlockers: async () => [], getCompanyById: async () => ({ status: 'active' }), normalizeCompanyStatus: (v: string) => v, logTenantGovernanceEvent: io.audit }))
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
  io.rpc.mockImplementation(async (_name, args) => ({ data: { company_id: args.p_command?.company_id ?? 'bolag', idempotent_replay: false, changed: true }, error: null }))
  const row = { id: 'bolag', name: 'Provbolag', status: 'onboarding', lifecycle_state_version: 11 }
  const query = { select: () => query, update: () => query, eq: (field: string, value: string) => { if (field === 'id') row.id = value; return query },
    single: async () => ({ data: { ...row, status: 'paused' } }), maybeSingle: async () => ({ data: row }) }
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
  io.rpc.mockResolvedValueOnce({ data: { company_id: 'bolag', idempotent_replay: false } }).mockResolvedValueOnce({ data: { ok: false, changed: false } })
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

it.each([{}, { legal_company_id: '20000000-0000-4000-8000-000000000011', org_number: '550000-0004' }])(
  'ONB-03/05 ett upprepat försök får aldrig städa det tidigare bolaget %j', async fields => {
    const id = 'legal_company_id' in fields ? key : 'bolag'
    io.rpc.mockResolvedValueOnce({ data: { company_id: id, idempotent_replay: false } })
    expect((await create(fields)).ok).toBe(true)
    const update = vi.fn(() => ({ eq: async () => ({ error: null }) }))
    io.from.mockClear()
    const failed = { select: () => failed, eq: () => failed, maybeSingle: async () => ({ data: null, error: { code: 'read_failed' } }), update }
    io.from.mockReturnValue(failed)
    io.rpc.mockResolvedValueOnce({ data: { company_id: id, idempotent_replay: true } })
    const result = await create(fields)
    expect(update).not.toHaveBeenCalled()
    expect(io.rpc).toHaveBeenCalledTimes(2)
    expect(io.seed).toHaveBeenCalledTimes(1)
    expect(io.audit).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('redan behandlats') })
  })
it('ONB-03/05 ett tidigare arkiverat bolag rapporteras inte som nyskapat på omtag', async () => {
  io.rpc.mockResolvedValueOnce({ data: { company_id: 'bolag', idempotent_replay: true } })
  const archived = { select: () => archived, eq: () => archived, maybeSingle: async () => ({ data: { id: 'bolag', status: 'archived' } }) }
  io.from.mockReturnValue(archived)
  expect((await create()).ok).toBe(false)
  expect(io.seed).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})
it('ONB-03/05 ett oklart skapandebesked får inga följdåtgärder', async () => {
  io.rpc.mockResolvedValueOnce({ data: { company_id: 'bolag' } })
  expect((await create()).ok).toBe(false)
  expect(io.from).not.toHaveBeenCalled()
  expect(io.rpc).toHaveBeenCalledTimes(1)
})
it('ONB-03 formulärnyckeln binds även till den valda administratören', async () => {
  io.rpc.mockResolvedValue({ error: { message: 'idempotency_key_payload_mismatch' } })
  await create({ admin_email: 'forsta@prov.invalid' })
  const result = await create({ admin_email: 'andra@prov.invalid' })
  const [a, b] = io.rpc.mock.calls.map(([, args]) => args.p_command)
  expect(a.idempotency_key).toBe(b.idempotency_key)
  expect(a.form_request_hash).toMatch(/^[a-f0-9]{64}$/)
  expect(a.form_request_hash).not.toBe(b.form_request_hash)
  expect(result.message).toContain('andra uppgifter')
})
it.each([{ id: 'främmande', status: 'onboarding' }, { id: 'bolag', status: 'archived' }])(
  'ONB-03/05 kräver samma bolag under anslutning även vid besked om ny post %j', async row => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row }) }
    io.from.mockReturnValue(query)
    expect(await create()).toMatchObject({ ok: false, message: expect.stringContaining('bolagslistan') })
    expect(io.seed).not.toHaveBeenCalled()
    expect(io.audit).not.toHaveBeenCalled()
    expect(io.from).not.toHaveBeenCalledWith('company_invitations')
    expect(io.rpc).toHaveBeenCalledTimes(1)
  })
it('ONB-03/05 ett omtag stannar innan en ny e-postkonfiguration kan påverka tidigare inbjudningar', async () => {
  expect((await create()).ok).toBe(true)
  io.seed.mockRejectedValue(new Error('syntetiskt fel i e-posten'))
  io.rpc.mockResolvedValueOnce({ data: { company_id: 'bolag', idempotent_replay: true } })
  expect((await create()).ok).toBe(false)
  expect(io.seed).toHaveBeenCalledTimes(1)
  expect(io.from).not.toHaveBeenCalledWith('company_invitations')
  expect(io.rpc).toHaveBeenCalledTimes(2)
})

it('PROD-52 stänger bara med testmarkering och samma version, i en enda transaktion', async () => {
  const submit = (mark: string) => deleteTestCompanyAction(initial,form({company_id:'bolag',reason:'Felregistrering',test_mark:mark,expected_version:'0'}))
  expect((await submit('')).ok).toBe(false)
  expect(io.rpc).not.toHaveBeenCalled()
  io.rpc.mockResolvedValueOnce({data:false,error:null})
  expect((await submit(key)).ok).toBe(false)
  expect(io.audit).not.toHaveBeenCalled()
  io.rpc.mockResolvedValueOnce({data:true,error:null})
  expect((await submit(key)).ok).toBe(true)
  expect(io.rpc).toHaveBeenCalledTimes(2)
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_close_marked_test_company_v1',{
    p_company_id:'bolag',p_actor_user_id:'admin',p_mark_id:key,p_expected_version:0,p_reason:'Felregistrering',
  })
  expect(io.audit).toHaveBeenCalledTimes(1)
})
