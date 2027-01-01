// Fallen ur historiken som paket V rättar: PROD-86, 87, 110, 207, 296, 303, 304, 305, PROD-11 (hälsan) och ONB-14.
import { deflateRawSync } from 'node:zlib'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof import('./fixtures/postgrest-memory').memoryDatabase> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { memoryClient, memoryDatabase } = await import('./fixtures/postgrest-memory')
  db.current = memoryDatabase()
  return { supabaseService: memoryClient(db.current) }
})
vi.mock('@/lib/supabase/server', async () => ({ createSupabaseServerClient: async () => (await import('@/lib/supabase/service')).supabaseService }))
vi.mock('@/app/admin/platform/white-labels/actions', () => ({ assignCompanyToWhiteLabelAction: async () => {} }))
const saved = vi.hoisted(() => ({ input: null as Record<string, unknown> | null }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: async () => ({ userId: 'admin', email: null }), requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/ediel/productionApprovalRetry', () => ({ retryProductionApprovalAfterSave: () => {} }))
vi.mock('@/lib/tenant/companyLegalProfile', () => ({
  updateCompanyAndRebuildLegalProfile: async (input: { values: Record<string, unknown> }) => { saved.input = input.values; return { missing_field_details: [] } },
  reviewCompanyLegalProfile: async () => ({}),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/app/admin/ediel/readiness/NewBusinessSection', () => ({ default: () => null }))
vi.mock('@/app/admin/ediel/readiness/actions', () => ({ runEdielClockHealthCheckAction: async () => {}, saveAgtReadinessAction: async () => {} }))
vi.mock('@/lib/tenant/edielPortalStatus', () => ({ readNewBusinessOverview: async () => null, readTestCompanies: async () => [] }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${decodeURIComponent(url.replace(/\+/g, ' '))}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
  useRouter: () => ({}), usePathname: () => '', useSearchParams: () => new URLSearchParams(),
}))

import { listCustomersPage } from '@/lib/customers/getCustomers'
import { decodeEdielTestDataText, parseEdielTgtUploadedTestDataFile } from '@/lib/ediel/testing/tgtTestDataFileImport'
import { parseEdielPortalTestDataText } from '@/lib/ediel/testing/tgtTestDataStore'
import { settingsRuleVersions } from '@/lib/ediel/settingsRuleVersions'
import { evaluateMeteringCompletenessForMonth } from '@/lib/metering/validation'
import { stockholmMonthBounds } from '@/lib/time/stockholm'
import { getOpsHealth } from '@/lib/ops/health'
import type { EdielMessageRuleRow } from '@/lib/ediel/types'

const id = (group: number, index: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`
const COMPANY = id(1, 1), OTHER = id(1, 2)

beforeEach(() => { db.current.tables = {}; db.current.errors = {}; db.current.rpc = {}; db.current.requests = [] })

describe('PROD-110: organisationsnummer', () => {
  const save = async (org_number: string) => {
    saved.input = null
    db.current.tables.companies = [{ id: COMPANY, customer_number_prefix: null }]
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { saveCompanyProfileAction } = await import('@/app/admin/companies/[id]/company-profile-actions')
    const form = new FormData()
    for (const [key, value] of Object.entries({ company_id: COMPANY, name: 'Provbolaget', org_number })) form.set(key, value)
    return saveCompanyProfileAction(form).then(() => '', (error: Error) => error.message)
  }
  it('stoppar text utan siffror i stället för att radera numret', async () => {
    expect(await save('abc')).toContain('Organisationsnumret är ogiltigt')
    expect(saved.input).toBeNull()
  })
  it('sparar ett giltigt nummer och ett tomt fält', async () => {
    expect(await save('5560360793')).toContain('success')
    expect(saved.input?.org_number).toBe('556036-0793')
    expect(await save(' ')).toContain('success')
    expect(saved.input?.org_number).toBeNull()
  })
})

describe('PROD-303: testdata med en kolumn per testobjekt', () => {
  const read = (rawText: string) => parseEdielPortalTestDataText({ suite: 'PRODAT', roleCode: 'electricity_supplier' as never, testCaseCode: '3.1', rawText })
  const values = (rawText: string, code: string) => {
    const group = read(rawText).groups[0]
    const field = group.fields.find((item) => item.fieldCode === code)
    return group.columns.map((column) => field?.values[column.name] ?? null)
  }
  it('läser alla tre objekten och lämnar en tom cell tom', () => {
    const text = '209\tAnläggnings-id\tANL-A\tANL-B\tANL-C\n233\tMätarnummer\tM-A\t\tM-C'
    expect(values(text, '209')).toEqual(['ANL-A', 'ANL-B', 'ANL-C'])
    expect(values(text, '233')).toEqual(['M-A', null, 'M-C'])
  })
  it('ett värde per rad ger fortfarande ett objekt per testkund', () => {
    const text = 'Testkund A\n209\tAnläggnings-id\tANL-A\nTestkund B\n209\tAnläggnings-id\tANL-B'
    expect(values(text, '209')).toEqual(['ANL-A', 'ANL-B'])
    expect(values('209\tAnläggnings-id\tANL-A\n233\tMätarnummer\tM-A', '209')).toEqual(['ANL-A'])
  })
})

function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const [name, body] of Object.entries(files)) {
    const data = deflateRawSync(Buffer.from(body))
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(Buffer.byteLength(body), 22); local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(Buffer.byteLength(body), 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42)
    parts.push(local, Buffer.from(name), data); central.push(entry, Buffer.from(name)); offset += 30 + name.length + data.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}
const sheet = (cells: string, extra: Record<string, string> = {}) => parseEdielTgtUploadedTestDataFile({ fileName: 'test.xlsx', bytes: Uint8Array.from(zip({
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1">${cells}</row></sheetData></worksheet>`,
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="165" formatCode="0.00&quot; dygn&quot;"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
  ...extra,
})).buffer }).text

