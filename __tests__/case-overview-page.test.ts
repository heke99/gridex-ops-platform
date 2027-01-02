// Sidan Ärenden och kundkortets lista: vad som efterfrågas av databasen för varje roll, och vad som visas.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'
const CUSTOMER = '33333333-3333-4333-8333-333333333333', USER = '44444444-4444-4444-8444-444444444444', ID = '55555555-5555-4555-8555-555555555555'
type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  admin: { userId: '', permissions: [] as string[], roles: [] as string[], companyId: null as string | null, isPlatformAdmin: false },
  guard: vi.fn(), rpc: vi.fn(), protected: vi.fn(), tables: {} as Record<string, Array<Record<string, unknown>>>, decisions: vi.fn(), imports: [] as unknown[],
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async (key: string) => { io.guard(key); return io.admin },
  isPlatformAdminContext: (admin: { isPlatformAdmin?: boolean }) => admin.isPlatformAdmin === true,
}))
vi.mock('@/lib/tenant/scope', async importOriginal => ({
  ...await importOriginal<object>(), listPlatformCompanies: async () => [{ id: '11111111-1111-4111-8111-111111111111', name: 'Bolag A' }],
}))
vi.mock('@/lib/customers/protectedIdentity', async importOriginal => ({ ...await importOriginal<object>(), protectedCustomerIds: io.protected }))
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ EDIEL_PROCESS_PROJECTION_LIMIT: 100, readEdielProcessNextActions: io.decisions }))
const client = vi.hoisted(() => () => ({
  // Listan över bolag med mejlärenden är tom här. Alla andra anrop gäller ärendelistan.
  rpc: (name: string, args: Record<string, unknown>) => name === 'gridex_metering_mail_case_companies_v1' ? Promise.resolve({ data: [], error: null })
    : name === 'gridex_read_staff_e66_import_progress_v1' ? Promise.resolve({ data: io.imports, error: null }) : io.rpc(name, args),
  from: (table: string) => {
    let rows = io.tables[table] ?? []
    const query = {
      select: () => query, order: () => query, limit: () => query, is: () => query, not: () => query,
      eq: (column: string, value: unknown) => { rows = rows.filter(row => row[column] === value); return query },
      in: (column: string, values: unknown[]) => { rows = rows.filter(row => values.includes(row[column])); return query },
      range: (from: number, to: number) => { rows = rows.slice(from, to + 1); return query },
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null, count: rows.length }).then(done),
    }
    return query
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => client() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: client() }))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => React.createElement('a', { href, ...rest }, children) }))

import CasesPage from '@/app/admin/arenden/page'
import CustomerMeteringDays from '@/components/admin/cases/CustomerMeteringDays'
import CustomerCases from '@/components/admin/cases/CustomerCases'
import { CASE_SOURCES, type CaseSourceRow } from '@/lib/cases/caseSources'
import { ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'

const row = (more: Row = {}): Row => ({
  source: 'grid_owner_data_requests', id: ID, company_id: A, bolag: 'Bolag A', customer_id: CUSTOMER, customer_name: 'Anna Prov', customer_number: 'A-1',
  type: 'matvarden', tab: 'atgard', kind: 'meter_values', party: 'grid_owner', title: null, status: 'failed', grid_owner_id: B,
  updated_at: '2026-12-02T10:00:00Z', due_at: null, resolved_at: null, resolved_by: null, last_editor: null, recorded: false, message: null, extra: null, ...more,
})
const answer = (rows: Row[], counts: Row = {}) => ({ data: { rows, counts: { atgard: 0, pagar: 0, vantar: 0, arkiv: 0, ...counts }, gridOwners: [B], companyId: A }, error: null })
const page = async (query: Record<string, string> = {}) => renderToStaticMarkup(await CasesPage({ searchParams: Promise.resolve(query) }))
const asked = (call = 0) => io.rpc.mock.calls[call][1]
const signIn = (role: string, company: string | null = A) => {
  io.admin = { userId: USER, permissions: ROLE_PERMISSION_PROFILES[role].permissions, roles: [role], companyId: company, isPlatformAdmin: role === 'super_admin' }
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.clearAllMocks()
  signIn('company_admin')
  io.rpc.mockResolvedValue(answer([row()], { atgard: 1 }))
  io.protected.mockResolvedValue(new Set())
  io.decisions.mockResolvedValue(new Map())
  io.tables = { grid_owners: [{ id: B, name: 'Provnät' }] }
  io.imports = []
})

