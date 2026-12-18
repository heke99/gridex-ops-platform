import { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PortalCaseConversationPage from '@/app/(portal-detail)/portal/arenden/[caseId]/page'
import { moveOutSingleActiveFixtureSql, stockholmDay } from './helpers/moveOutSingleActiveFixture'

const id = (n: number) => `5c3e0198-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), caseId = id(3), completionId = id(4), siteId = id(5)
const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), mayRead: vi.fn<() => Promise<boolean>>() }))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NOT_FOUND') } }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId, customerIds: [customerId] }),
}))
vi.mock('@/lib/customer-portal/caseProjection', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/caseProjection')>(),
  customerMayReadPortalRecords: io.mayRead,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://move-out-receipt.example.invalid', 'synthetic-fixture', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: io.fetch },
    }),
  }
})

type Row = Record<string, unknown>
let cases: Row[]
let sites: Row[]
let completions: Row[]
let receiptReadFailure: boolean
let changeCaseAfterReceipt: boolean
const requests: URL[] = []

function queryValue(row: Row, column: string): unknown {
  const [field, key] = column.split('->>')
  const value = row[field]
  return key && value && typeof value === 'object' ? (value as Row)[key] : value
}

function project(row: Row, select: string) {
  return Object.fromEntries(select.split(',').map(field => {
    const [label, column = label] = field.split(':')
    return [label, queryValue(row, column)]
  }))
}

function matches(row: Row, filters: URLSearchParams) {
  return [...filters].every(([column, match]) => {
    const value = queryValue(row, column)
    if (match.startsWith('eq.')) return String(value) === match.slice(3)
    if (match.startsWith('in.(')) return match.slice(4, -1).split(',').some(entry => entry === value)
    return true
  })
}

async function renderCase(selectedCaseId = caseId) {
  return renderToStaticMarkup(await PortalCaseConversationPage({ params: Promise.resolve({ caseId: selectedCaseId }) }))
}

beforeEach(() => {
  requests.length = 0
  receiptReadFailure = false
  changeCaseAfterReceipt = false
  io.mayRead.mockReset().mockResolvedValue(true)
  cases = [{
    id: caseId, company_id: companyId, customer_id: customerId, site_id: siteId,
    source: 'customer_portal', reason_category: 'portal_move_out', status: 'open',
    created_at: '2026-11-30T10:00:00Z',
    metadata: { completionId, requested_move_out_date: '2027-01-17' },
  }]
  sites = [{ id: siteId, company_id: companyId, customer_id: customerId, site_name: 'Synttorget 1' }]
  completions = [{
    id: completionId, company_id: companyId, customer_id: customerId, site_id: siteId, linked_case_id: caseId,
    completion_type: 'move_out', status: 'submitted', completion_reference: 'completion_move_out_synthetic',
    submitted_payload: { requested_move_out_date: '2027-01-23', message: 'Intern testmarkör' },
    result_payload: { requested_move_out_date: '2027-01-25' },
  }]
  io.fetch.mockReset().mockImplementation(async (target, options) => {
    expect(options?.method).toBe('GET')
    const url = new URL(String(target))
    requests.push(url)
    const table = url.pathname.split('/').pop()
    const select = url.searchParams.get('select') ?? '*'
    let rows: Row[]
    if (table === 'customer_cases') rows = cases
    else if (table === 'customer_sites') rows = sites
    else if (table === 'customer_portal_completions') {
      if (receiptReadFailure) return Response.json({ code: 'PGRST204', message: 'Intern testmarkör' }, { status: 400 })
      rows = completions
      if (changeCaseAfterReceipt) cases[0].metadata = { completionId: id(12) }
    } else if (table === 'customer_case_events') rows = []
    else throw new Error(`unexpected read ${url.pathname}`)
    return Response.json(rows.filter(row => matches(row, url.searchParams)).map(row => project(row, select)))
  })
})

describe('Utflyttningskvittot på den ordinarie ärendedetaljen', () => {
  it('visar sparad referens, önskat kalenderdatum och uppdaterad handläggningsstatus även vid direkt omläsning', async () => {
    for (const [status, label] of [['submitted', 'Inskickad'], ['in_review', 'Under granskning'], ['accepted', 'Accepterad']]) {
      completions[0].status = status
      const html = await renderCase()
      expect(html).toContain('Utflyttningsanmälan')
      expect(html).toContain('completion_move_out_synthetic')
      expect(html).toContain('Önskat utflyttningsdatum')
      expect(html).toContain('<time dateTime="2027-01-23">2027-01-23</time>')
      expect(html).toContain(`<dd>${label}</dd>`)
      expect(html).toContain('Synttorget 1')
      for (const other of ['2027-01-17', '2027-01-25', 'Intern testmarkör']) expect(html).not.toContain(other)
    }
  })

  it('läser minsta kvitto med exakt befintligt bolag, kund, anläggning samt båda ärendelänkarna', async () => {
    await renderCase()
    const receiptUrl = requests.find(url => url.pathname.endsWith('/customer_portal_completions'))
    expect(receiptUrl).toBeDefined()
    for (const [field, value] of Object.entries({
      company_id: companyId, customer_id: customerId, site_id: siteId, linked_case_id: caseId,
      id: completionId, completion_type: 'move_out',
    })) expect(receiptUrl?.searchParams.get(field)).toBe(`eq.${value}`)
    expect(receiptUrl?.searchParams.get('select')).toBe('id,company_id,customer_id,site_id,linked_case_id,completion_type,completion_reference,status,requested_move_out_date:submitted_payload->>requested_move_out_date')
    const finalCase = requests.filter(url => url.pathname.endsWith('/customer_cases')).at(-1)
    expect(finalCase?.searchParams.get('company_id')).toBe(`eq.${companyId}`)
    expect(finalCase?.searchParams.get('customer_id')).toBe(`eq.${customerId}`)
    expect(finalCase?.searchParams.get('id')).toBe(`eq.${caseId}`)
    expect(finalCase?.searchParams.get('select')).toBe('id,source,reason_category,site_id,completion_id:metadata->>completionId')
  })

  it('utelämnar det tidigare kvittot om ärendelänken ändras före den slutliga ärendekontrollen', async () => {
    changeCaseAfterReceipt = true
    const html = await renderCase()
    expect(html).toContain('Vi kan inte visa kvittot just nu. Kontakta kundservice om du är osäker.')
    expect(html).toContain('Senaste svar från kundservice')
    expect(html).not.toContain('completion_move_out_synthetic')
  })

  it('visar ett neutralt besked om läsningen inte lyckas och behåller den ordinarie konversationen', async () => {
    receiptReadFailure = true
    const html = await renderCase()
    expect(html).toContain('Vi kan inte visa kvittot just nu. Kontakta kundservice om du är osäker.')
    expect(html).toContain('Senaste svar från kundservice')
    expect(html).not.toContain('Intern testmarkör')
  })

  it('behåller verifierad kvittoreferens och status när ett äldre inskick saknar önskat datum', async () => {
    completions[0].submitted_payload = {}
    const html = await renderCase()
    expect(html).toContain('completion_move_out_synthetic')
    expect(html).toContain('<dd>Inskickad</dd>')
    expect(html).toContain('<dd>Ej angivet</dd>')
    expect(html).not.toMatch(/2027-01-(17|23|25)/)
  })

  it.each([
    ['anläggningen kan inte längre verifieras', () => { sites = [] }],
    ['den omvända ärendelänken saknas', () => { completions[0].linked_case_id = null }],
  ])('visar inget kvitto när %s', async (_title, change) => {
    change()
    const html = await renderCase()
    expect(html).toContain('Vi kan inte visa kvittot just nu. Kontakta kundservice om du är osäker.')
    expect(html).not.toContain('completion_move_out_synthetic')
    expect(html).not.toContain('2027-01-23')
  })

  it('bevarar läsgrindarna före hämtning och om åtkomsten inte längre gäller vid slutkontroll', async () => {
    io.mayRead.mockResolvedValueOnce(false)
    await expect(renderCase()).rejects.toThrow('NOT_FOUND')
    expect(requests.map(url => url.pathname)).toEqual(['/rest/v1/customer_cases'])
    io.mayRead.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await expect(renderCase()).rejects.toThrow('NOT_FOUND')
  })

  it('behåller vanlig konversationsvy utan extra kvittoläsning för andra ärenden', async () => {
    cases[0].reason_category = 'kundfraga'
    const html = await renderCase()
    expect(html).toContain('Ditt ärende')
    expect(html).not.toContain('completion_move_out_synthetic')
    expect(requests.some(url => url.pathname.endsWith('/customer_portal_completions'))).toBe(false)
  })
})

it('återläser ett riktigt kanoniskt utflyttningskvitto vidare från samma SQL-lagrade ärende', async () => {
  const db = new PGlite()
  const user = id(6), session = id(7), attempt = id(8)
  const requestedDate = stockholmDay(14)
  try {
    await db.exec(moveOutSingleActiveFixtureSql())
    await db.query('insert into public.customers(id, company_id) values ($1,$2)', [customerId, companyId])
    await db.query('insert into auth.users values ($1, null, null)', [user])
    await db.query('insert into auth.sessions values ($1, $2, null)', [session, user])
    await db.query(`insert into public.customer_portal_accounts(user_id, customer_id, company_id, is_active, status, role, activated_at)
      values ($1,$2,$3,true,'active','owner',now())`, [user, customerId, companyId])
    await db.query("insert into public.customer_sites values ($1,$2,$3,'FAC-198')", [siteId, companyId, customerId])
    const created = await db.query<{ receipt: { caseId: string; receipt: string; requestedMoveOutDate: string } }>(
      'select public.gridex_submit_portal_move_out_v1($1,$2,$3,$4,$5,$6,null,$7::date,$8) as receipt',
      [companyId, customerId, user, session, attempt, siteId, requestedDate, 'Intern SQL-fältmarkör'],
    )
    const receipt = created.rows[0].receipt
    expect(receipt.requestedMoveOutDate).toBe(requestedDate)
    cases = (await db.query<Row>('select * from public.customer_cases')).rows
    sites = (await db.query<Row>("select *, facility_reference as facility_id from public.customer_sites")).rows
    completions = (await db.query<Row>('select * from public.customer_portal_completions')).rows

    const html = await renderCase(receipt.caseId)
    expect(html).toContain(receipt.receipt)
    expect(html).toContain(`<time dateTime="${requestedDate}">${requestedDate}</time>`)
    expect(html).toContain('Anläggning FAC-198')
    expect(html).not.toContain('Intern SQL-fältmarkör')
  } finally {
    await db.close()
  }
})
