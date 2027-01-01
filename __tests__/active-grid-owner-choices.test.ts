// En ersatt nätägare kan inte väljas för nya ärenden eller vid filimport, men namnet finns kvar i historiken.
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ rows: [] as Row[] }))
type Row = { id: string; company_id: string | null; name: string; is_active: boolean }
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/app/admin/customers/[id]/actions', () => ({ createCustomerDataRequestPackageAction: async () => undefined, registerCurrentSupplierResponseAction: async () => undefined,
  runCustomerAutomationAction: async () => undefined }))
vi.mock('@/components/admin/customers/CustomerOperationAutomationForm', () => ({ default: () => null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table !== 'grid_owners') throw Error(table)
  let rows = io.rows
  const query = {
    select: () => query, limit: () => query,
    order: () => { rows = rows.toSorted((a, b) => Number(a.company_id === null) - Number(b.company_id === null)); return query },
    or: (text: string) => { rows = rows.filter(row => row.company_id === null || text.includes(row.company_id)); return query },
    eq: (key: keyof Row, value: unknown) => { rows = rows.filter(row => row[key] === value); return query },
    ilike: (key: 'name', pattern: string) => {
      const text = pattern.replace(/\\(.)|([%_])|([^\w\s])/gu, (_all, literal, wild, other) => wild === '%' ? '.*' : wild === '_' ? '.' : '\\' + (literal ?? other)).replace(/\\_/g, '_').replace(/\\([åäöÅÄÖ])/g, '$1')
      rows = rows.filter(row => new RegExp(`^${text}$`, 'i').test(row[key])); return query
    },
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
  }
  return query
} } }))
import { resolveGridOwnerIdForImport } from '@/app/admin/customers/actions.part-3'
import { assertActiveGridOwner } from '@/lib/grid-owners/activeGridOwner'
import { verifyCustomerSiteGridOwnerManually } from '@/app/admin/customers/[id]/actions.part-4'
import { resolveCustomerInfoRequestAnchors } from '@/lib/onboarding/infoRequests'
import CustomerDataRequestsCard from '@/components/admin/customers/CustomerDataRequestsCard'
vi.mock('@/lib/admin/guards', async load => ({ ...await load<object>(), requireCompanyOperationalActionAccess: async () => ({ userId: 'u' }) }))
vi.mock('@/lib/tenant/entityGuards', async load => ({ ...await load<object>(), assertCustomerSiteTenant: async () => undefined }))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const company = id(1), other = id(2)
const owner = (n: number, name: string, more: Partial<Row> = {}): Row => ({ id: id(n), name, company_id: null, is_active: true, ...more })
const find = (row: Record<string, string>) => resolveGridOwnerIdForImport({ companyId: company, row })
beforeEach(() => { io.rows = [] })

it('filimporten väljer registerposten när den ersatta har samma namn', async () => {
  io.rows = [owner(10, 'Ellevio', { is_active: false }), owner(11, 'Ellevio (ersatt av 14900)', { is_active: false }), owner(12, 'Ellevio')]
  expect(await find({ grid_owner_name: 'ellevio' })).toBe(id(12))
  expect(await find({ grid_owner_id: id(12) })).toBe(id(12))
  await expect(find({ grid_owner_id: id(10) })).rejects.toThrow('grid_owner_import_unavailable')
})

it('filimporten hittar registerposten när den heter något annat, och tar exakt namn före delträff', async () => {
  io.rows = [owner(10, 'Ellevio (ersatt av 14900)', { is_active: false }), owner(11, 'Ellevio Energilösningar AB'), owner(12, 'Ellevio AB')]
  expect(await find({ grid_owner_name: 'Ellevio' })).toBe(id(12))
  io.rows.push(owner(13, 'Ellevio'))
  expect(await find({ grid_owner_name: 'Ellevio' })).toBe(id(13))
  // Bolagets egen delträff går inte före en exakt gemensam post.
  io.rows.push(owner(14, 'Ellevio special', { company_id: company }))
  expect(await find({ grid_owner_name: 'Ellevio' })).toBe(id(13))
})

it('filimporten gissar inte, ser inte andra bolags poster och tolkar inte tecken som jokertecken', async () => {
  io.rows = [owner(10, 'Norra elnät ett'), owner(11, 'Norra elnät två'), owner(12, 'Hemligt nät', { company_id: other }), owner(13, 'Södra elnät', { company_id: company }), owner(14, 'Södra elnät')]
  await expect(find({ grid_owner_name: 'Norra' })).rejects.toThrow('grid_owner_import_ambiguous')
  expect(await find({ grid_owner_name: 'Hemligt nät' })).toBeNull()
  expect(await find({ grid_owner_name: 'Södra elnät' })).toBe(id(13))
  expect(await find({ grid_owner_name: '%' })).toBeNull()
  expect(await find({})).toBeNull()
})

it('en ersatt nätägare nekas för nya ärenden även när id skickas direkt', async () => {
  io.rows = [owner(10, 'Gammal', { is_active: false }), owner(11, 'Aktuell')]
  await expect(assertActiveGridOwner(company, id(10))).rejects.toThrow('ersatt och kan inte väljas')
  await expect(assertActiveGridOwner(company, id(11))).resolves.toBeUndefined()
  const form = new FormData()
  for (const [key, value] of Object.entries({ customer_id: id(3), company_id: company, customer_site_id: id(4), grid_owner_id: id(10), grid_area_code: 'TST' })) form.set(key, value)
  await expect(verifyCustomerSiteGridOwnerManually(form)).rejects.toThrow('ersatt och kan inte väljas')
  await expect(resolveCustomerInfoRequestAnchors({ companyId: company, customerId: id(3), gridOwnerId: id(10) })).rejects.toThrow('ersatt och kan inte väljas')
  expect(await resolveCustomerInfoRequestAnchors({ companyId: company, customerId: id(3), gridOwnerId: id(11) })).toMatchObject({ gridOwnerId: id(11) })
})

it('kundkortets nya begäran visar bara aktiva nätägare', () => {
  const html = renderToStaticMarkup(createElement(CustomerDataRequestsCard, { customerId: id(3), sites: [{ id: id(4), customer_id: id(3), grid_owner_id: id(10) }], meteringPoints: [],
    gridOwners: [owner(10, 'Gammal (ersatt av 14900)', { is_active: false }), owner(11, 'Aktuell')], infoRequests: [], powersOfAttorney: [], documents: [], isPlatformAdmin: true } as never))
  expect(html).toContain('Aktuell')
  expect(html).not.toContain('Gammal')
  expect(html).toMatch(/<option value="" selected="">Låt systemet välja/)
})