describe('roller', () => {
  it('låser bolagets personal till det egna bolaget, vad adressen än säger', async () => {
    const html = await page({ bolag: B })
    expect(io.guard).toHaveBeenCalledWith('cases.overview')
    expect(asked().p_company_id).toBe(A)
    expect(html).not.toContain('name="bolag"')
    expect(html).not.toContain('Teknisk information')
    expect(html).not.toContain('/admin/platform/work-queue')
  })
  it('ger superadmin alla bolag eller det valda, med hopfällda tekniska uppgifter', async () => {
    signIn('super_admin', A)
    io.rpc.mockResolvedValue(answer([row({ message: 'E73 nekad' })], { atgard: 1 }))
    const html = await page()
    expect(asked().p_company_id).toBeNull()
    expect(html).toContain('name="bolag"')
    expect(html).toMatch(/<details[^>]*><summary[^>]*>Teknisk information/)
    expect(html).toContain('E73 nekad')
    await page({ bolag: B })
    expect(io.rpc.mock.calls.at(-1)![1].p_company_id).toBe(B)
  })
  it('läser bara källor som rollen får öppna på deras egna sidor', async () => {
    signIn('operations_agent')
    await page()
    expect(asked().p_sources).not.toContain('customer_cases')
    signIn('pricing_manager')
    await page()
    expect(io.rpc.mock.calls.at(-1)![1].p_sources).toEqual(['customer_info_requests'])
    signIn('customer_service_agent')
    await page()
    expect(io.rpc.mock.calls.at(-1)![1].p_sources).toEqual(expect.arrayContaining(['customer_cases', 'customer_operation_tasks', 'customer_info_requests']))
  })
  it('visar ett fel i stället för ett annat bolags rad', async () => {
    io.rpc.mockResolvedValue(answer([row({ company_id: B, customer_name: 'Bo Annan' })], { atgard: 1 }))
    const html = await page()
    expect(html).toContain('Ärendena kunde inte läsas')
    expect(html).not.toContain('Bo Annan')
  })
  it('söker inte fram en skyddad kund', async () => {
    io.protected.mockResolvedValue(new Set([CUSTOMER]))
    await page({ sok: 'Anna' })
    expect(io.protected).toHaveBeenCalledWith(A)
    expect(asked().p_filter.protectedIds).toEqual([CUSTOMER])
  })
})

describe('filter, flikar och sidor', () => {
  it('skickar filtret från adressen till databasen och behåller det i länkarna', async () => {
    io.rpc.mockResolvedValue(answer([], { atgard: 3, vantar: 1201 }))
    const html = await page({ flik: 'vantar', typ: 'matvarden', sok: 'Anna', natagare: B, fran: '2026-12-01', till: '2026-12-31', sida: '2' })
    expect(asked()).toMatchObject({ p_filter: { tab: 'vantar', type: 'matvarden', search: 'Anna', gridOwnerId: B, from: '2026-12-01', to: '2026-12-31' }, p_limit: 50, p_offset: 50 })
    expect(html).toContain('Väntar på svar (1201)')
    expect(html).toContain('Sida 2 av 25')
    expect(html).toContain('typ=matvarden&amp;sok=Anna')
    expect(html).toContain('sida=3')
  })
  it('tar inte med ogiltiga värden och går till sista sidan när sidan inte finns', async () => {
    io.rpc.mockResolvedValue(answer([], { atgard: 60 }))
    const html = await page({ flik: 'x', typ: 'y', natagare: 'z', fran: '2026-02-31', sida: '99' })
    expect(asked().p_filter).toMatchObject({ tab: 'atgard', type: null, gridOwnerId: null, from: null })
    expect(asked(2).p_offset).toBe(50)
    expect(html).toContain('Sida 2 av 2')
  })
  it('länkar till de gamla arbetsvyerna som rollen får öppna', async () => {
    const html = await page()
    for (const href of ['/admin/work-queue', '/admin/customer-cases', '/admin/customer-info-requests', '/admin/facility-requests']) expect(html).toContain(`href="${href}"`)
    signIn('operations_agent')
    expect(await page()).not.toContain('href="/admin/customer-cases"')
  })
})

describe('raden', () => {
  it('säger vad det gäller, läget, nästa steg, vem och länkar till ärendet', async () => {
    const html = await page()
    for (const text of ['Begäran av mätvärden', 'Anna Prov · A-1', 'Provnät', 'Misslyckad', 'Nästa steg: Begär mätvärdena igen.', 'Görs av: Handläggare', `/admin/operations/grid-owner-requests/${ID}`]) expect(html).toContain(text)
    io.rpc.mockResolvedValue(answer([row({ status: 'sent', tab: 'vantar' })], { vantar: 1 }))
    expect(await page({ flik: 'vantar' })).toContain('Görs av: Nätägaren')
  })
  it.each(['Oklar förbrukningsanläggning i Z04D', 'Nekande CONTRL efter ny sändning', 'final_invoice_pending', 'Route saknas för tenant'])('visar inte "%s" för bolagets personal', async title => {
    io.rpc.mockResolvedValue(answer([row({ source: 'customer_operation_tasks', kind: 'ediel_production_reference', title, status: 'waiting_for_z02' })], { atgard: 1 }))
    expect(await page()).not.toMatch(/Z0\d|CONTRL|tenant|_pending|[Rr]oute|waiting_for/)
  })
  it('skriver tid och person i arkivet, och säger när de saknas', async () => {
    io.tables.user_profiles = [{ id: USER, full_name: 'Hanna Handläggare', email: 'h@prov.invalid' }]
    io.tables.company_memberships = [{ id: 'm', company_id: A, user_id: USER }]
    const archived = { tab: 'arkiv', status: 'received' }
    io.rpc.mockResolvedValue(answer([
      row({ ...archived, resolved_at: '2026-12-03T10:00:00Z', resolved_by: USER, recorded: true }), row({ ...archived, id: CUSTOMER }),
      row({ ...archived, id: B, resolved_at: '2026-12-04T10:00:00Z', recorded: true, last_editor: USER }),
    ], { arkiv: 3 }))
    const html = await page({ flik: 'arkiv' })
    expect(html).toContain('Löst: 2026-12-03 11:00. Av: Hanna Handläggare')
    expect(html).toContain('Löst: tid saknas. Av: Inte sparat vem')
    expect(html).toContain('Av: Systemet. Senast hanterat av Hanna Handläggare')
  })
  it('lämnar inte ut namnet på någon utanför bolaget', async () => {
    io.tables.user_profiles = [{ id: USER, full_name: 'Extern Person', email: null }]
    io.tables.company_memberships = [{ id: 'm', company_id: B, user_id: USER }]
    io.rpc.mockResolvedValue(answer([row({ tab: 'arkiv', resolved_by: USER, recorded: true })], { arkiv: 1 }))
    const html = await page({ flik: 'arkiv' })
    expect(html).not.toContain('Extern Person')
    expect(html).toContain('Av: Gridex')
  })
})