describe('PROD-304: datum från Excel', () => {
  it('läser sista Excel-kolumnen och avvisar kolumner utanför kalkylbladet', () => {
    expect(sheet('<c r="XFD1"><v>12</v></c>')).toContain('12')
    expect(() => sheet('<c r="XFE1"><v>12</v></c>')).toThrow('A–XFD')
    expect(() => sheet('<c r="XFD1"><v>12</v></c><c><v>13</v></c>')).toThrow('A–XFD')
  })
  it('visar datum som ÅÅÅÅ-MM-DD och rör inte vanliga tal', () => {
    expect(sheet('<c r="A1" s="1"><v>46143</v></c><c r="B1" s="2"><v>46143</v></c><c r="C1" s="0"><v>46143</v></c><c r="D1" s="3"><v>46143</v></c><c r="E1"><v>12000</v></c>'))
      .toContain('2026-05-01\t2026-05-01\t46143\t46143\t12000')
  })
  it('följer arbetsbokens 1904-kalender', () => {
    expect(sheet('<c r="A1" s="1"><v>44681</v></c><c r="B1"><v>1</v></c>', { 'xl/workbook.xml': '<workbook><workbookPr date1904="1"/></workbook>' })).toContain('2026-05-01\t1')
  })
})

describe('PROD-305: svenska tecken i testfilen', () => {
  it('läser både UTF-8 och Windows-1252 rätt', () => {
    expect(decodeEdielTestDataText(Buffer.from('Räksmörgås', 'utf8'))).toBe('Räksmörgås')
    expect(decodeEdielTestDataText(Buffer.from('Räksmörgås', 'latin1'))).toBe('Räksmörgås')
  })
  it('avvisar text som inte går att läsa säkert', () => {
    expect(() => decodeEdielTestDataText(Buffer.from('Räk', 'utf16le'))).toThrow('kunde inte läsas säkert')
  })
})

describe('PROD-296: konkurrerande regler', () => {
  const rule = (key: string, extra: Partial<EdielMessageRuleRow>) => ({
    id: key, message_family: 'APERAK', message_code: 'APERAK', version_code: 'E2SE6A', message_standard: 'edifact', direction: 'both',
    is_active: true, valid_from: null, valid_to: null, ...extra,
  }) as EdielMessageRuleRow
  const count = async (...rows: EdielMessageRuleRow[]) => (await settingsRuleVersions(rows, '2026-12-29'))[0].activeCount
  it('en regel in och en ut är inte en konflikt, och en framtida regel räknas inte', async () => {
    expect(await count(rule('a', { direction: 'inbound' }), rule('b', { direction: 'outbound' }))).toBe(1)
    expect(await count(rule('a', {}), rule('b', { valid_from: '2027-04-01' }))).toBe(1)
  })
  it('två gällande regler åt samma håll är en konflikt', async () => {
    expect(await count(rule('a', { direction: 'outbound' }), rule('b', { direction: 'both' }))).toBe(2)
  })
})

