// r4456: NY.32, R5.25
import { it, expect, vi } from 'vitest'
import { previewBiList } from '@/lib/ediel/biListPreview'

const row = (fields: string[]) => fields.concat(Array(22 - fields.length).fill('')).join(';')
const source = 'BI;12345;Nät;56789;Part;202603021100;20260330;;;Ver20140401;;\r\n'
const detail = row(['AAA', 'local-2', '89', 'BBB'])
const input = { companyId: 'company-a', environment: 'test', role: 'DGI', day: '2026-03-29', payload: source + detail } as const
const binding = {
  companyId: 'company-a', environment: 'test', actorId: 'legal-a', recipient: '56789', network: '12345',
  roles: ['energy_service_company'], allowed: [0], validAt: '2026-03-29T22:00:00.000Z',
}

it.each([['DDQ', 'electricity_supplier'], ['DGI', 'energy_service_company']] as const)(
  'uses the effective day inclusively for %s alone and retains the original identity', async (role, code) => {
    const lookup = vi.fn(async () => ({ ...binding, roles: [code] }))
    const before = await previewBiList({ ...input, role }, lookup)
    const after = await previewBiList({ ...input, role, day: '2026-03-30' }, lookup)
    expect(before.rows).toEqual([{ point: 'local-2', agency: '89', area: 'AAA', network: '12345' }])
    expect(after.rows).toEqual([{ point: 'local-2', agency: '89', area: 'BBB', network: '12345' }])
    expect(lookup).toHaveBeenCalledWith({
      role, points: [{ area: 'AAA', point: 'local-2', agency: '89' }],
      companyId: 'company-a', environment: 'test', recipient: '56789', network: '12345', validAt: binding.validAt,
    })
  })

it('keeps unchanged columns and applies identity and owner changes together', async () => {
  const payload = source + row(['AAA', 'local-2', '89', '', 'local-3', '89', '12346'])
  expect((await previewBiList({ ...input, payload, day: '2026-04-01' }, async () => binding)).rows)
    .toEqual([{ point: 'local-3', agency: '89', area: 'AAA', network: '12346' }])
})

it('rejects a different tenant, transport agent, environment, period, sender, missing or incorrect role', async () => {
  for (const patch of [{ companyId: 'company-b' }, { recipient: '21660' }, { network: '21660' },
    { environment: 'production' }, { validAt: '2026-03-30T00:00:00.000Z' }, { roles: ['electricity_supplier'] }]) {
    await expect(previewBiList(input, async () => ({ ...binding, ...patch }))).rejects.toThrow()
  }
  await expect(previewBiList(input, async () => null)).rejects.toThrow()
})

it('holds ambiguous or invalid rows for manual review', async () => {
  for (const bad of [detail + '\n' + detail, row(['A', 'x', '89']), row(['A', 'x', '89', '', 'y']),
    row(['A', 'x', '89', '', '', '9']), row(['A', 'x', '89', '', '', '', 'bad'])]) {
    await expect(previewBiList({ ...input, payload: source + bad }, async () => binding)).rejects.toThrow()
  }
})

const io = vi.hoisted(() => ({ guard: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireCompanyOperationalActionAccess: io.guard }))
vi.mock('@/lib/ediel/reviews/ruleReviewStore', () => ({ reviewRpc: io.rpc }))

it('requires both permissions and the active company, then checks only original point identities and header parties', async () => {
  const { inspectBi } = await import('@/app/admin/ediel/bi-list/actions')
  const form = new FormData()
  for (const [k, v] of Object.entries(input)) form.set(k, v)
  form.set('file', new Blob([input.payload]), 'BI.csv')
  const user = { companyId: input.companyId, userId: 'staff', permissions: ['communication.read', 'customers.read'] }
  io.guard.mockResolvedValueOnce({ ...user, companyId: 'company-b' })
    .mockResolvedValueOnce({ ...user, permissions: ['customers.read'] }).mockResolvedValue(user)
  expect(await inspectBi(input.companyId, null, form)).toHaveProperty('error')
  expect(await inspectBi(input.companyId, null, form)).toHaveProperty('error')
  expect(io.rpc).not.toHaveBeenCalled()
  io.rpc.mockResolvedValue({ data: { ...binding, validAt: '2026-03-29T22:00:00+00:00' }, error: null })
  expect(await inspectBi(input.companyId, null, form)).toMatchObject({ result: { role: 'DGI', rows: [{ area: 'AAA' }] } })
  expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_bi_reconciliation_role_v2', {
    p_role: 'DGI', p_points: [{ area: 'AAA', point: 'local-2', agency: '89' }],
    p_company_id: input.companyId, p_actor_user_id: user.userId, p_environment: input.environment,
    p_recipient_ediel_id: binding.recipient, p_network_ediel_id: binding.network, p_valid_at: binding.validAt,
  })
})