describe('ärendekällor', () => {
  const source: CaseSourceRow = { id: 'mejl-1', type: 'matvarden', customerId: CUSTOMER, companyId: A, gridOwnerId: null, title: 'Mejl till nätägaren', tab: 'vantar',
    status: 'Väntar på svar', step: 'Nätägaren ska svara på mejlet.', who: 'Nätägaren', reason: 'E73 nekad', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z', resolvedAt: null, href: '/admin/messages' }
  const register = async (read: () => Promise<CaseSourceRow[]>, work: () => Promise<void>) => {
    CASE_SOURCES.push({ key: 'prov', label: 'provkällan', allowed: () => true, read })
    try { await work() } finally { CASE_SOURCES.pop() }
  }
  it('en registrerad källa räknas och visas som övriga ärenden, men bara för rätt bolag', async () => {
    await register(async () => [source, { ...source, id: 'mejl-2', companyId: B }], async () => {
      io.rpc.mockImplementation(async (_name, args) => answer(args.p_extra.map((extra: Row) => row({ source: extra.source, id: extra.id, tab: 'vantar', title: extra.title, extra })), { vantar: 1 }))
      const html = await page({ flik: 'vantar' })
      expect(asked().p_extra).toMatchObject([{ id: 'mejl-1', source: 'prov', detail: 'E73 nekad', reason: null }])
      for (const text of ['Mejl till nätägaren', 'Nätägaren ska svara på mejlet.', 'Görs av: Nätägaren', 'href="/admin/messages"']) expect(html).toContain(text)
      expect(html).not.toContain('E73')
    })
  })
  it('begäran av mätvärden via mejl visas en gång, med vad som ska göras och vem som löste', async () => {
    io.tables.metering_request_cases = [{ id: ID, company_id: A, customer_id: CUSTOMER, customer_site_id: null, grid_owner_id: B, data_request_id: 'req', information_request_id: 'info',
      status: 'behover_atgard', step: 'nekat', reason_text: 'E73 nekad', action_text: 'Rätta anläggningen och begär igen.', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z', resolved_at: null, resolved_by: USER },
      { id: 'annan', company_id: B, customer_id: CUSTOMER, status: 'pagar', step: 'begart' }]
    io.rpc.mockImplementation(async (_name, args) => answer(args.p_extra.map((extra: Row) => row({ source: extra.source, id: extra.id, title: extra.title, status: extra.status, extra })), { atgard: 1 }))
    const html = await page()
    expect(asked().p_extra).toMatchObject([{ id: ID, companyId: A, resolvedBy: USER, replaces: ['grid_owner_data_requests:req', 'grid_owner_information_requests:info'] }])
    for (const text of ['Begäran av mätvärden', 'Nekat', 'Rätta anläggningen och begär igen.', `?tab=billing-metering#arende-${ID}`]) expect(html).toContain(text)
    expect(html).not.toContain('E73')
  })
  it('säger att listan är ofullständig när en källa inte går att läsa', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await register(async () => { throw new Error('nere') }, async () => {
      const html = await page()
      expect(html).toContain('Det här kunde inte läsas: provkällan.')
      expect(html).toContain('Begäran av mätvärden')
    })
  })
  it('en skickad begäran utan processbeslut flyttas till Behöver åtgärd med en läsning för hela bolaget', async () => {
    io.admin.permissions = [...io.admin.permissions, 'communication.read']
    io.tables.customer_info_requests = ['a', 'b', 'c'].map(id => ({ id, company_id: A, customer_id: CUSTOMER, grid_owner_id: null, status: 'waiting_for_z02', ediel_message_id: `m-${id}`, created_at: 'x', updated_at: 'x' }))
    io.decisions.mockImplementation(async ({ environment }) => new Map(environment === 'production' ? [['m-a', { cause: 'business_response_pending', responsibility: 'counterparty', blockers: [], summary: '' }]] : []))
    await page()
    expect(asked().p_extra.map((extra: Row) => [extra.replaces, extra.tab])).toEqual([[['customer_info_requests:b'], 'atgard'], [['customer_info_requests:c'], 'atgard']])
    expect(io.decisions).toHaveBeenCalledTimes(2)
  })
})

describe('fler källor', () => {
  const echo = () => io.rpc.mockImplementation(async (_name, args) => answer(args.p_extra.map((extra: Row) => row({ source: extra.source, id: extra.id, title: extra.title, kind: extra.kind, tab: extra.tab, status: extra.status, extra })), { atgard: 1 }))
  it('mätvärden som läses in visas i stället för begäran, och säger till när inläsningen avbröts', async () => {
    io.imports = [{ company_id: A, request_id: ID, customer_id: CUSTOMER, customer_label: 'Anna', started_at: '2026-12-01T00:00:00Z', environment: 'production', retry_required: true }]
    echo()
    const html = await page()
    expect(asked().p_extra).toMatchObject([{ tab: 'atgard', replaces: [`grid_owner_data_requests:${ID}`] }])
    for (const text of ['Inläsning av mätvärden', 'Inläsningen avbröts', `/admin/operations/grid-owner-requests/${ID}`]) expect(html).toContain(text)
  })
  it('säger vad som inte ingår', async () => {
    expect(await page()).toContain('inkommande meddelanden som Gridex granskar')
    signIn('super_admin', null)
    expect(await page()).not.toContain('inkommande meddelanden som Gridex granskar')
  })
  it('bolagets roll frågar aldrig efter inkommande meddelanden, och ett sådant utan bolag godtas bara för superadmin', async () => {
    const inbound = row({ source: 'ediel_inbound_cases', company_id: null, bolag: null, customer_id: null, customer_name: null, customer_number: null, kind: 'supplier_switch_confirmation', type: 'byte', status: 'pending_review', ref: B })
    io.rpc.mockResolvedValue(answer([inbound], { atgard: 1 }))
    expect(await page()).toContain('Ärendena kunde inte läsas')
    expect(asked().p_sources).not.toContain('ediel_inbound_cases')
    signIn('super_admin', null)
    const html = await page()
    for (const text of ['Inkommande meddelande: leverantörsbyte', 'Inget bolag kopplat', 'Granska meddelandet', `/admin/ediel/messages/${B}`]) expect(html).toContain(text)
  })
})

describe('arkivet läses för sig', () => {
  it('hämtar inga lösta rader på de andra flikarna, men visar antalet', async () => {
    io.rpc.mockImplementation(async (_name, args) => args.p_filter.part === 'arkiv' ? answer([], { arkiv: 1201 }) : answer([row()], { atgard: 1 }))
    const html = await page()
    expect(io.rpc.mock.calls.map(([, args]) => [args.p_filter.part, args.p_limit]).sort()).toEqual([['arkiv', 0], ['oppna', 50]])
    for (const text of ['Behöver åtgärd (1)', 'Arkiv (lösta) (1201)']) expect(html).toContain(text)
  })
  it('säger till när antalet lösta inte gick att räkna, och visar de öppna ändå', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    io.rpc.mockImplementation(async (_name, args) => args.p_filter.part === 'arkiv' ? { data: null, error: { message: 'nere' } } : answer([row()], { atgard: 1 }))
    const html = await page()
    for (const text of ['kunde inte läsas: antalet lösta ärenden', 'Begäran av mätvärden', 'Behöver åtgärd (1)']) expect(html).toContain(text)
    expect(html).not.toContain('Arkiv (lösta) (')
  })
})

