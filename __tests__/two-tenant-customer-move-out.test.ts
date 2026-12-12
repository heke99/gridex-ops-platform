// Two-tenant matrix CUS-15: POST /api/v1/customer/move-out. The real route runs
// against the real move-out commands (gridex_submit_customer_move_out_v2 over
// v1 and its forward patches, installed by moveOutSingleActiveFixtureSql in
// PGlite). The command is bound to the integration client's company and the
// portal identity's customer. A company B portal customer who names the
// facility reference of a company A customer gets 404 and no move-out, case,
// event or audit row is written for company A.
import { PGlite } from '@electric-sql/pglite'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { moveOutSingleActiveFixtureSql, stockholmDay } from './helpers/moveOutSingleActiveFixture'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  db: null as unknown as import('@electric-sql/pglite').PGlite,
  tenant: 'b' as 'a' | 'b',
  ledger: [] as Row[],
  commands: [] as Row[],
}))

const id = (n: number) => `15150000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const siteA = id(0xa2), siteB = id(0xb2), clientA = id(0xa3), clientB = id(0xb3)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  currentIntegrationApiResponseContext: () => null,
  logIntegrationApiRequest: vi.fn(),
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true,
    client: { id: io.tenant === 'a' ? clientA : clientB, company_id: io.tenant === 'a' ? companyA : companyB },
    identity: { customer_id: io.tenant === 'a' ? customerA : customerB },
    startedAt: Date.now(),
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('https://database.synthetic.example', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) as Row : null
        if (url.pathname === '/rest/v1/rpc/gridex_submit_customer_move_out_v2') {
          io.commands.push(body?.p_command as Row)
          try {
            const result = await io.db.query<{ r: Row }>('select public.gridex_submit_customer_move_out_v2($1::jsonb) as r',
              [JSON.stringify(body?.p_command)])
            return Response.json(result.rows[0].r)
          } catch (error) {
            const { code, message } = error as { code?: string; message: string }
            return Response.json({ code, message, details: null, hint: null }, { status: 400 })
          }
        }
        if (url.pathname !== '/rest/v1/customer_portal_write_idempotency') throw new Error(`Unexpected synthetic request ${url.pathname}`)
        if (method === 'POST') {
          const row = { ...body, id: `ledger-${io.ledger.length + 1}` }
          io.ledger.push(row)
          return Response.json(row, { status: 201 })
        }
        if (method === 'PATCH') {
          Object.assign(io.ledger.at(-1) ?? {}, body)
          return Response.json({ id: io.ledger.at(-1)?.id })
        }
        return Response.json([])
      },
    },
  }),
}))

let POST: typeof import('@/app/api/v1/customer/move-out/route').POST
beforeAll(async () => {
  ({ POST } = await import('@/app/api/v1/customer/move-out/route'))
  io.db = new PGlite()
  await io.db.exec(moveOutSingleActiveFixtureSql())
}, 120_000)

afterAll(async () => { await io.db?.close() })

beforeEach(async () => {
  io.ledger = []
  io.commands = []
  await io.db.exec(`truncate public.customer_cases, public.customer_portal_completions, gridex_portal_intake.portal_attempts,
    public.customers, public.customer_sites, public.domain_events, public.event_outbox, public.audit_logs cascade`)
  await io.db.query(`insert into public.customers(id, company_id, external_customer_id) values ($1,$2,'CUST-A'), ($3,$4,'CUST-B')`,
    [customerA, companyA, customerB, companyB])
  await io.db.query(`insert into public.customer_sites values ($1,$2,$3,'FAC-OF-A'), ($4,$5,$6,'FAC-OF-B')`,
    [siteA, companyA, customerA, siteB, companyB, customerB])
})

let keySerial = 0
function submit(tenant: 'a' | 'b', facilityReference: string) {
  io.tenant = tenant
  return POST(new NextRequest('https://app.synthetic.example/api/v1/customer/move-out', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `two-tenant-move-out-${++keySerial}` },
    body: JSON.stringify({ facility_reference: facilityReference, requested_move_out_date: stockholmDay(14) }),
  }))
}

const writes = async () => (await io.db.query<Record<string, number>>(`select
  (select count(*)::int from public.customer_portal_completions) completions,
  (select count(*)::int from public.customer_cases) cases,
  (select count(*)::int from public.domain_events) events,
  (select count(*)::int from public.audit_logs) audits`)).rows[0]

describe('CUS-15 customer move-out', () => {
  it('returns 404 to a company B customer naming the facility of a company A customer and writes nothing', async () => {
    const response = await submit('b', 'FAC-OF-A')
    expect(response.status).toBe(404)
    const raw = await response.text()
    expect(raw).not.toMatch(new RegExp(`${customerA}|${siteA}|CUST-A`))
    expect(io.commands).toEqual([expect.objectContaining({ company_id: companyB, customer_id: customerB })])
    expect(await writes()).toEqual({ completions: 0, cases: 0, events: 0, audits: 0 })
  })

  it('accepts the move-out of the company A customer for its own facility (positive control)', async () => {
    const response = await submit('a', 'FAC-OF-A')
    expect(response.status).toBe(201)
    const rows = await io.db.query('select company_id, customer_id, site_id from public.customer_portal_completions')
    expect(rows.rows).toEqual([{ company_id: companyA, customer_id: customerA, site_id: siteA }])
  })
})
