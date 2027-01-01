import { beforeEach, expect, it, vi } from 'vitest'
import { saveAgtReadinessAction } from '@/app/admin/ediel/readiness/actions'

const io = vi.hoisted(() => ({ from: vi.fn(), upsert: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/ediel/operations/runtimeHealth', () => ({}))

const company = { id: 'a', status: 'active', is_active: true, is_paused: false, suspended_at: null }
const role = { id: 'role', company_id: 'a', role_code: 'electricity_supplier', environment: 'production',
  valid_from: '2020-01-01T00:00:00.000Z', valid_to: null }
function prepare(actorRole = 'supplier', messageFamily = 'PRODAT') {
  const values = new FormData()
  for (const [k,v] of Object.entries({ companyId: 'a', actorRole, messageFamily })) values.set(k,v)
  return saveAgtReadinessAction(values)
}
function setup(changeCompany = {}, changeRole = {}) {
  io.from.mockImplementation((table: string) => {
    const row: Record<string, unknown> = table === 'companies' ? { ...company, ...changeCompany } : { ...role, ...changeRole }
    let valid = true
    const query = {
      select: () => query, limit: () => query,
      eq(k: string,v: unknown) { valid &&= row[k] === v; return query },
      is(k: string,v: unknown) { valid &&= row[k] === v; return query },
      in(k: string,v: unknown[]) { valid &&= v.includes(row[k]); return query },
      lte(k: string,v: string) { valid &&= String(row[k]) <= v; return query },
      or(s: string) {
        expect(s).toMatch(/^valid_to.is.null,valid_to.gt./)
        valid &&= row.valid_to === null || String(row.valid_to) > s.slice('valid_to.is.null,valid_to.gt.'.length)
        return query
      },
      maybeSingle: async () => ({ data: valid ? row : null, error: null }),
      upsert: io.upsert,
    }
    return query
  })
}
beforeEach(() => {
  vi.resetAllMocks()
  io.upsert.mockResolvedValue({ error: null })
  setup()
})
it.each([{ status: 'paused' }, { status: 'closed' }, { is_active: false }, { is_paused: true }, { suspended_at: '2025-01-01' }])(
  'GDX-14 ändrar inget när bolaget inte får arbeta %j', async patch => {
    setup(patch)
    await expect(prepare()).rejects.toThrow('bolag')
    expect(io.upsert).not.toHaveBeenCalled()
  })
it.each([{ company_id: 'b' }, { role_code: 'energy_service_company' }, { valid_to: '2020-04-04' }, { valid_from: '2100-01-01' }])(
  'GDX-14 kräver en gällande roll hos det valda bolaget %j', async patch => {
    setup({}, patch)
    await expect(prepare()).rejects.toThrow('roll')
    expect(io.upsert).not.toHaveBeenCalled()
  })
it.each(['', 'OKÄND'])('GDX-14 kräver en känd meddelandetyp (%s)', async family => {
  await expect(prepare('supplier',family)).rejects.toThrow('meddelandetyp')
  expect(io.upsert).not.toHaveBeenCalled()
})
it('GDX-14 sparar för båda roller och låter ett bolag under anslutning förbereda prov', async () => {
  await prepare()
  setup({ status: 'onboarding' }, { role_code: 'energy_service_company' })
  await prepare('esco','UTILTS')
  expect(io.upsert.mock.calls.map(([r]) => [r.company_id,r.actor_role,r.message_family])).toEqual([['a','supplier','PRODAT'],['a','esco','UTILTS']])
})

it('förklarar hur förberedelserna kontrolleras vid ett skrivfel utan att visa databasfelet', async () => {
  io.upsert.mockResolvedValue({ error: new Error('internal_failure 23505') })
  await expect(prepare()).rejects.toThrow('Ladda om sidan')
})
