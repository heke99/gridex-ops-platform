// QB25: the customer import reads the unit of a notice period. "30 dagar" is 30 days, never 30
// months; a period without a readable unit goes to manual review and creates nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const A = 'aaaaaaaa-0000-4000-8000-000000000001', B = 'bbbbbbbb-0000-4000-8000-000000000001'
const OFFER_A = 'aaaaaaaa-0000-4000-8000-000000000002', OFFER_B = 'bbbbbbbb-0000-4000-8000-000000000002'
const io = vi.hoisted(() => ({ companyId: '', onboard: vi.fn(), inserted: [] as Array<{ table: string; row: Record<string, unknown> }>, stored: null as Record<string, unknown> | null }))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/lib/customers/adminIntakeScope', () => ({
  requireAdminCustomerIntakeContext: async () => ({ actor: { userId: 'staff', permissions: ['customers.write'] }, companyId: io.companyId }),
}))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customer-contracts/db', () => ({
  getContractOfferById: async (id: string, companyId: string) => (id === OFFER_A && companyId === A) || (id === OFFER_B && companyId === B)
    ? { id, company_id: companyId, name: 'Rörligt', contract_type: 'variable_monthly', spot_markup_ore_per_kwh: 5, default_binding_months: 0, default_notice_months: 1, commercial_snapshot: {} }
    : null,
}))
vi.mock('@/lib/customers/canonicalOnboarding', async (original) => ({
  ...await original<typeof import('@/lib/customers/canonicalOnboarding')>(), onboardCustomerGraph: io.onboard,
}))
vi.mock('@/lib/intakes/customerApplicationIntakes', () => ({
  getOrCreateCustomerApplicationIntake: async () => ({ created: true, intake: null }),
  completeCustomerApplicationIntake: vi.fn(), failCustomerApplicationIntake: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const filters: Record<string, unknown> = {}
  const query: Record<string, unknown> = {
    insert: (row: Record<string, unknown>) => { io.inserted.push({ table, row }); return query },
    maybeSingle: async () => ({ data: table === 'customer_import_rows' && io.stored
      ? (filters.company_id === io.stored.company_id ? io.stored : null) : { id: 'stored-id' }, error: null }),
    single: async () => ({ data: { id: 'stored-id' }, error: null }),
    eq: (key: string, value: unknown) => { filters[key] = value; return query },
    then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
  }
  for (const method of ['select', 'update', 'is', 'or', 'ilike', 'limit', 'in']) query[method] = () => query
  return query
} } }))

import { commitCustomerImportAction, createCustomerFromImportRowAction, previewCustomerImportAction } from '@/app/admin/customers/actions'
import { initialCustomerImportActionState } from '@/app/admin/customers/actionState'
import { readImportNotice } from '@/lib/customers/importNotice'
import { parseDelimitedCustomerRows, parsePdfCustomerRows } from '@/lib/customers/importParser'

const HEADERS = 'customer_type;first_name;last_name;personal_number;email;facility_id;meter_point_id;grid_owner_name;grid_area_code;contract_offer_id;expected_start_date;fullmakt;kundbekraftelse'
const values = (offer: string) => `private;Test;Kund;19121212-1212;kund@example.invalid;735999260744000001;735999260744000018;Syntetiska nät;STH;${offer};2027-03-01;signed;confirmed`
const form = (header: string, value: string, offer = OFFER_A) => {
  const data = new FormData()
  data.set('bulkPayload', `${HEADERS};start_type;${header}\n${values(offer)};byte;${value}`)
  return data
}
const contractSent = () => (io.onboard.mock.calls[0][0] as { company_id: string; contract: Record<string, unknown> })
const notice = (header: string, value: string) => readImportNotice(parseDelimitedCustomerRows(`email;${header}\na@example.invalid;${value}`).rows[0])

beforeEach(() => {
  io.companyId = A
  io.inserted.length = 0
  io.stored = null
  io.onboard.mockReset().mockRejectedValue(new Error('stop after command'))
})