describe('PROD-207: täckning av förbrukning', () => {
  const { start, end } = stockholmMonthBounds('2026-05')
  const check = async (rows: Array<Record<string, unknown>>) => {
    db.current.tables.normalized_metering_values_readable_v1 = rows.map((row, index) => ({
      id: id(3, index), company_id: COMPANY, metering_point_id: id(2, 1), period_start: start, period_end: end, quantity_kwh: 10,
      quality_status: 'final', revision_status: 'current', direction: 'consumption', ...row,
    }))
    db.current.rpc = new Proxy({}, { get: () => () => ({}) })
    return evaluateMeteringCompletenessForMonth({ companyId: COMPANY, billingMonth: '2026-05', meteringPoints: [{ meteringPointId: id(2, 1) }] })
  }
  it('bara inmatade värden gör inte förbrukningen komplett', async () => {
    expect((await check([{ direction: 'production' }])).issues.map((issue) => issue.code)).toEqual(['metering_values_missing'])
    expect((await check([{ direction: 'consumption' }, { direction: 'production' }])).status).toBe('complete')
  })
  it('en lucka i ett register göms inte av ett annat', async () => {
    const half = new Date((Date.parse(start) + Date.parse(end)) / 2).toISOString()
    const codes = async (rows: Array<Record<string, unknown>>) => (await check(rows)).issues.map((issue) => issue.code)
    expect(await codes([{ register_code: '1' }, { register_code: '2', period_end: half }])).toContain('metering_gap')
    // Två hela register och ett mätarbyte har ingen lucka.
    expect(await codes([{ register_code: '1' }, { register_code: '2' }])).not.toContain('metering_gap')
    expect(await codes([{ register_code: '1', period_end: half }, { register_code: '2', period_start: half }])).toEqual([])
  })
  it('dag- och nattregister som turas om är hela tillsammans, men en verklig lucka syns', async () => {
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000)
    const at = (halfDays: number) => new Date(Date.parse(start) + halfDays * 43_200_000).toISOString()
    const turns = Array.from({ length: days * 2 }, (_, index) => ({ register_code: index % 2 ? 'natt' : 'dag', period_start: at(index), period_end: at(index + 1) }))
    expect((await check(turns)).issues).toEqual([])
    expect((await check(turns.filter((_, index) => index !== 5))).issues.map((issue) => issue.code)).toContain('metering_gap')
    // Två register som båda mäter dygnet runt: natten den tredje dagen saknas i det ena.
    const both = turns.flatMap((row) => [{ ...row, register_code: '1' }, { ...row, register_code: '2' }])
    expect((await check(both)).issues.map((issue) => issue.code)).not.toContain('metering_gap')
    expect((await check(both.filter((_, index) => index !== 11))).issues.map((issue) => issue.code)).toContain('metering_gap')
  })
})

describe('PROD-87: kundsökning på anläggning och mätpunkt', () => {
  const customer = (index: number, extra = {}) => ({ id: id(8, index), company_id: COMPANY, status: 'active', customer_type: 'private', full_name: `Kund ${index}`, source: 'manual', is_test_data: false, created_at: '2026-01-01', ...extra })
  const search = async (query: string) => (await listCustomersPage({ companyId: COMPANY, query })).rows.map((row) => row.id)
  beforeEach(() => {
    db.current.tables.customers = [customer(1), customer(2), customer(3, { company_id: OTHER })]
    db.current.tables.customer_sites = [1, 2, 3].map((n) => ({ id: id(9, n), customer_id: id(8, n), company_id: n === 3 ? OTHER : COMPANY, facility_id: `73599910000000000${n}`, street: 'Provgatan 1', status: 'active' }))
    db.current.tables.metering_points = [1, 2, 3].map((n) => ({ id: id(10, n), site_id: id(9, n), company_id: n === 3 ? OTHER : COMPANY, meter_point_id: `73599920000000000${n}`, status: 'active' }))
  })
  it('hittar kunden, men aldrig ett annat bolags kund', async () => {
    expect(await search('735999100000000001')).toEqual([id(8, 1)])
    expect(await search('735999200000000002')).toEqual([id(8, 2)])
    expect(await search('735999100000000003')).toEqual([])
    expect(await search('735999100000000009')).toEqual([])
  })
})

it('PROD-142: hälsan visar webbmeddelanden där leveransen är oklar, och ett läsfel blir aldrig grönt', async () => {
  const read = async () => (await getOpsHealth()).rows.find((row) => row.check_key === 'queue:webhook_delivery_uncertain')
  db.current.tables.webhook_deliveries = [{ id: id(13, 1), status: 'delivery_uncertain' }, { id: id(13, 2), status: 'sent' }]
  expect(await read()).toMatchObject({ status: 'warning', issue_count: 1 })
  db.current.tables.webhook_deliveries = [{ id: id(13, 2), status: 'sent' }]
  expect(await read()).toMatchObject({ status: 'ok', issue_count: 0 })
  db.current.errors.webhook_deliveries = { code: '42501', message: 'permission denied' }
  expect(await read()).toMatchObject({ status: 'blocking' })
})