describe('exakt kund i adressen', () => {
  it('skickar kundens id till databasen och behåller valet i flikar och filter', async () => {
    const html = await page({ kund: CUSTOMER })
    expect(asked().p_customer_id).toBe(CUSTOMER)
    for (const text of ['Visar bara Anna Prov', `flik=arkiv&amp;kund=${CUSTOMER}`, `name="kund" value="${CUSTOMER}"`]) expect(html).toContain(text)
    await page({ kund: 'K-101' })
    expect(io.rpc.mock.calls.at(-1)![1].p_customer_id).toBeNull()
  })
})

describe('fel och bolagsärenden', () => {
  it('visar övriga ärenden och namnger tabellen som inte går att läsa', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    io.rpc.mockImplementation(async (_name, args) => args.p_sources.includes('customer_info_requests') ? { data: null, error: { message: 'nere' } } : answer([row()], { atgard: 1 }))
    const html = await page()
    expect(html).toContain('Det här kunde inte läsas: uppgiftsbegäran.')
    expect(html).toContain('Begäran av mätvärden')
    expect(io.rpc.mock.calls.at(-1)![1].p_sources).toEqual(expect.arrayContaining(['customer_operation_tasks', 'customer_cases']))
  })
  it('säger att inget kunde läsas när alla källor är nere, i stället för en tom lista', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    io.rpc.mockResolvedValue({ data: null, error: { message: 'nere' } })
    const html = await page()
    expect(html).toContain('Ärendena kunde inte läsas')
    expect(html).not.toContain('Inga ärenden här')
  })
  it.each(['ediel_outbox_unsent', 'brp_daily_review'])('visar bolagets ärende utan kund: %s', async kind => {
    io.rpc.mockResolvedValue(answer([row({ source: 'customer_operation_tasks', kind, status: 'open', type: 'ovrigt', customer_id: null, customer_name: null, customer_number: null, grid_owner_id: null })], { atgard: 1 }))
    const html = await page()
    for (const text of ['Gäller bolaget, ingen kund', `/admin/operations/tasks?taskId=${ID}`]) expect(html).toContain(text)
    expect(html).not.toContain(kind)
  })
})