describe('reading the unit', () => {
  it.each([
    ['Uppsägningstid', '30 dagar', { days: 30, months: null }],
    ['Uppsägningstid', '1 dag', { days: 1, months: null }],
    ['Uppsägningstid', '1 månad', { days: null, months: 1 }],
    ['Uppsägningstid', '3 mån', { days: null, months: 3 }],
    ['Uppsägningstid', '2 månaders uppsägningstid', { days: null, months: 2 }],
    ['Uppsägningstid (månader)', '3', { days: null, months: 3 }],
    ['Uppsägningstid (mån)', '3', { days: null, months: 3 }],
    ['Uppsägningstid i månader', '3 månader', { days: null, months: 3 }],
    ['Uppsägningstid (dagar)', '30', { days: 30, months: null }],
    ['notice_months', '1', { days: null, months: 1 }],
    ['notice_days', '30', { days: 30, months: null }],
    ['Uppsägningstid', '', { days: null, months: null }],
  ])('%s: "%s"', (header, value, expected) => {
    expect(notice(header, value)).toEqual({ ...expected, problem: null })
  })

  it.each([
    ['Uppsägningstid', '30'], ['Uppsägningstid', '1-3 månader'], ['Uppsägningstid', '1 månad (30 dagar)'],
    ['Uppsägningstid', 'enligt avtal'], ['Uppsägningstid', '4 veckor'], ['Uppsägningstid', '9999 dagar'],
    ['notice_months', '30 dagar'], ['Uppsägningstid (dagar)', '1 månad'], ['notice_months', '-1'],
    ['Uppsägningstid (månader eller dagar)', '30'],
  ])('%s: "%s" is not guessed', (header, value) => {
    const read = notice(header, value)
    expect(read).toMatchObject({ days: null, months: null })
    expect(read.problem).toContain(value)
    expect(read.problem).toMatch(/dagar/)
  })

  it('two columns that both state a period are not guessed', () => {
    expect(notice('notice_months;notice_days', '1;30')).toMatchObject({ days: null, months: null, problem: expect.stringContaining('både') })
    expect(notice('notice_months;notice_days', ';30')).toEqual({ days: 30, months: null, problem: null })
  })

  // QB25 P3: a header that starts with "Uppsägningstid" is never dropped: the value states the unit, or it is reviewed.
  it.each(['Uppsägningstid (mån/dagar)', 'Uppsägningstid (dag/mån)', 'Uppsägningstid (månader/dagar)', 'Uppsägningstid enhet', 'Uppsägningstid antal',
    'Uppsägningstid (antal månader/dagar)', 'Uppsägningstid antal och enhet'])('%s is read from its value or reviewed', (header) => {
    expect(notice(header, '30 dagar')).toEqual({ days: 30, months: null, problem: null })
    expect(notice(header, '3 månader')).toEqual({ days: null, months: 3, problem: null })
    expect(notice(header, '3')).toEqual({ days: null, months: null, problem: expect.stringContaining('"3" kan inte tolkas säkert') })
  })

  it('an amount and a unit in separate columns are read together, and nothing is overwritten', () => {
    expect(notice('Uppsägningstid antal;Uppsägningstid enhet', '30;dagar')).toEqual({ days: 30, months: null, problem: null })
    expect(notice('Uppsägningstid;Uppsägningstid enhet', '3;månader')).toEqual({ days: null, months: 3, problem: null })
    expect(notice('Uppsägningstid antal;Uppsägningstid enhet', '3;')).toMatchObject({ months: null, problem: expect.stringContaining('"3"') })
    expect(notice('Uppsägningstid (månader);Uppsägningstid i månader', '1;3')).toMatchObject({ days: null, months: null, problem: expect.stringContaining('1 3') })
  })

  // The column may be about another contract or another customer group: never used, never dropped.
  it.each(['Uppsägningstid nuvarande leverantör', 'Uppsägningstid gammalt avtal', 'Uppsägningstid (nuvarande avtal, månader)', 'Uppsägningstid för privatkund', 'Uppsagningstid_text'])(
    '%s is reviewed with a clear text', (header) => {
      const read = notice(header, '3 månader')
      expect(read).toMatchObject({ days: null, months: null })
      expect(read.problem).toMatch(/Kolumnen "uppsagningstid .+" \("3 månader"\).*det nya avtalets uppsägningstid/)
      expect(notice(header, '')).toEqual({ days: null, months: null, problem: null })
      // Also next to a readable period: staff decide, the second column is not dropped.
      expect(notice(`Uppsägningstid;${header}`, '1 månad;3 månader')).toMatchObject({ days: null, months: null, problem: expect.stringContaining('3 månader') })
    })

  it('two unclear columns are both named', () => {
    const { problem } = notice('Uppsägningstid privat;Uppsägningstid företag', '1 månad;3 månader')
    expect(problem).toContain('1 månad')
    expect(problem).toContain('3 månader')
  })

  it.each([
    ['dots after the label', `Uppsägningstid${'.'.repeat(10_000)}`],
    ['dotted words after the label', `Uppsägningstid ${'.. '.repeat(3_400)}`],
    ['repeated labels', 'Uppsägningstid '.repeat(700)],
    ['letters without a gap', 'a'.repeat(200_000)],
    ['an e-mail without an end', `kund@${'a.'.repeat(5_000)}`],
    ['spaces', `x${' '.repeat(200_000)}x`],
    ['hard spaces', `x${'\u00a0'.repeat(200_000)}x`],
    ['zeros and hyphens', '0-'.repeat(5_000)],
  ])('a PDF text with %s is read in linear time', (_label, text) => {
    const started = performance.now()
    parsePdfCustomerRows(Buffer.from(`Namn: Test Kund  E-post saknas  Telefon: 0700000000  Kundens uppgifter i fri text  ${text}`, 'latin1'))
    expect(performance.now() - started).toBeLessThan(2_000)
  }, 60_000)

  it.each([['30 dagar', { days: 30, months: null, problem: null }], ['1 månad', { days: null, months: 1, problem: null }]])(
    'a PDF with labels: "Uppsägningstid: %s"', (value, expected) => {
      const parsed = parsePdfCustomerRows(Buffer.from(`Namn: Test Kund  E-post: kund@example.invalid  Telefon: 0700000000  Uppsägningstid: ${value}`, 'latin1'))
      expect(parsed.rows).toHaveLength(1)
      expect(readImportNotice(parsed.rows[0])).toEqual(expected)
    })

  it.each([
    ['Uppsägningstid mån/dagar: 30 dagar', { days: 30, months: null, problem: null }],
    ['Uppsägningstid antal: 3 månader', { days: null, months: 3, problem: null }],
    [`Uppsägningstid${'.'.repeat(80)}: 3 månader`, { days: null, months: 3, problem: null }],
    ['Uppsägningstid nuvarande leverantör: 3 månader', { days: null, months: null, problem: expect.stringContaining('nuvarande') }],
    ['Uppsägningstid dagar: 30', { days: 30, months: null, problem: null }],
    ['Uppsägningstid mån/dagar: 30', { days: null, months: null, problem: expect.stringContaining('"30"') }],
    ['Uppsägningstid privat: 1 månad  Uppsägningstid företag: 3 månader', { days: null, months: null, problem: expect.stringMatching(/1 månad.*3 månader/) }],
  ])('a PDF label with more words is not dropped: "%s"', (label, expected) => {
    const parsed = parsePdfCustomerRows(Buffer.from(`Namn: Test Kund  E-post: kund@example.invalid  Telefon: 0700000000  ${label}`, 'latin1'))
    expect(readImportNotice(parsed.rows[0])).toEqual(expected)
  })
})

