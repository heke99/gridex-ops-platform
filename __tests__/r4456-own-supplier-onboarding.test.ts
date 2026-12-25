// r4456 24.2
import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { OwnSupplier } from '@/app/admin/companies/[id]/OwnSupplier'
import { registerOwnSupplierAction } from '@/app/admin/companies/[id]/own-supplier-actions'

const io = vi.hoisted(() => ({
  guard: vi.fn(), scope: vi.fn(), read: vi.fn(), existing: vi.fn(), insert: vi.fn(), select: vi.fn(),
}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(decodeURIComponent(url)) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: io.guard }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: io.scope }))
vi.mock('@/lib/tenant/governance', () => ({ getCompanyById: io.read }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: io.select, tenantInsert: io.insert }))

const a = { id: 'a', name: 'Provbolag', org_number: '999993-1232', status: 'active', actor_role: 'supplier' }
const submit = (org = a.org_number, id = a.id) => {
  const form = new FormData()
  form.set('company_id', id)
  form.set('confirm_org_number', org)
  form.set('supplier_id', 'other')
  form.set('name', 'Annat bolag')
  return registerOwnSupplierAction(form)
}

beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue({ userId: 'admin' })
  io.scope.mockImplementation(async (_actor, id) => id)
  io.read.mockResolvedValue(a)
  io.existing.mockResolvedValue({ data: [], error: null })
  io.select.mockReturnValue({ eq: () => ({ limit: io.existing, maybeSingle: io.existing }) })
  io.insert.mockResolvedValue({ error: null })
})

it('visar bekräftelsen bara vid första registrering och lämnar befintligt val orört', async () => {
  io.existing.mockResolvedValueOnce({ data: null, error: null })
  const html = renderToStaticMarkup(await OwnSupplier({ company: a }))
  expect(html).toContain('name="confirm_org_number"')
  expect(html).toContain('name="company_id" value="a"')
  expect(html).toContain(a.org_number)
  io.existing.mockResolvedValueOnce({ data: { ...a, is_active: true } })
  expect(renderToStaticMarkup(await OwnSupplier({ company: a }))).not.toContain('<form')
  io.existing.mockResolvedValueOnce({ data: [{ id: 'old' }] })
  await expect(submit()).rejects.toThrow('redan en egen leverantör')
  expect(io.insert).not.toHaveBeenCalled()
})

it('hämtar namn och organisationsnummer från bolagskortet och skriver enbart i valt bolag', async () => {
  await expect(submit('9999931232')).rejects.toThrow('/admin/companies/a?success=')
  expect(io.scope).toHaveBeenCalledWith('admin', 'a')
  expect(io.select).toHaveBeenCalledWith('a', 'electricity_suppliers', 'id')
  expect(io.insert).toHaveBeenCalledExactlyOnceWith('a', 'electricity_suppliers', {
    name: a.name, org_number: a.org_number, created_by: 'admin', updated_by: 'admin',
    is_own_supplier: true, is_active: true,
  })
})

it('avvisar obehörig, tom bolagsnyckel, fel bolag och fel organisationsnummer', async () => {
  io.guard.mockRejectedValueOnce(new Error('saknar behörighet'))
  await expect(submit()).rejects.toThrow('saknar behörighet')
  await expect(submit(a.org_number, '')).rejects.toThrow('Välj bolag')
  expect(io.scope).not.toHaveBeenCalled()
  await expect(submit(a.org_number, 'b')).rejects.toThrow('kunde inte bekräftas')
  await expect(submit('556016-0680')).rejects.toThrow('Kontrollera organisationsnumret')
  expect(io.insert).not.toHaveBeenCalled()
})

it.each([{ status: 'paused' }, { actor_role: 'grid_owner' }])('lämnar bolag utan rätt förutsättningar orörda, %o', async change => {
  const company = { ...a, ...change }
  io.read.mockResolvedValue(company)
  expect(await OwnSupplier({ company })).toBeNull()
  await expect(submit()).rejects.toThrow('Kontrollera att bolaget')
  expect(io.insert).not.toHaveBeenCalled()
})

it('rapporterar läsfel och samtidiga registreringar utan att skriva över någon uppgift', async () => {
  io.existing.mockResolvedValueOnce({ error: { code: '42501' } })
  await expect(submit()).rejects.toThrow('kunde inte kontrolleras')
  expect(io.insert).not.toHaveBeenCalled()
  io.insert.mockResolvedValueOnce({ error: { code: '23505' } })
  await expect(submit()).rejects.toThrow('redan en leverantör')
  expect(io.insert).toHaveBeenCalledOnce()
})