describe('läge, skäl och nästa steg i vanliga ord', () => {
  const show = async (more: Row) => { io.rpc.mockResolvedValue(answer([row(more)], { atgard: 1 })); return page() }
  const denied = { source: 'supplier_switch_requests', type: 'byte', kind: 'switch', status: 'rejected', message: 'APERAK avvisade Ediel-meddelandet.' }
  const reply = (body: string, more: Row = {}) => {
    io.tables.supplier_switch_requests = [{ id: ID, company_id: A, outbound_z03_message_id: 'ut' }]
    io.tables.ediel_messages = [{ id: 'ut', company_id: A, related_message_id: 'in', ack_outcome: 'negative', message_family: 'PRODAT', direction: 'outbound', raw_payload: null },
      { id: 'in', company_id: A, related_message_id: null, ack_outcome: null, message_family: 'APERAK', direction: 'inbound', raw_payload: `UNH+1+APERAK:D:96A:UN:EDIEL1'${body}UNT+9+1'`, ...more }]
  }
  it.each(['rejected', 'failed'])('ett nekat byte (%s) säger vem som nekade, varför och vad som ska göras', async status => {
    reply("ERC+40::260'FTX+AAO++105::260+X'")
    const html = await show({ ...denied, status })
    for (const text of ['Nätägaren nekade', 'Skäl: Nätägaren känner inte igen anläggningen.', 'Nästa steg: Kontrollera anläggningsnumret och nätägaren på kundkortet.']) expect(html).toContain(text)
    for (const text of ['Avvisad', 'APERAK', 'ta ställning']) expect(html).not.toContain(text)
  })
  it.each(['Kunden har redan ett byte', 'PRODAT', 'Fel kundnamn Anna Exempel'])('är försiktig med fri text utan känd kod, %s', async text => {
    reply(`ERC+40::260'FTX+AAO+++${text}'`)
    const html = await show(denied)
    expect(html).not.toContain(text)
    expect(html).toContain('Kontakta nätägaren')
    expect(html).not.toContain('anmäl bytet igen')
  })
  it('läser nätägarens val av skiljetecken och visar kund-id utan värde även på bytesraden', async () => {
    reply('', { raw_payload: 'UNA*;.? !UNH;1;APERAK*D*96A*UN*E2SE6A!BGM;;;34!ERC;42**260!FTX;AAO;;227**260;Felaktigt kund-id 5560000009!UNT;5;1!' })
    const html = await show(denied)
    expect(html).toContain('Skäl: Kund-id är felaktigt.')
    expect(html).toContain('personnummer eller organisationsnummer på kundkortet')
    expect(html).not.toMatch(/5560000009|BGM|PRODAT|APERAK|ERC/)
  })
  it('hittar inte på ett skäl: två fel, tekniskt svar, eller ett annat bolags svar', async () => {
    reply("ERC+40::260'FTX+AAO++105::260+X'ERC+42::260'FTX+AAO++209::260+Y'")
    expect(await show(denied)).not.toContain('Skäl:')
    reply("ERC+40::260'FTX+AAO++999::260+Kund-id 5560000009'")
    expect(await show(denied)).not.toContain('5560000009')
    reply("ERC+40::260'FTX+AAO+++Z03 saknas i outbox'")
    expect(await show(denied)).not.toContain('Skäl:')
    reply("ERC+40::260'FTX+AAO++105::260+X'", { company_id: B })
    const html = await show(denied)
    expect(html).not.toContain('Skäl:')
    expect(html).toContain('Nätägaren nekade')
  })
  it('ett byte som stoppades av oss kallas inte nekat av nätägaren', async () => {
    const html = await show({ ...denied, status: 'failed', message: 'Kunden avslutades innan switchen slutfördes.' })
    expect(html).toContain('Skäl: Kunden avslutades innan bytet slutfördes.')
    expect(html).not.toContain('Nätägaren nekade')
  })
  it.each([
    [{ source: 'customer_operation_tasks', type: 'ovrigt', kind: 'route_missing_contact', status: 'open' }, 'Kontrollera hur meddelanden ska skickas till nätägaren.'],
    [{ type: 'matvarden', status: 'failed' }, 'Begär mätvärdena igen.'],
    [{ source: 'customer_operation_tasks', type: 'faktura', kind: 'invoice_lines_mismatch', status: 'open' }, 'Kontrollera raderna och räkna om.'],
    [{ source: 'customer_info_requests', type: 'anlaggning', kind: 'facility_lookup', status: 'negative_aperak' }, 'Rätta uppgiften och skicka begäran igen.'],
    [{ source: 'customer_cases', type: 'kundkontakt', kind: 'support', status: 'open', message: 'Ring kunden om flytten' }, 'Ring kunden om flytten'],
    [{ source: 'customer_operation_tasks', type: 'ovrigt', kind: 'nagot_nytt', status: 'open', message: 'Kontrollera adressen med kunden.' }, 'Kontrollera adressen med kunden.'],
    [{ source: 'customer_operation_tasks', type: 'ovrigt', kind: 'nagot_nytt', status: 'open', message: 'payload_missing' }, 'Öppna ärendet och ta ställning till nästa steg.'],
  ])('nästa steg för %o', async (more, step) => { expect(await show(more)).toContain(`Nästa steg: ${step}`) })
})

describe('ersatt ärende', () => {
  it.each([['supplier_switch_requests', 'Ersatt av ett nytt byte'], ['grid_owner_data_requests', 'Ersatt av ett nytt ärende']])('%s', async (source, text) => {
    io.rpc.mockResolvedValue(answer([row({ source, tab: 'arkiv', status: 'replaced' })], { arkiv: 1 }))
    expect(await page({ flik: 'arkiv' })).toContain(text)
  })
})

describe('mätvärdenas läge på kundkortet', () => {
  const card = async () => renderToStaticMarkup(await CustomerMeteringDays({ companyId: A, customerId: CUSTOMER }))
  const days = (more: Row = {}) => ({ metering_point_id: ID, facility: '735999', month: '2026-11', days: 30, complete_days: 28, kwh: '412.5', month_done: true, ...more })
  it('visar dagar med värden per månad', async () => {
    io.rpc.mockResolvedValue({ data: [days({ month: '2026-12', days: 12, complete_days: 11, kwh: null, month_done: false }), days()], error: null })
    const text = (await card()).replace(/<[^>]+>/g, '').replace(/\s/g, ' ')
    expect(io.rpc).toHaveBeenCalledWith('gridex_customer_metering_days_v1', { p_company_id: A, p_customer_id: CUSTOMER })
    expect(text).toContain('Mätvärden för november: 28 av 30 dagar · 412,5 kWh')
    expect(text).toContain('Mätvärden för december: 11 av 12 dagar hittills')
  })
  it('säger att läget inte kunde läsas i stället för noll dagar', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    io.rpc.mockResolvedValue({ data: null, error: { message: 'nere' } })
    expect(await card()).toContain('Mätvärdenas läge kunde inte läsas')
  })
})