describe('import commands', () => {
  it('a header naming both units reaches the contract or the review queue, never neither', async () => {
    await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid (mån/dagar);override_reason', '30 dagar;Överenskommet'))
    expect(contractSent().contract).toMatchObject({ notice_days: 30, notice_months: null })
    io.onboard.mockClear()
    expect(await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid (mån/dagar)', '30')))
      .toMatchObject({ createdRows: 0, reviewRows: 1 })
    expect(io.onboard).not.toHaveBeenCalled()
  })

  it('days reach the contract as days, months as months', async () => {
    await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid;override_reason', '30 dagar;Överenskommet'))
    expect(contractSent()).toMatchObject({ company_id: A, contract: { contract_offer_id: OFFER_A, notice_days: 30, notice_months: null } })
    io.onboard.mockClear()
    await commitCustomerImportAction(initialCustomerImportActionState, form('notice_months;override_reason', '3;Överenskommet'))
    expect(contractSent().contract).toMatchObject({ notice_months: 3 })
    expect(contractSent().contract).not.toHaveProperty('notice_days')
  })

  it('the current supplier\'s notice period never becomes the new contract\'s: the row is reviewed', async () => {
    const result = await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid nuvarande leverantör', '3 månader'))
    expect(result).toMatchObject({ createdRows: 0, reviewRows: 1, failedRows: 0 })
    expect(io.onboard).not.toHaveBeenCalled()
  })

  it('an unclear unit goes to review with a clear text and creates nothing', async () => {
    const preview = await previewCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid', '30'))
    expect(preview.rows[0]).toMatchObject({ status: 'requires_review', uncertainFields: ['uppsägningstid'] })
    expect(preview.rows[0].warnings[0]).toBe('Uppsägningstiden "30" kan inte tolkas säkert. Skriv med enhet, till exempel "1 månad" eller "30 dagar".')
    const result = await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid', '30'))
    expect(result).toMatchObject({ createdRows: 0, reviewRows: 1, failedRows: 0 })
    expect(io.onboard).not.toHaveBeenCalled()
    expect(io.inserted.find((entry) => entry.table === 'customer_import_rows')?.row).toMatchObject({ company_id: A, status: 'requires_review' })
  })

  it('a queued row with an unclear unit cannot create a contract from the review queue', async () => {
    io.stored = { id: 'row', company_id: A, status: 'requires_review', customer_id: null, reviewed_at: null, reviewed_by: null, resolution: null,
      import_batch_id: 'batch', row_number: 2, normalized_payload: { first_name: 'Test', contract_offer_id: OFFER_A, notice_period: '30' } }
    const data = new FormData()
    data.set('importRowId', 'row')
    await expect(createCustomerFromImportRowAction(data)).rejects.toThrow('kan inte tolkas säkert')
    expect(io.onboard).not.toHaveBeenCalled()
  })

  it('company B imports with its own offer and never with company A\'s', async () => {
    io.companyId = B
    await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid;override_reason', '14 dagar;Överenskommet', OFFER_B))
    expect(contractSent()).toMatchObject({ company_id: B, contract: { contract_offer_id: OFFER_B, notice_days: 14 } })
    io.onboard.mockClear()
    const foreign = await commitCustomerImportAction(initialCustomerImportActionState, form('Uppsägningstid', '14 dagar', OFFER_A))
    expect(foreign.createdRows).toBe(0)
    expect(io.onboard).not.toHaveBeenCalled()
  })
})
