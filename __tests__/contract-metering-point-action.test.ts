// Personalens val av mätpunkt på ett signerat avtal: behörighet, svarstexter och att varje svar från databasen har en text.
import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'

const uuid = (n: number) => `98f00000-0000-4000-8000-${String(n).padStart(12, '0')}`
const rpc = vi.fn()
let access: () => Promise<{ userId: string }>
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (...args: unknown[]) => rpc(...args) } }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({}), requireCompanyOperationalActionAccess: () => access() }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'company-a' }) }))

const submit = async (point = uuid(3)) => {
  const { chooseContractMeteringPointAction } = await import('@/app/admin/customers/[id]/contracts/[contractId]/contract-metering-point-actions')
  const form = new FormData()
  for (const [key, value] of Object.entries({ customer_id: uuid(1), customer_contract_id: uuid(2), metering_point_id: point })) form.set(key, value)
  return chooseContractMeteringPointAction({ status: 'idle' }, form)
}
beforeEach(() => { rpc.mockReset(); access = async () => ({ userId: uuid(9) }) })

it('skickar valet till databasen i kundens bolag med den inloggade som ansvarig', async () => {
  rpc.mockResolvedValue({ data: { status: 'linked' }, error: null })
  expect(await submit()).toMatchObject({ status: 'done' })
  expect(rpc).toHaveBeenCalledWith('gridex_choose_contract_metering_point_v1', { p_company_id: 'company-a', p_customer_id: uuid(1), p_contract_id: uuid(2), p_metering_point_id: uuid(3), p_actor_user_id: uuid(9) })
})

it('nekar utan behörighet eller val, utan att fråga databasen', async () => {
  expect(await submit('')).toEqual({ status: 'refused', message: 'Välj mätpunkt.' })
  access = async () => { throw new Error('forbidden') }
  expect(await submit()).toMatchObject({ status: 'refused', message: 'Du saknar behörighet att ändra kundens avtal.' })
  expect(rpc).not.toHaveBeenCalled()
})

it('visar en text för varje svar och varje fel', async () => {
  const sql = readFileSync('supabase/migrations/20261231995600_signed_contract_gets_its_metering_point.sql', 'utf8')
  const link = sql.slice(sql.indexOf('FUNCTION gridex_billing_source.link_contract'), sql.indexOf('FUNCTION gridex_billing_source.resolve_contract'))
  const codes = [...new Set([...link.matchAll(/RETURN (?:CASE [^;]*?THEN )?'(\w+)'(?: ELSE '(\w+)')?/g)].flatMap(match => [match[1], match[2]]).filter(Boolean))]
  expect(codes).toHaveLength(7)
  for (const status of codes) {
    rpc.mockResolvedValue({ data: { status }, error: null })
    expect(await submit(), status).toMatchObject({ status: status === 'linked' ? 'done' : 'refused', message: expect.stringMatching(/\.$/) })
  }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'contract_metering_point_forbidden' } })
  expect(await submit()).toEqual({ status: 'refused', message: 'Du saknar behörighet att ändra kundens avtal.' })
  rpc.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'internal' } })
  expect(await submit()).toEqual({ status: 'refused', message: 'Mätpunkten kunde inte sparas. Försök igen.' })
})
