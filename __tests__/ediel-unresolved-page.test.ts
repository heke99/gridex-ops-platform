// finding: OPS-1711-32
// r443: R-ALLM-X-063
// finding: OPS-1811-16 (variant: utkorgsstopp räknas exakt per status i valt bolag)
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), guard: vi.fn(), scope: vi.fn(), readError: false, outboxSample: null as unknown[] | null, outboxCountFails: false,
  alarmMail: { recipientEmail: 'larm@example.invalid', sendingCompanyId: 'x', withoutRecipient: 0, notDelivered: 0 } as Record<string, unknown> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('https://local-fixture.example.invalid', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: io.fetch },
  }) }
})
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseService } = await import('@/lib/supabase/service')
  return { createSupabaseServerClient: async () => supabaseService }
})
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.guard, isPlatformAdminContext: () => true }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: io.scope }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))

import EdielUnresolvedPage from '@/app/admin/ediel/unresolved/page'
import EdielAutomationPage from '@/app/admin/ediel/automation/page'

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`
const companyId = id(1), otherCompanyId = id(2), sourceId = id(3), oldMessageId = id(4)
const fixtures: Record<string, unknown[]> = {
  ediel_decision_traces: [{ id: id(21), company_id: companyId, decision: 'manual_review', can_auto_send: false }],
  ediel_outbox: [{ id: id(22), company_id: companyId, status: 'failed' }],
  ediel_sla_timers: [{ id: id(23), company_id: companyId, status: 'expired' }],
  ediel_portal_validation_feedback: [],
}
let db: PGlite

// Forward the actual SDK column selection, status predicates and ordered limit
// to the canonical table DDL under a synthetic tenant. No upstream calls.
async function fetchPort(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input))
  const table = url.pathname.split('/').at(-1)!
  if (url.pathname.endsWith('/rpc/gridex_list_closed_ack_deadline_history_v1')) {
    expect(init?.method).toBe('GET')
    expect(url.searchParams.get('p_company_id')).toBe(companyId)
    expect(url.searchParams.get('p_limit')).toBe('12')
    return Response.json([])
  }
  if (url.pathname.endsWith('/rpc/gridex_ops_alarm_mail_status_v1')) return Response.json(io.alarmMail)
  // PROV.A14: plattformens lista över hållna utbyten saknar bolag och läses för sig.
  if (url.pathname.endsWith('/rpc/gridex_read_held_packaging_originals_v1')) return Response.json([])
  // R-ALLM-X-063: original utan bolag läses för sig, oavsett valt bolag.
  // Övriga ärenden utan bolag läses också för sig, med samma filter men utan hotad svarstid.
  if (table === 'ediel_unresolved_items' && url.searchParams.get('company_id') === 'is.null' &&
      url.searchParams.get('extracted_identifiers->>responseRisk') !== 'not.is.null') {
    expect(url.searchParams.get('status')).toBe('in.(open,manual_review)')
    const counted = init?.method === 'HEAD'
    if (!counted) expect(url.searchParams.get('extracted_identifiers->>responseRisk')).toBe('is.null')
    const { rows } = await db.query(`select ${url.searchParams.get('select')} from public.ediel_unresolved_items where company_id is null
      and status in ('open','manual_review') ${counted ? '' : "and extracted_identifiers->>'responseRisk' is null"} order by created_at desc, id desc`)
    const headers = { 'content-range': `*/${rows.length}` }
    return counted ? new Response(null, { headers }) : Response.json(rows, { headers })
  }
  if (table === 'ediel_unresolved_items' && url.searchParams.get('company_id') === 'is.null') {
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ status: 'in.(open,manual_review)', 'extracted_identifiers->>responseRisk': 'not.is.null' })
    const { rows } = await db.query(`select ${url.searchParams.get('select')} from public.ediel_unresolved_items where company_id is null
      and status in ('open','manual_review') and extracted_identifiers->>'responseRisk' is not null order by created_at desc, id desc`)
    return Response.json(rows)
  }
  expect(url.searchParams.get('company_id')).toBe(`eq.${companyId}`)
  if (table !== 'ediel_unresolved_items') {
    expect(fixtures).toHaveProperty(table)
    if (table === 'ediel_sla_timers' && init?.method === 'HEAD') {
      expect(new Headers(init.headers).get('prefer')).toContain('count=exact')
      return new Response(null, { headers: { 'content-range': '0-0/1' } })
    }
    if (table === 'ediel_outbox' && init?.method === 'HEAD') {
      if (io.outboxCountFails) return Response.json({ code: '57014', message: 'fixture_timeout' }, { status: 500 })
      const statuses = url.searchParams.get('status')?.match(/^in\.\((.*)\)$/)?.[1].split(',') ?? []
      const total = (fixtures.ediel_outbox as Array<{ status: string }>).filter(row => statuses.includes(row.status)).length
      return new Response(null, { headers: { 'content-range': total ? `0-${total - 1}/${total}` : '*/0' } })
    }
    if (table === 'ediel_outbox' && io.outboxSample) return Response.json(io.outboxSample)
    return Response.json(fixtures[table])
  }
  if (io.readError) return Response.json({ code: '42703', message: 'internal_fixture_column', details: 'internal_fixture_details' }, { status: 400 })

  const columns = url.searchParams.get('select')!.split(',')
  expect(columns.every(column => /^[a-z_]+$/.test(column))).toBe(true)
  const order = url.searchParams.get('order')
  expect(['created_at.desc', 'created_at.desc,id.desc']).toContain(order)
  const orderSql = order === 'created_at.desc,id.desc' ? 'created_at desc, id desc' : 'created_at desc'
  const status = url.searchParams.get('status')
  if (status) expect(status).toBe('in.(open,manual_review)')
  const statusSql = status ? "and status in ('open','manual_review')" : ''
  try {
    const { rows } = await db.query(`select ${columns.join(',')} from public.ediel_unresolved_items
      where company_id=$1 ${statusSql} order by ${orderSql} limit $2`, [companyId, Number(url.searchParams.get('limit'))])
    return Response.json(rows)
  } catch (error) {
    const failure = error as { code?: string; message: string }
    return Response.json({ code: failure.code, message: failure.message }, { status: 400 })
  }
}

function count(html: string, label: string) {
  return html.match(new RegExp(`>${label}</p><p[^>]*>([^<]*)</p>`))?.[1]
}

beforeAll(async () => {
  const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  const ddl = schema.match(/^CREATE TABLE public\.ediel_unresolved_items \([\s\S]+?^\);/m)?.[0]
  if (!ddl) throw new Error('missing_unresolved_schema_fixture')
  db = new PGlite()
  await db.exec(ddl)
})
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  vi.stubGlobal('React', React)
  io.fetch.mockReset().mockImplementation(fetchPort)
  io.guard.mockReset().mockResolvedValue({ userId: 'synthetic-operator', email: 'operator@example.invalid' })
  io.scope.mockReset().mockResolvedValue({ companyId, companyName: 'Syntetiskt bolag' })
  io.readError = false
  io.outboxSample = null
  io.outboxCountFails = false
  await db.exec('truncate public.ediel_unresolved_items')
})
afterEach(() => vi.unstubAllGlobals())

describe('Ediel unresolved list and overview', () => {
  it('uses the actual schema and keeps active tenant cases visible behind newer closed cases', async () => {
    await db.query(`insert into public.ediel_unresolved_items (company_id, issue_type, status, created_at)
      select $1, 'closed_fixture', 'closed', '2026-11-19'::timestamptz from generate_series(1,101)`, [companyId])
    await db.query(`insert into public.ediel_unresolved_items
      (id,company_id,source_message_id,ediel_message_id,issue_type,status,created_at) values
      ($1,$2,$3,$4,'tenant_not_found','open','2026-11-18'),
      ($5,$2,null,$4,'legacy_review','manual_review','2026-11-18'),
      ($6,$7,$8,null,'other_company_fixture','open','2026-11-18')`,
    [id(11), companyId, sourceId, oldMessageId, id(12), id(13), otherCompanyId, id(5)])

    const list = renderToStaticMarkup(await EdielUnresolvedPage())
    const overview = renderToStaticMarkup(await EdielAutomationPage())
    expect(count(list, 'Osäkra matchningar')).toBe('2')
    expect(count(overview, 'Osäkra matchningar')).toBe('2')
    expect(list).toContain(`href="/admin/ediel/messages/${sourceId}"`)
    expect(list).toContain(`href="/admin/ediel/messages/${oldMessageId}"`)
    expect(list.indexOf('legacy_review')).toBeLessThan(list.indexOf('tenant_not_found'))
    expect(list).not.toMatch(/closed_fixture|other_company_fixture|Inga osäkra matchningar/)
  })

  it('shows company-less originals with a threatened answer although a company is selected', async () => {
    await db.query(`insert into public.ediel_unresolved_items (company_id,issue_type,status,reason,message_code,extracted_identifiers) values
      (null,'ediel_response_risk','open','Mottagande part är oklar.','Z04','{"responseRisk":{"dueAt":"2026-11-18T10:34:00Z"}}'),
      (null,'ediel_response_risk','resolved','avslutad_fixture','Z04','{"responseRisk":{}}'),
      (null,'tenant_not_found','open','annan_fixture',null,'{}'),
      ($1,'ediel_response_risk','open','frammande_fixture','Z04','{"responseRisk":{}}')`, [otherCompanyId])
    const list = renderToStaticMarkup(await EdielUnresolvedPage())
    expect(list).toContain('Original utan bolag med hotad svarstid')
    expect(list).toMatch(/Mottagande part är oklar\. Svaret ska vara sänt senast 2026-11-18 11:34/)
    expect(list).not.toMatch(/avslutad_fixture|annan_fixture|frammande_fixture/)
    expect(count(list, 'Osäkra matchningar')).toBe('0')
  })

  it('lists other company-less cases apart from the selected company and does not claim that nothing is waiting', async () => {
    await db.query(`insert into public.ediel_unresolved_items (company_id,issue_type,status,reason,inbound_email_message_id,source_message_id) values
      (null,'inbound_mail_processing_blocked','open','Mejlet saknar ett läsbart Ediel-meddelande.',$1,$2), (null,'tenant_not_found','manual_review','teknisk_fixture',null,$3),
      (null,'inbound_mail_processing_blocked','resolved','avslutad_fixture',null,null)`, [id(40), id(41), id(42)])
    const list = renderToStaticMarkup(await EdielUnresolvedPage())
    expect(list).toContain('Ärenden utan bolag (2)')
    expect(list).toContain('Mejlet saknar ett läsbart Ediel-meddelande.')
    expect(list).toContain(`href="/admin/inbound-mail/${id(40)}"`)
    expect(list).toContain(`href="/admin/ediel/messages/${id(42)}"`)
    expect(list).not.toMatch(/teknisk_fixture|avslutad_fixture|Inga osäkra matchningar/)
    expect(count(list, 'Osäkra matchningar')).toBe('0')
    const overview = renderToStaticMarkup(await EdielAutomationPage())
    expect(count(overview, 'Osäkra matchningar')).toBe('0')
    expect(count(overview, 'Utan bolag')).toBe('2')
  })

  it('says that alarms have no e-mail recipient until an administrator has entered one', async () => {
    expect(renderToStaticMarkup(await EdielUnresolvedPage())).not.toContain('Ange en larmadress')
    io.alarmMail = { recipientEmail: null, sendingCompanyId: null, withoutRecipient: 1, notDelivered: 0 }
    const list = renderToStaticMarkup(await EdielUnresolvedPage())
    expect(list).toContain('Larm om original utan bolag har ingen e-postmottagare')
    expect(list).toContain('href="/admin/ediel/settings#larm-via-epost"')
  })

  it('shows zero and the empty-state confirmation after a successful scoped read', async () => {
    const list = renderToStaticMarkup(await EdielUnresolvedPage())
    const overview = renderToStaticMarkup(await EdielAutomationPage())
    expect(count(list, 'Osäkra matchningar')).toBe('0')
    expect(count(overview, 'Osäkra matchningar')).toBe('0')
    expect(list).toContain('Inga osäkra matchningar just nu.')
    expect(list + overview).not.toMatch(/kunde inte läsas|ediel_unresolved_items|Migration\/åtkomst/)
  })

  it('shows unavailable instead of zero on both pages and preserves successful adjacent metrics', async () => {
    io.readError = true
    const list = renderToStaticMarkup(await EdielUnresolvedPage())
    const overview = renderToStaticMarkup(await EdielAutomationPage())
    for (const html of [list, overview]) {
      expect(count(html, 'Osäkra matchningar')).toBe('Okänt')
      expect(html).toContain('Osäkra matchningar kunde inte läsas.')
      expect(html).not.toMatch(/Inga osäkra matchningar|internal_fixture|ediel_unresolved_items/)
      expect(count(html, 'SLA kritisk')).toBe('1')
    }
    expect(count(list, 'Manuella beslut')).toBe('1')
    expect(count(list, 'Stopp i utkorgen')).toBe('1')
    expect(count(overview, 'Manuell granskning')).toBe('1')
    expect(count(overview, 'Fel i utkorgen')).toBe('1')
  })

  it('counts outbox stops exactly per status in the selected company, not from the newest row sample', async () => {
    fixtures.ediel_outbox = [
      { id: id(30), company_id: companyId, status: 'failed' }, { id: id(31), company_id: companyId, status: 'blocked' },
      { id: id(32), company_id: companyId, status: 'failed' }, { id: id(33), company_id: companyId, status: 'sent' },
    ]
    // The newest-first sample is crowded by newer sent rows and contains no stops.
    io.outboxSample = Array.from({ length: 100 }, (_, n) => ({ id: id(100 + n), company_id: companyId, status: 'sent' }))
    try {
      const list = renderToStaticMarkup(await EdielUnresolvedPage())
      expect(count(list, 'Stopp i utkorgen')).toBe('3')
      io.outboxCountFails = true
      const unavailable = renderToStaticMarkup(await EdielUnresolvedPage())
      expect(count(unavailable, 'Stopp i utkorgen')).toBe('Okänt')
    } finally {
      fixtures.ediel_outbox = [{ id: id(22), company_id: companyId, status: 'failed' }]
    }
  })

  it('requires access before reading any dashboard data', async () => {
    io.guard.mockRejectedValue(new Error('forbidden_fixture'))
    await expect(EdielUnresolvedPage()).rejects.toThrow('forbidden_fixture')
    await expect(EdielAutomationPage()).rejects.toThrow('forbidden_fixture')
    expect(io.fetch).not.toHaveBeenCalled()
  })
})
