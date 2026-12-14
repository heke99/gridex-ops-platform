import { beforeEach, describe, expect, it, vi } from 'vitest'

const COMPANY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const m = vi.hoisted(() => ({ admin: true, ops: [] as Array<Record<string, unknown>> }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => {
    if (!m.admin) throw new Error('Endast platform admin kan utföra den här åtgärden.')
    return { userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }
  },
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const op: Record<string, unknown> = { table }
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = (key: string, value: unknown) => { op[`eq:${key}`] = value; return chain }
      chain.in = (key: string, value: unknown) => { op[`in:${key}`] = value; return chain }
      chain.maybeSingle = async () => ({ data: table === 'companies' ? { id: COMPANY } : null, error: null })
      chain.upsert = (rows: unknown, options: unknown) => { Object.assign(op, { kind: 'upsert', rows, options }); return chain }
      chain.delete = () => { op.kind = 'delete'; return chain }
      chain.insert = (row: unknown) => { Object.assign(op, { kind: 'insert', row }); return chain }
      chain.then = (resolve: (value: unknown) => unknown) => { m.ops.push(op); return Promise.resolve({ error: null }).then(resolve) }
      return chain
    },
  },
}))

const { setCompanyApiModulesAction } = await import('@/app/admin/platform/api-clients/moduleActions')

function form(enabled: string[]) {
  const data = new FormData()
  data.set('companyId', COMPANY)
  for (const key of enabled) data.append('enabledModules', key)
  return data
}

beforeEach(() => { m.admin = true; m.ops = [] })

describe('company API module switches', () => {
  it('stores turned-off modules, clears turned-on ones and audits the change', async () => {
    await setCompanyApiModulesAction(form(['website', 'customer_portal', 'events', 'staff', 'partner', 'diagnostics']))
    const upsert = m.ops.find((op) => op.kind === 'upsert')
    expect(upsert).toMatchObject({ table: 'company_capabilities', options: { onConflict: 'company_id,capability_code' } })
    expect(upsert?.rows).toEqual([expect.objectContaining({
      company_id: COMPANY, capability_code: 'api_module_customer_support', enabled: false, readiness_status: 'disabled',
    })])
    const removal = m.ops.find((op) => op.kind === 'delete')
    expect(removal).toMatchObject({ table: 'company_capabilities', [`eq:company_id`]: COMPANY })
    expect(removal?.['in:capability_code']).toHaveLength(6)
    expect(m.ops.find((op) => op.kind === 'insert')).toMatchObject({
      table: 'audit_logs', row: expect.objectContaining({ company_id: COMPANY, action: 'company.api_modules_updated', metadata: { disabled_modules: ['customer_support'] } }),
    })
  })

  it('refuses anyone but a platform admin before touching data', async () => {
    m.admin = false
    await expect(setCompanyApiModulesAction(form([]))).rejects.toThrow(/platform admin/)
    expect(m.ops).toEqual([])
  })

  it('rejects a malformed company id', async () => {
    const data = new FormData()
    data.set('companyId', "x' or 1=1")
    await expect(setCompanyApiModulesAction(data)).rejects.toThrow('Företag saknas.')
  })
})