it('PROD-309: läsrollen ser plattformens bolag men får inte ändra', async () => {
  const { listWhiteLabelPlatformIdsForUser, userCanManageActorTestingForCompany } = await import('@/lib/ediel/actorTesting')
  const member = (n: number, membership_role: string, status = 'active') => ({ id: id(14, n), user_id: id(15, n), white_label_platform_id: id(16, 1), membership_role, status })
  db.current.tables.white_label_platform_memberships = [member(1, 'viewer'), member(2, 'admin'), member(3, 'viewer', 'disabled')]
  db.current.tables.companies = [{ id: COMPANY, white_label_platform_id: id(16, 1) }]
  expect(await listWhiteLabelPlatformIdsForUser(id(15, 1))).toEqual([id(16, 1)])
  expect(await listWhiteLabelPlatformIdsForUser(id(15, 3))).toEqual([])
  expect(await userCanManageActorTestingForCompany(id(15, 1), COMPANY, false)).toBe(false)
  expect(await userCanManageActorTestingForCompany(id(15, 2), COMPANY, false)).toBe(true)
})

it('PROD-145: ett mottaget svar visas som mottaget för kunden', async () => {
  const { portalInfoRequestStatusLabel } = await import('@/lib/customer-portal/labels')
  expect(portalInfoRequestStatusLabel('received')).toBe('Mottaget')
  expect(portalInfoRequestStatusLabel('okänt')).toBe('Under handläggning')
})

it('PROD-269: varje formulär skickar plattformen som visades', async () => {
  vi.stubGlobal('React', await import('react'))
  db.current.tables.white_label_platforms = [{ id: id(16, 1), name: 'Plattform', slug: 'p', status: 'active', support_email: null, created_at: '2026-01-01' }]
  db.current.tables.companies = [{ id: COMPANY, name: 'Kopplat', white_label_platform_id: id(16, 1), status: 'active' }, { id: OTHER, name: 'Fritt', white_label_platform_id: null, status: 'active' }]
  const { default: Page } = await import('@/app/admin/platform/white-labels/page')
  const html = renderToStaticMarkup(await Page())
  expect(html).toContain(`name="expected_white_label_platform_id" value="${id(16, 1)}"`)
  expect(html).toContain('name="expected_white_label_platform_id" value=""')
})

describe('PROD-11: hälsan', () => {
  const read = async () => (await getOpsHealth()).rows.find((row) => row.check_key === 'queue:inbound_manual_review_overdue')
  const job = (n: number, extra = {}) => ({ id: id(11, n), status: 'manual_review', review_resolved_at: null, review_sla_due_at: '2020-01-01T00:00:00Z', ...extra })
  it('räknar bara olösta inkommande jobb med passerad frist', async () => {
    db.current.tables.inbound_processing_jobs = [job(1), job(2, { review_resolved_at: '2020-01-02' }), job(3, { review_sla_due_at: '2999-01-01T00:00:00Z' }), job(4, { status: 'queued' })]
    expect(await read()).toMatchObject({ status: 'warning', issue_count: 1 })
    db.current.tables.inbound_processing_jobs = []
    expect(await read()).toMatchObject({ status: 'ok', issue_count: 0 })
  })
  it('ett läsfel blir aldrig grönt', async () => {
    db.current.errors.inbound_processing_jobs = { code: '42501', message: 'permission denied' }
    expect(await read()).toMatchObject({ status: 'blocking' })
  })
})

it('ONB-14: alla aktiva bolag går att välja, även bolag 1 001', async () => {
  vi.stubGlobal('React', await import('react'))
  const company = (n: number, extra = {}) => ({ id: id(12, n), name: `Bolag ${String(n).padStart(4, '0')}`, status: 'active', lifecycle_status: 'active', is_active: true, archived_at: null, ...extra })
  db.current.tables.companies = [...Array.from({ length: 1001 }, (_, n) => company(n + 1)), company(2000, { is_active: false })]
  const { default: Page } = await import('@/app/admin/ediel/readiness/page')
  const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))
  expect(html).toContain('>Bolag 0201<')
  expect(html).toContain('>Bolag 1001<')
  expect(html).not.toContain('Bolag 2000')
})