const changes = source + [
  row(['AAA', 'local-2', '89', 'BBB', 'new-2', '89', '12346']),
  row(['CCC', 'local-3', '89', 'DDD', 'new-3', '89', '12347']),
].join('\r\n')

it.each(['DGI', 'DDQ'])('%s prövar gamla identiteter och visar endast bolagets egna rader', async role => {
  for (const [companyId, allowed] of [['company-a', [0]], ['company-b', [1]], ['company-c', []]] as const) {
    const result = await previewBiList({ ...input, day: '2026-03-30', payload: changes, companyId, role }, async key => {
      expect(key).toMatchObject({ companyId, role, validAt: binding.validAt, points: [
        { area: 'AAA', point: 'local-2', agency: '89' }, { area: 'CCC', point: 'local-3', agency: '89' },
      ] })
      return { ...binding, companyId, roles: ['energy_service_company', 'electricity_supplier'], allowed: [...allowed] }
    })
    expect(result.rows.map(value => value.point)).toEqual(allowed.map(i => 'new-' + (i + 2)))
    expect(result.needsReview).toBe(true)
    expect(JSON.stringify(result)).not.toContain('local-')
    for (const i of [0, 1]) {
      if (!allowed.some(n => n === i)) expect(JSON.stringify(result)).not.toContain('new-' + (i + 2))
    }
  }
})

it('visar inga rader vid ofullständigt eller orimligt underlag', async () => {
  const { inspectBi } = await import('@/app/admin/ediel/bi-list/actions')
  const form = new FormData()
  for (const [k,v] of Object.entries(input)) form.set(k, v)
  form.set('file', new Blob([changes]), 'BI.csv')
  io.guard.mockResolvedValue({ companyId: input.companyId, userId: 'staff', permissions: ['communication.read', 'customers.read'] })
  for (const allowed of [undefined, null, true, [0, 2], [0, -1], [1, 1], [1.2], ['0'], [false]]) {
    io.rpc.mockResolvedValueOnce({ data: { ...binding, allowed }, error: null })
    expect(await inspectBi(input.companyId, null, form)).toEqual({ error: expect.stringMatching(/handläggare/i) })
  }
  io.rpc.mockResolvedValueOnce({ data: { ...binding, allowed: [] }, error: null })
  expect(await inspectBi(input.companyId, null, form)).toMatchObject({ result: { rows: [], needsReview: true } })
  io.rpc.mockResolvedValueOnce({ data: { ...binding, allowed: [1, 0] }, error: null })
  expect(await inspectBi(input.companyId, null, form)).toMatchObject({ result: { rows: [{ point: 'local-2' }, { point: 'local-3' }], needsReview: false } })
})

it.each(['DDQ','DGI'])('checks the entire BI file before taking a lock for %s', async role=>{
  const lookup = vi.fn(async()=>({...binding,roles:['energy_service_company','electricity_supplier']}))
  const payload = source+Array.from({length:500},(_,i)=>row(['AAA','local-'+i,'89','BBB'])).join('\r\n')
  await previewBiList({...input,payload,role},lookup)
  expect(lookup).toHaveBeenCalledOnce()
  const oversized = payload+'\r\n'+row(['AAA','local-500','89','BBB'])
  await expect(previewBiList({...input,payload:oversized,role},lookup)).rejects.toThrow('BI row limit')
  expect(lookup).toHaveBeenCalledOnce()
})
