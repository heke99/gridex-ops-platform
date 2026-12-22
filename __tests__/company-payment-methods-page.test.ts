// masterplan-free: ellagen 9 kap. 29 § / elmarknadslagen 12 kap. 30 §. The settings page and action where a
// company chooses its payment methods.
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ rpc: vi.fn(), access: vi.fn(), settings: null as Record<string, unknown> | null, company: {} as Record<string, unknown>, withdrawn: 0, permissions: ['users.write'], isPlatformAdmin: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (...args: unknown[]) => h.rpc(...args) } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (_company: string, table: string) => {
  const query: Record<string, unknown> = {}
  for (const name of ['eq', 'not']) query[name] = () => query
  query.maybeSingle = async () => ({ data: table === 'company_payment_method_settings' ? h.settings : null, error: null })
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null, count: h.withdrawn }).then(resolve)
  return query
} }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ unscoped: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.company, error: null }) }) }) }) }) }) }))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ email: 'test@example.test', permissions: h.permissions }),
  requireCompanyScopedActionAccess: (...args: unknown[]) => h.access(...args), isPlatformAdminContext: () => h.isPlatformAdmin,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({ companyId: A, isPlatformAdmin: h.isPlatformAdmin }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }))

import CompanySettingsActionForm from '@/components/admin/companies/CompanySettingsActionForm'
import Page from '@/app/admin/company-settings/betalsatt/page'
import { saveCompanyPaymentMethodsAction } from '@/app/admin/company-settings/betalsatt/actions'

const A = '00000000-0000-4000-8000-000000000001', B = '00000000-0000-4000-8000-000000000002', USER = '00000000-0000-4000-8000-000000000003'
const save = (methods: string[], company = A, version = '1') => {
  const data = new FormData()
  data.set('company_id', company); data.set('expected_version', version)
  for (const method of methods) data.append('methods', method)
  return saveCompanyPaymentMethodsAction({ ok: false, message: '' }, data)
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(h, { settings: { company_id: A, methods: ['swish', 'bankgiro_ocr'], version: 1 }, company: { id: A, contract_payment_method: 'Swish eller faktura via bankgiro med OCR-nummer' }, withdrawn: 0, permissions: ['users.write'], isPlatformAdmin: false })
  h.access.mockResolvedValue({ userId: USER, companyId: A })
  h.rpc.mockResolvedValue({ data: { company_id: A, methods: ['swish', 'card'], version: 2, contract_text: 'Swish eller kort', unchanged: false }, error: null })
})

describe('the company’s payment methods page', () => {
  it('shows the list, the derived contract text and the questions to the providers', async () => {
    const markup = renderToStaticMarkup(await Page())
    expect(markup.match(/checked=""/g)).toHaveLength(2)
    expect(markup).toContain('Swish eller faktura via bankgiro med OCR-nummer')
    expect(markup).toContain('Ellagen 9 kap. 29 §')
    expect(markup).toContain('Frågor till Capway')
    expect(markup).toContain('Frågor till Nordfin')
    expect(markup).not.toContain('role="alert"')
  })

  it('says what is missing: too few methods, an old free text and customers on a withdrawn method', async () => {
    h.settings = null; h.company = { id: A, contract_payment_method: 'Faktura' }
    const missing = renderToStaticMarkup(await Page())
    expect(missing).toContain('Minst två krävs innan bolaget kan tas i drift')
    expect(missing).toContain('Texten skrevs för hand tidigare')
    h.settings = { company_id: A, methods: ['swish', 'card'], version: 2 }; h.withdrawn = 3
    expect(renderToStaticMarkup(await Page())).toContain('3 kunder använder ett betalsätt som bolaget inte längre erbjuder')
  })

  it('is read-only without the company settings write right', async () => {
    h.permissions = ['customers.read']
    expect(renderToStaticMarkup(await Page())).toContain('Du har läsbehörighet')
  })
})

describe('saving', () => {
  it('keeps the form mounted when the version grows, so the confirmation stays on the page', async () => {
    const formKey = async () => {
      const find = (node: unknown): { key: string | null } | null => {
        if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null
        if (!node || typeof node !== 'object') return null
        const element = node as { key: string | null; type?: unknown; props?: { children?: unknown } }
        return element.type === CompanySettingsActionForm ? element : find(element.props?.children)
      }
      const form = find(await Page())
      expect(form).not.toBeNull()
      return form!.key
    }
    const before = await formKey()
    h.settings = { ...h.settings, version: 2 }
    expect(await formKey()).toBe(before)
  })

  it('sends the ordered list and the version for the selected company', async () => {
    expect(await save(['swish', 'card'])).toEqual({ ok: true, message: 'Betalsätten är sparade. Nya avtal skriver: ”Swish eller kort”.' })
    expect(h.access).toHaveBeenCalledWith(A, { anyOf: ['tenants.invite', 'users.write'] })
    expect(h.rpc).toHaveBeenCalledWith('gridex_save_company_payment_methods_v1', { p_company_id: A, p_actor_user_id: USER, p_methods: ['swish', 'card'], p_expected_version: 1 })
  })

  it('refuses another company, unknown methods and users without the right', async () => {
    expect((await save(['swish', 'card'], B)).ok).toBe(false)
    expect((await save(['swish', 'bitcoin'])).ok).toBe(false)
    h.access.mockRejectedValueOnce(new Error('Forbidden'))
    expect((await save(['swish', 'card'])).message).toBe('Du saknar behörighet att ändra bolagets betalsätt.')
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('explains the two-method rule with the law', async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'company_payment_methods_two_required' } })
    expect((await save(['swish'])).message).toMatch(/^Välj minst två betalsätt\. Ellagen 9 kap\. 29 §/)
  })
})
