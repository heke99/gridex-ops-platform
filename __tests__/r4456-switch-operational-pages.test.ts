import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { visibleTechnicalWords } from './helpers/visibleText'
import { switchAckRejectionReason } from '@/lib/operations/types'

type Row = Record<string, unknown>
const context = vi.hoisted(() => ({
  platform: false, superadmin: false, resend: 'free',
  permissions: ['switching.write'], tables: {} as Record<string, Row[]>, reads: [] as string[], pages: [] as string[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async (key: string) => {
    context.pages.push(key)
    return { companyId: 'company', permissions: context.permissions }
  },
}))
vi.mock('@/lib/admin/actionPresentation', () => ({
  canPresentAdminAction: (keys: string[]) => keys.every(key => context.permissions.includes(key)),
  canPresentAdminLink: () => false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({
  resolveAdminTenantReadScope: async () => ({ companyId: 'company', isPlatformAdmin: context.platform }),
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: 'operator' } } }) },
  from: (table: string) => {
    context.reads.push(table)
    let rows = context.tables[table]
    if (!rows) throw new Error(table)
    const result = () => ({ data: rows, count: rows.length, error: null })
    const q = {
      select: () => q, order: () => q, or: () => q,
      eq: (field: string, value: string) => { rows = rows.filter(row => row[field] === value); return q },
      in: (field: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[field])); return q },
      limit: (size: number) => { rows = rows.slice(0, size); return q },
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
    }
    return q
  },
}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/cis/db', () => ({ listOutboundDispatchEventsByRequestIds: async () => [] }))
vi.mock('@/lib/operations/rejectionReasons', () => ({ readSwitchRejection: async () => ['Fel personnummer.'] }))
vi.mock('@/lib/ediel/production/firstZ03Consent', () => ({ readFirstZ03ResendState: async () => context.resend }))
vi.mock('@/lib/email/firstSendOwner', () => ({ currentUserIsSuperadmin: async () => context.superadmin }))
vi.mock('@/lib/operations/db', () => ({
  listSupplierSwitchCandidatePage: async () => ({ items: context.tables.supplier_switch_requests, page: { hasMore: false } }),
  listAllSupplierSwitchRequests: async () => context.tables.supplier_switch_requests,
  listSupplierSwitchEventsByRequestIds: async () => [],
  listPowersOfAttorneyByCustomerIds: async () => context.tables.powers_of_attorney,
  listPowersOfAttorneyByCustomerId: async () => context.tables.powers_of_attorney,
}))
vi.mock('@/lib/masterdata/db', () => ({
  listMeteringPointsBySiteIds: async () => context.tables.metering_points,
  listGridOwners: async () => [],
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/CustomerName', () => ({ default: () => 'Kund', formatCustomerName: () => 'Kund' }))
// Render the opened menu so its server-rendered actions can be inspected.
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('@/components/admin/operations/SwitchFollowUp', () => ({ default: () => null }))
vi.mock('@/components/admin/operations/SwitchT24Panel', () => ({ default: () => null, readSwitchT24Observation: async () => null }))
vi.mock('@/components/admin/operations/Z03InvoiceePanel', () => ({ default: () => null, readZ03InvoiceeForSwitch: async () => null }))
vi.mock('@/lib/ediel/operations/switchT24Watch', () => ({ readSwitchT24Timeline: async () => null }))
vi.mock('@/lib/ediel/operations/moveInWatch', () => ({ readMoveInWatch: async () => null }))
vi.mock('@/app/admin/cis/actions', () => ({ updateOutboundRequestStatusAction: vi.fn(), bulkQueueReadySupplierSwitchesAction: vi.fn(), queueSupplierSwitchOutboundAction: vi.fn() }))
vi.mock('@/app/admin/operations/actions', () => ({ validateSupplierSwitchBeforeProcessingAction: vi.fn() }))
vi.mock('@/app/admin/ediel/actions', () => ({ prepareSwitchZ03Action: vi.fn() }))

import List from '@/app/admin/operations/switches/page'
import Detail from '@/app/admin/operations/switches/[id]/page'
import Ready from '@/app/admin/outbound/ready-switches/page'

const owner = { company_id: 'company', customer_id: 'customer' }
const scope = { ...owner, site_id: 'site', metering_point_id: 'point' }
const signed = { ...scope, status: 'signed', requested_start_mode: 'specific_date', requested_start_date: '2027-01-21' }
const request = {
  ...scope, status: 'queued', request_type: 'switch', requested_start_date: signed.requested_start_date, id: 'first', contract_id: 'contract-1',
}
const queue = {
  ...scope, id: 'outbound', request_type: 'supplier_switch', source_type: 'supplier_switch_request',
  source_id: 'first', status: 'queued', attempts_count: 0,
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T10:00:00Z') })
  vi.stubGlobal('React', React)
  context.permissions = ['switching.write']
  Object.assign(context, { platform: false, superadmin: false, resend: 'free' })
  context.reads = []
  context.pages = []
  context.tables = {
    companies: [{ id: owner.company_id, status: 'active' }],
    customers: [{ company_id: owner.company_id, id: owner.customer_id }],
    customer_sites: [{ ...owner, id: 'site', move_in_date: null, current_supplier_unknown: true }],
    metering_points: [{ ...scope, id: 'point', status: 'active', grid_owner_id: 'grid', grid_area_code: 'AAA', price_area_code: 'SE3', meter_point_id: '735999000000000001' }],
    supplier_switch_requests: [{ ...request }, { ...request, id: 'second', contract_id: 'contract-2' }],
    customer_contracts: [{ ...signed, id: 'contract-1' }, { ...signed, id: 'contract-2' }],
    powers_of_attorney: [{
      ...scope, id: 'power', contract_id: 'contract-1', signed_scope_snapshot: ['supplier_switch'], scope: 'supplier_switch',
      status: 'signed', signed_at: '2026-12-01', created_at: '2026-12-01',
    }],
    outbound_requests: [{ ...queue }],
  }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function list() { return renderToStaticMarkup(await List({ searchParams: Promise.resolve({}) })) }
async function ready() { return renderToStaticMarkup(await Ready()) }
async function detail(id = 'first') { return renderToStaticMarkup(await Detail({ params: Promise.resolve({ id }) })) }

it('listor och detalj bedömer varje avtal för sig, även för samma punkt på samma anläggning', async () => {
  for (const load of [list, ready]) {
    context.reads.length = 0
    const html = await load()
    expect(html.match(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/g)).toHaveLength(1)
    expect(html).toContain('name="switch_request_id" value="first"')
    expect(html).not.toContain('name="switch_request_id" value="second"')
    expect(html).toContain('Fullmakt saknas')
    expect(html).not.toContain('Inflyttningsdatum saknas')
    expect(html).not.toContain('Redan köad')
    if (load === ready) expect(html).toMatch(/<td[^>]*>Begäran köad, meddelande saknas<\/td>/)
    expect(context.reads.filter(table => table === 'customer_contracts')).toHaveLength(1)
  }
  expect(await detail()).toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
  const other = await detail('second')
  expect(other).not.toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
  expect(other).toContain('Fullmakt saknas')
  expect(context.pages).toEqual(['operations.switches', 'outbound.ready_switches', 'operations.switches', 'operations.switches'])
  expect(context.reads).not.toContain('ediel_messages')
})

it.each(['read-only', 'company-paused', 'paused', 'blocked', 'failed', 'prepared', 'already-linked', 'revoked', 'expired'])(
  'ingen knapp för första meddelandet i något arbetsflöde vid %s', async state => {
    const row = context.tables.supplier_switch_requests[0]
    if (state === 'read-only') context.permissions = []
    if (state === 'company-paused') context.tables.companies[0].status = 'paused'
    if (state === 'paused') row.paused_at = '2027-01-01'
    if (state === 'blocked') row.lifecycle_blocked = true
    if (state === 'failed') context.tables.outbound_requests[0].status = 'failed'
    if (state === 'prepared') row.status = 'prepared'
    if (state === 'already-linked') row.outbound_z03_message_id = 'original'
    if (state === 'revoked') context.tables.powers_of_attorney[0].status = 'revoked'
    if (state === 'expired') {
      row.requested_start_date = '2027-01-10'
      context.tables.customer_contracts[0].requested_start_date = '2027-01-10'
    }
    for (const load of [list, detail, ready]) {
      const html = await load()
      expect(html).not.toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
      if (state === 'already-linked' && load === ready) {
        expect(html).toMatch(/<td[^>]*>Meddelande skapat<\/td>/)
        expect(html).not.toContain('Begäran köad, meddelande saknas')
      }
    }
  },
)

it('ett felbundet avtal eller en felaktig fullmaktsreferens får samma stopp i båda listorna och ärendet', async () => {
  context.tables.supplier_switch_requests[0].power_of_attorney_id = 'previous'
  for (const load of [list, detail, ready]) {
    const html = await load()
    expect(html).toContain('Kontrollera ärendets fullmakt')
    expect(html).not.toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
  }
  context.tables.customer_contracts[0].company_id = 'different-company'
  for (const load of [list, detail, ready]) {
    const html = await load()
    expect(html).toContain('Kontrollera bytets signerade avtal')
    expect(html).not.toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
  }
})

it('snarast visar omräknat datum utan att fylla i inflytt eller ändra ärendet', async () => {
  context.tables.customer_contracts[0].requested_start_mode = 'earliest_possible'
  context.tables.customer_contracts[0].requested_start_date = '2027-01-02'
  context.tables.supplier_switch_requests[0].requested_start_date = '2027-01-02'
  for (const load of [list, detail, ready]) {
    const html = await load()
    expect(html).toMatch(/Anmäl (?:leverantörsbyte|inflyttning)<\/button>/)
    expect(html).toContain('Tidigaste start')
    expect(html).not.toContain('Inflyttningsdatum saknas')
  }
  expect(context.tables.customer_sites[0].move_in_date).toBeNull()
  expect(context.tables.supplier_switch_requests[0].requested_start_date).toBe('2027-01-02')
})

it.each([
  'Z03', 'PRODAT Z03 stoppades: route_missing', 'APERAK saknas för Z04', 'UTILTS-ERR för E66', 'production_send_locked',
  switchAckRejectionReason('APERAK'), switchAckRejectionReason('CONTRL'), 'Switchen slutfördes från bulk-kön för ready-to-execute.',
])('leverantörens listor och ärende visar aldrig koder: %s', async reason => {
  for (const status of ['queued', 'prepared', 'submitted', 'accepted', 'rejected', 'failed', 'manual_followup_required', 'cancellation_requested']) {
    Object.assign(context.tables.supplier_switch_requests[0], { status, failure_reason: reason, pause_reason: reason })
    Object.assign(context.tables.outbound_requests[0], { failure_reason: reason })
    for (const load of [list, detail, ready]) expect(visibleTechnicalWords(await load()), status).toEqual([])
  }
})
it('bolagets första nekade anmälan: bara en superadmin får knappen, annan plattformspersonal får veta vem som kan', async () => {
  context.permissions = ['switching.write', 'masterdata.write']
  Object.assign(context.tables.supplier_switch_requests[0], { status: 'rejected', failure_reason: switchAckRejectionReason('APERAK') })
  Object.assign(context, { platform: true, resend: 'confirm' })
  context.tables.ediel_messages = []
  const staff = await detail()
  expect(staff).toContain('Be en superadmin bekräfta en ny anmälan')
  expect(staff).not.toContain('confirm_first_resend')
  context.superadmin = true
  const admin = await detail()
  expect(admin).toContain('confirm_first_resend')
  expect(admin).not.toContain('Be en superadmin bekräfta')
})