describe('kundkortet', () => {
  const card = async (more: object = {}) => renderToStaticMarkup(await CustomerCases({ companyId: A, customerId: CUSTOMER, actorUserId: USER, isPlatformAdmin: false, permissions: io.admin.permissions, ...more }))
  it('visar pågående och lösta ärenden för bara den kunden', async () => {
    io.rpc.mockImplementation(async (_name, args) => answer(args.p_filter.tab === 'vantar' ? [row({ tab: 'vantar', status: 'sent' })] : [], { vantar: 21, arkiv: 0 }))
    const html = await card()
    expect(io.rpc.mock.calls.map(([, args]) => [args.p_company_id, args.p_customer_id, args.p_filter.tab])).toEqual(['atgard', 'pagar', 'vantar', 'arkiv'].map(tab => [A, CUSTOMER, tab]))
    for (const text of ['Behöver åtgärd (0)', 'Väntar på svar (21)', 'Lösta (0)', `/admin/arenden?flik=vantar&amp;kund=${CUSTOMER}`]) expect(html).toContain(text)
  })
  it('filtrerar kundens ärenden utan att byta bolag eller kund och behåller urvalet i Visa alla', async () => {
    io.rpc.mockResolvedValue(answer([], { vantar: 24 }))
    const html = await card({ query: { bolag: B, kund: B, flik: 'vantar', typ: 'matvarden', fran: '2026-12-01',
      till: '2026-12-31', sok: 'delar', natagare: B } })
    expect(io.rpc).toHaveBeenCalledTimes(1)
    expect(asked()).toMatchObject({ p_company_id: A, p_customer_id: CUSTOMER, p_filter: { tab: 'vantar',
      type: 'matvarden', from: '2026-12-01', to: '2026-12-31', search: 'delar', gridOwnerId: B } })
    for (const name of ['tab', 'flik', 'typ', 'natagare', 'sok', 'fran', 'till']) expect(html).toContain(`name="${name}"`)
    expect(html).toContain(`/admin/arenden?flik=vantar&amp;kund=${CUSTOMER}&amp;typ=matvarden&amp;sok=delar&amp;natagare=${B}&amp;fran=2026-12-01&amp;till=2026-12-31`)
    expect(html).not.toContain('bolag=')
  })
  it('läser bara egna utkast och kräver rätt att läsa fakturaunderlag', async () => {
    const draft = { id: ID, company_id: A, customer_id: CUSTOMER, status: 'draft' }
    io.tables.customer_invoices = [draft, { ...draft, id: A, company_id: B }, { ...draft, id: B, customer_id: B },
      { ...draft, id: USER, status: 'issued' }]
    await card({ permissions: ['customers.read'] })
    expect(asked().p_extra).toEqual([])
    await card({ permissions: ['billing_underlay.read'] })
    expect(asked(4).p_extra).toEqual([expect.objectContaining({ source: 'fakturautkast', id: ID, type: 'faktura' })])
    await page()
    expect(asked(8).p_extra).toEqual([])
    await page({ kund: CUSTOMER })
    expect(asked(10).p_extra).toEqual([expect.objectContaining({ source: 'fakturautkast', id: ID })])
  })
  it('läser inget utan behörighet och visar aldrig en annan kunds rad', async () => {
    expect(await card({ permissions: [] })).toContain('Du har inte behörighet')
    expect(io.rpc).not.toHaveBeenCalled()
    io.rpc.mockResolvedValue(answer([row({ customer_id: B, customer_name: 'Bo Annan' })], { atgard: 1 }))
    expect(await card()).toContain('Ärendena kunde inte läsas')
  })
})

describe('automatiska nej', () => {
  it('går direkt till arkivet med bolag, skäl, beslutsfattare och korrekt leveransläge', async () => {
    const decision = row({ source: 'automatiskt_nej', type: 'automatiskt_nej', tab: 'arkiv', title: 'Anläggningen är okänd för bolaget',
      status: 'done', kind: 'queued', customer_id: null, resolved_at: '2027-01-02T10:00:00Z' })
    io.rpc.mockResolvedValue(answer([decision], { arkiv: 1 }))
    const html = await page({ typ: 'automatiskt_nej', fran: '2027-01-02' })
    expect(asked().p_sources).toContain('automatiskt_nej')
    expect(asked().p_filter).toMatchObject({ type: 'automatiskt_nej', tab: 'arkiv', from: '2027-01-02' })
    expect(html).toContain('Automatiskt nej köat – Anläggningen är okänd för bolaget')
    expect(html).toContain('Systemet')
    expect(html).not.toContain('Automatiskt nej skickat')
    io.rpc.mockResolvedValue(answer([{ ...decision, kind: 'sent' }], { arkiv: 1 }))
    expect(await page({ typ: 'automatiskt_nej' })).toContain('Automatiskt nej skickat')
  })
  it('visar dagens antal för samma urval och skiljer noll från ett läsfel', async () => {
    const { dailyRefusalCount } = await import('@/lib/cases/dailyRefusals')
    const rpc = vi.fn().mockResolvedValueOnce(answer([])).mockRejectedValueOnce(new Error('nere'))
    expect(await dailyRefusalCount({ rpc }, A, '2027-01-02')).toBe(0)
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_company_id: A, p_sources: ['automatiskt_nej'], p_limit: 0,
      p_filter: { type: 'automatiskt_nej', tab: 'arkiv', part: 'arkiv', from: '2027-01-02', to: '2027-01-02' } })
    expect(await dailyRefusalCount({ rpc }, A, '2027-01-02')).toBeNull()
  })
  it('visar varför svaret väntar och länkar enbart när läsaren får se kundkorten', async () => {
    const { CustomerGaps } = await import('@/app/admin/operations/tasks/CustomerGaps')
    const view = { code: 'Z04', customerGaps: { missing: true, pending: true, customerIds: [CUSTOMER],
      imports: [{ id: ID, at: '2027-01-02T00:00:00Z', candidate: USER }] } } as React.ComponentProps<typeof CustomerGaps>['view']
    const show = (showLinks: boolean) => renderToStaticMarkup(React.createElement(CustomerGaps, { view, showLinks }))
    expect(show(true)).toContain(`/admin/customers/${CUSTOMER}`)
    expect(show(true)).toContain(`/admin/customers/${USER}`)
    expect(show(false)).toContain('personnummer eller organisationsnummer')
    expect(show(false)).toContain('Inlästa uppgifter')
    expect(show(false)).not.toContain('/admin/customers/')
    view.code = 'Z10'
    expect(show(true)).toBe('')
  })
})

if (process.env.GRIDEX_MOBILE_CHECK === '1') it('375 px och tangentbord', async () => {
  const { mobileCheck } = await import('./helpers/mobileCheck')
  await mobileCheck(await page())
}, 60_000)

describe('Nätägarens nej i uppgiften på kundkortet och under Ärenden', () => {
  const view = () => CustomerCases({ companyId: A, customerId: CUSTOMER, actorUserId: USER, isPlatformAdmin: false,
    permissions: io.admin.permissions, query: { flik: 'atgard' } }).then(renderToStaticMarkup)
  const legacy = 'BGM 34. Korrigera PRODAT-felet innan eventuell omsändning.'
  const refused = { source: 'customer_operation_tasks', type: 'ovrigt', kind: 'ediel_negative_aperak', status: 'open', title: 'Negativ APERAK mottagen', message: legacy }
  beforeEach(() => {
    io.rpc.mockResolvedValue(answer([row(refused)], { atgard: 1 }))
    io.tables.customer_operation_tasks = [{ id: ID, customer_id: CUSTOMER, company_id: A, task_type: refused.kind,
      description: legacy, title: refused.title, metadata: { inboundEdielMessageId: 'in' } }]
    io.tables.ediel_messages = [{ id: 'in', company_id: A, customer_id: CUSTOMER, direction: 'inbound', message_family: 'APERAK',
      raw_payload: "UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++34'ERC+42::260'FTX+AAO++227::260+Felaktigt kund-id 5560000009'UNT+5+1'" }]
  })
  it('hämtar skälet för en äldre uppgift och skiljer uppgiften från superadmins tekniska detalj', async () => {
    for (const html of [await page(), await view()]) {
      expect(html).toContain('Skäl: Kund-id är felaktigt')
      expect(html).toContain('personnummer eller organisationsnummer på kundkortet')
      expect(html).not.toMatch(/BGM|PRODAT|APERAK|ERC|5560000009/)
    }
    signIn('super_admin')
    const html = await page()
    expect(html).toMatch(/<details[^>]*>[^]*BGM 34[^]*<\/details>/)
    expect(html.replace(/<details[^>]*>[^]*?<\/details>/g, '')).not.toMatch(/BGM|PRODAT|APERAK|ERC/)
  })
  it.each([{company_id: B}, {customer_id: B}, {direction: 'outbound'}])('visar aldrig fel svar %o', async other => {
    Object.assign(io.tables.ediel_messages[0], other)
    const html = await view()
    expect(html).toContain('Kontakta nätägaren')
    expect(html).not.toMatch(/Kund-id|5560000009|BGM|PRODAT|APERAK|ERC/)
  })
  it('läser den lagrade orsaken även om originalet inte finns kvar', async () => {
    io.tables.ediel_messages = []
    io.rpc.mockResolvedValue(answer([row({ ...refused, title: 'Nätägaren nekade meddelandet',
      message: 'Kund-id saknas.\nKontrollera personnummer eller organisationsnummer på kundkortet.' })], { atgard: 1 }))
    for (const html of [await page(), await view()]) {
      expect(html).toContain('Skäl: Kund-id saknas.')
      expect(html).toContain('Nästa steg: Kontrollera personnummer')
    }
  })
})

describe('113 – från avtal till slutfaktura', () => {
  const card = async () => renderToStaticMarkup(await CustomerCases({ companyId: A, customerId: CUSTOMER, actorUserId: USER, isPlatformAdmin: false, permissions: io.admin.permissions }))
  const contract = { company_id: A, customer_id: CUSTOMER, id: ID, status: 'pending_signature', signed_at: null,
    created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T11:00:00Z' }
  const link = { company_id: A, customer_id: CUSTOMER, id: USER, customer_contract_id: ID, expires_at: '2099-01-03T11:30:00Z', created_at: contract.created_at }
  const log = { company_id: A, customer_id: CUSTOMER, id: CUSTOMER, contract_id: ID, event_key: 'contract.signature_requested',
    'metadata->>signature_request_id': USER, signature_request_id: USER, status: 'queued' }
  const letter = { company_id: A, customer_id: CUSTOMER, id: USER, communication_log_id: CUSTOMER, email_type: log.event_key }
  const signing = async () => {
    io.rpc.mockClear()
    await page({ kund: CUSTOMER })
    return asked().p_extra.find((r: Row) => r.source === 'signering')
  }
  it('skiljer på utkast, ägarens godkännande, kö, kvitto och underskrift', async () => {
    io.tables.customer_contracts = [{ ...contract, status: 'draft' }]
    expect(await signing()).toMatchObject({ status: 'Avtalsutkast', who: 'Handläggare', dueAt: null })
    io.tables.customer_contracts = [contract]
    io.tables.customer_contract_signature_requests = [link]
    io.tables.communication_logs = [log]
    io.tables.tenant_email_outbox = [{ ...letter, status: 'blocked_tenant_state', blocked_reason: 'first_mail_owner_consent_required' }]
    expect(await signing()).toMatchObject({ tab: 'atgard', who: 'Bolagsägaren' })
    io.tables.tenant_email_outbox = [{ ...letter, status: 'queued' }]
    expect(await signing()).toMatchObject({ tab: 'pagar', who: 'Systemet' })
    io.tables.tenant_email_outbox = [{ ...letter, status: 'sent', provider_message_id: 'privat-kvitto', sent_at: contract.updated_at }]
    const extra = await signing()
    expect(extra).toMatchObject({ tab: 'vantar', who: 'Kunden', dueAt: link.expires_at })
    io.rpc.mockResolvedValue(answer([row({ ...extra, extra, due_at: extra.dueAt })], { vantar: 1 }))
    for (const html of [await page({ flik: 'vantar' }), await card()]) {
      expect(html).toContain('Görs av: Kunden')
      expect(html).toContain('2099-01-03 12:30')
      expect(html).toContain(`/admin/customers/${CUSTOMER}/contracts/${ID}/signature`)
      expect(html).not.toContain('privat-kvitto')
    }
    io.tables.customer_contracts = [{ ...contract, status: 'signed', signed_at: contract.updated_at }]
    expect(await signing()).toBeUndefined()
  })
  it('väntar aldrig på kunden vid oklar leverans, fel kund eller utgången länk', async () => {
    io.tables.customer_contracts = [contract]
    io.tables.customer_contract_signature_requests = [link]
    io.tables.communication_logs = [log]
    io.tables.tenant_email_outbox = [{ ...letter, status: 'delivery_uncertain' }]
    expect(await signing()).toMatchObject({ status: 'Utskicket är obekräftat', who: 'Handläggare' })
    io.tables.customer_contract_signature_requests = [{ ...link, customer_id: B }]
    expect(await signing()).toMatchObject({ dueAt: null, who: 'Handläggare' })
    io.tables.customer_contract_signature_requests = [{ ...link, expires_at: '2020-12-31T23:00:00Z' }]
    expect(await signing()).toMatchObject({ status: 'Signeringslänken har gått ut', who: 'Handläggare',
      step: expect.stringContaining('Skicka ingen ny länk vid oklart utskick.') })
    io.protected.mockResolvedValue(new Set([CUSTOMER]))
    expect(await signing()).toBeUndefined()
    io.protected.mockResolvedValue(new Set())
    io.admin.permissions = ['customers.read', 'metering.read']
    expect(await signing()).toBeUndefined()
  })
  it('visar den styrkta svarstiden med svenskt klockslag på båda sidorna, aldrig från annat bolag', async () => {
    io.tables.outbound_requests = [{ company_id: A, id: USER, customer_id: CUSTOMER, source_id: ID, source_type: 'supplier_switch_request',
      message_code: 'Z03', request_type: 'supplier_switch', status: 'acknowledged' }]
    const review = { company_id: A, id: ID, subject_type: 'outbound_request', subject_key: USER, rule_id: 'T25', status: 'late', due_at: '2020-06-05T11:35:00Z' }
    io.tables.ediel_rule_reviews = [review]
    const outstanding = () => answer([row({ source: 'supplier_switch_requests', type: 'byte', status: 'submitted', tab: 'vantar' })], { vantar: 1 })
    io.rpc.mockImplementation(async () => outstanding())
    for (const html of [await page({ flik: 'vantar' }), await card()]) {
      expect(html).toContain('Försenat')
      expect(html).toContain('2020-06-05 13:35')
      expect(html).toContain('Görs av: Nätägaren')
    }
    io.tables.ediel_rule_reviews = [{ ...review, company_id: B }]
    expect(await page({ flik: 'vantar' })).toContain('Ingen tidsfrist angiven')
  })
  it('räknar hela sista svenska dagen för slutfakturan, också under pågående handläggning', async () => {
    io.rpc.mockResolvedValue(answer([row({ source: 'customer_operation_tasks', type: 'faktura', kind: 'final_invoice_pending',
      status: 'in_progress', tab: 'pagar', due_at: '2020-01-03T23:00:00Z' })], { pagar: 1 }))
    const html = await page({ flik: 'pagar' })
    expect(html).toContain('Kontrollera underlaget och lämna slutfakturan.')
    expect(html).toContain('senast 2020-01-03. Den är försenad.')
  })
})
