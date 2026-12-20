// AVT-087, AVT-089, AVT-090, AVT-100 (Ops part, combined plan 2026-12-19 section 4.7).
// Through the real customer API routes: GET /contracts and GET /powers-of-attorney
// return the stored contract and facility references that GET /sites and
// move-out use (one reference for Ops and the website), each fullmakt carries
// its assignment and heading and the facilities it applies to, each contract its
// facility and which date start_date is, and ?facility_reference= pages one
// facility's contract history. supabaseService is the real supabase-js client
// bridged to PGlite with the captured schema. Two companies: company A's rows,
// and an A trap row naming B's customer, never reach B.
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import type { BridgeRequest, NativeCall } from './helpers/twoTenantNativeSql'

const id = (n: number) => `18700000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb), customerA = id(0xa1), customerB = id(0xb1)
const siteA = id(0xa2), siteB1 = id(0xb2), siteB2 = id(0xb3), trapSiteA = id(0xa3)
const contractA = id(0xa4), contractB1 = id(0xb4), contractB2 = id(0xb5), contractB3 = id(0xb6)
const poaA = id(0xa7), poaBSite = id(0xb7), poaBWide = id(0xb8), poaBMove = id(0xb9)
const ref = (kind: string, n: number) => `${kind}_avt087${String(n).padStart(25, '0')}`
const facility = { a: ref('facility', 1), b1: ref('facility', 2), b2: ref('facility', 3), trap: ref('facility', 4) }
const contractRef = { a: ref('contract', 1), b1: ref('contract', 2), b2: ref('contract', 3), b3: ref('contract', 4) }

const io = vi.hoisted(() => ({
  db: null as unknown as PGlite,
  reads: [] as BridgeRequest[],
  rpcs: [] as NativeCall[],
  client: { companyId: '', customerId: '' },
}))

vi.mock('server-only', () => ({}))
// The bridge has no or= grammar. The portal keyset cursor sends
// or=(created_at.lt.T,and(created_at.eq.T,id.lt.I)) next to created_at=lte.T; the
// rows here have distinct whole-second created_at, so it reads as created_at < T.
function keysetFetch(fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const or = url.searchParams.get('or')
    if (or) {
      const match = /^\((\w+)\.lt\.([^,]+),and\(\1\.eq\.\2,id\.lt\.[0-9a-f-]+\)\)$/.exec(or)
      if (!match) throw new Error(`unexpected or= ${or}`)
      url.searchParams.delete('or')
      url.searchParams.delete(match[1])
      // The bridge compares as text: write the instant the way Postgres prints a timestamptz.
      const instant = new Date(match[2]).toISOString().replace('T', ' ').replace(/\.000Z$/, '+00')
      url.searchParams.append(match[1], `lt.${instant}`)
    }
    return fetch(url.toString(), init)
  }
}

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const { postgrestBridgeFetch: bridge } = await import('./helpers/twoTenantNativeSql')
  return {
    supabaseService: createClient('https://synthetic.example.test', 'synthetic-service-key', {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
      global: { fetch: keysetFetch(bridge(() => io.db, io.reads, io.rpcs)) },
    }),
  }
})
vi.mock('@/lib/integrations/apiAuth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  logIntegrationApiRequest: vi.fn(),
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/externalApi', async importOriginal => {
  const context = async () => ({
    ok: true, startedAt: Date.now(),
    client: { id: 'synthetic-client', company_id: io.client.companyId },
    identity: {
      customer_id: io.client.customerId, customer_number: '1', external_customer_id: 'synthetic', provider: 'synthetic',
      match_strength: 'strong', customer: { id: io.client.customerId, customer_type: 'private', status: 'active' },
    },
  })
  return {
    ...await importOriginal<typeof import('@/lib/customer-portal/externalApi')>(),
    requireCustomerPortalApiContext: context,
    requireCustomerPortalApiContextForIdentifiers: context,
  }
})

type Handler = (request: NextRequest) => Promise<Response>
let contracts: Handler
let powersOfAttorney: Handler
let publicReference: typeof import('@/lib/integrations/publicReferences').publicReference

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  await io.db.exec(`set session_replication_role = replica;
insert into public.companies(id, name, status) values ('${companyA}', 'Synthetic A', 'active'), ('${companyB}', 'Synthetic B', 'active');
insert into public.customers(id, company_id, status) values ('${customerA}', '${companyA}', 'active'), ('${customerB}', '${companyB}', 'active');
alter table public.customer_sites disable trigger e035_process_after_write;
insert into public.customer_sites(id, company_id, customer_id, status, site_name, facility_reference, created_at) values
  ('${siteA}', '${companyA}', '${customerA}', 'active', 'site-a', '${facility.a}', '2026-11-01T00:00:00Z'),
  ('${trapSiteA}', '${companyA}', '${customerB}', 'active', 'site-a-trap', '${facility.trap}', '2026-11-01T00:00:00Z'),
  ('${siteB1}', '${companyB}', '${customerB}', 'active', 'site-b1', '${facility.b1}', '2026-11-02T00:00:00Z'),
  ('${siteB2}', '${companyB}', '${customerB}', 'active', 'site-b2', '${facility.b2}', '2026-11-03T00:00:00Z');
alter table public.customer_sites enable always trigger e035_process_after_write;
alter table public.customer_contracts disable trigger e035_process_after_write;
insert into public.customer_contracts(id, company_id, customer_id, customer_site_id, site_id, customer_contract_reference, status, contract_name,
  requested_start_date, confirmed_start_date, actual_start_date, created_at) values
  ('${contractA}', '${companyA}', '${customerB}', '${siteB1}', '${siteB1}', '${contractRef.a}', 'active', 'contract-a-trap', '2027-01-01', null, null, '2026-11-05T00:00:00Z'),
  ('${contractB1}', '${companyB}', '${customerB}', '${siteB1}', '${siteB1}', '${contractRef.b1}', 'active', 'contract-b1', '2026-12-01', '2026-12-01', '2026-12-01', '2026-11-04T00:00:00Z'),
  ('${contractB2}', '${companyB}', '${customerB}', '${siteB1}', '${siteB1}', '${contractRef.b2}', 'signed', 'contract-b2', '2027-02-01', null, null, '2026-11-06T00:00:00Z'),
  ('${contractB3}', '${companyB}', '${customerB}', '${siteB2}', '${siteB2}', '${contractRef.b3}', 'signed', 'contract-b3', '2027-03-01', '2027-03-01', null, '2026-11-07T00:00:00Z');
alter table public.customer_contracts enable always trigger e035_process_after_write;
insert into public.powers_of_attorney(id, company_id, customer_id, contract_id, customer_site_id, site_id, scope, status, signed_at, accepted_at,
  signed_scope_snapshot, created_at) values
  ('${poaA}', '${companyA}', '${customerB}', '${contractA}', '${siteB1}', '${siteB1}', 'supplier_switch', 'signed', '2026-11-05T10:00:00Z', '2026-11-05T10:00:00Z', '["supplier_switch"]', '2026-11-05T10:00:00Z'),
  ('${poaBSite}', '${companyB}', '${customerB}', '${contractB1}', '${siteB1}', '${siteB1}', 'supplier_switch', 'signed', '2026-11-04T10:00:00Z', '2026-11-04T10:00:00Z', '["supplier_switch"]', '2026-11-04T10:00:00Z'),
  ('${poaBWide}', '${companyB}', '${customerB}', null, null, null, 'facility_information_lookup', 'signed', '2026-11-08T10:00:00Z', '2026-11-08T10:00:00Z', '["facility_information_lookup"]', '2026-11-08T10:00:00Z'),
  ('${poaBMove}', '${companyB}', '${customerB}', '${contractB3}', '${siteB2}', '${siteB2}', 'move_out', 'draft', null, null, '[]', '2026-11-09T10:00:00Z');
set session_replication_role = origin;`)
  contracts = (await import('@/app/api/v1/customer/contracts/route')).GET
  powersOfAttorney = (await import('@/app/api/v1/customer/powers-of-attorney/route')).GET
  ;({ publicReference } = await import('@/lib/integrations/publicReferences'))
}, 300_000)

afterAll(async () => { await io.db?.close() })

beforeEach(() => {
  io.reads.length = 0
  io.rpcs.length = 0
  io.client = { companyId: companyB, customerId: customerB }
})

type Body = { data: Array<Record<string, unknown>>; page?: { next_cursor: string | null; has_more: boolean } }
async function get(handler: Handler, path: string) {
  const response = await handler(new NextRequest(`https://ops.example.test/api/v1/customer/${path}`))
  const text = await response.text()
  return { status: response.status, text, body: JSON.parse(text) as Body }
}

describe('AVT-087: one contract and facility reference for Ops and the website', () => {
  it('the fullmakt names the contract and facility by the references GET /contracts and GET /sites return', async () => {
    // facility.b1 is the stored customer_sites.facility_reference, the value GET /sites returns (publicPortalSite).
    const [list, contractList] = await Promise.all([get(powersOfAttorney, 'powers-of-attorney'), get(contracts, 'contracts')])
    expect(list.status).toBe(200)
    const siteSwitch = list.body.data.find(item => item.assignment === 'supplier_switch')!
    expect(siteSwitch.portal_references).toEqual({ contract_reference: contractRef.b1, facility_reference: facility.b1 })
    expect(contractList.body.data.map(item => item.contract_reference)).toContain(contractRef.b1)
    // The derived references stay as before.
    expect(siteSwitch.contract_reference).toBe(publicReference('contract', companyB, contractB1))
    expect(siteSwitch.facility_reference).toBe(publicReference('facility', companyB, siteB1))
  }, 60_000)

  it('never links or lists company A rows, not even the A rows that name B\'s customer', async () => {
    for (const [handler, path] of [[powersOfAttorney, 'powers-of-attorney'], [contracts, 'contracts']] as const) {
      const { text } = await get(handler, path)
      for (const foreign of [contractRef.a, facility.trap, facility.a, poaA, contractA, 'contract-a-trap']) expect(text).not.toContain(foreign)
    }
    const reads = io.reads.filter(read => /^(customer_contracts|customer_sites|powers_of_attorney)$/.test(read.table))
    expect(reads.length).toBeGreaterThan(0)
    for (const read of reads) expect(decodeURIComponent(read.query)).toContain(`company_id=eq.${companyB}`)
  })

  it('company A\'s own customer sees only its own references (positive control)', async () => {
    io.client = { companyId: companyA, customerId: customerA }
    const { body, text } = await get(contracts, 'contracts')
    expect(body.data).toEqual([])
    expect(text).not.toContain(contractRef.b1)
  })
})

describe('AVT-089: a heading per assignment', () => {
  it('names a switch, an information assignment and a move-out by their own headings', async () => {
    const { body } = await get(powersOfAttorney, 'powers-of-attorney')
    expect(body.data.map(item => [item.assignment, item.heading]).sort()).toEqual([
      ['information_only', 'Fullmakt för inhämtning av uppgifter'],
      ['move_out', 'Fullmakt för utflyttning'],
      ['supplier_switch', 'Fullmakt för leverantörsbyte'],
    ])
    const siteBound = body.data.find(item => item.power_of_attorney_reference === publicReference('power_of_attorney', companyB, poaBSite))
    expect(siteBound).toMatchObject({ assignment: 'supplier_switch', heading: 'Fullmakt för leverantörsbyte' })
  })
})

describe('AVT-090: the facilities a fullmakt applies to', () => {
  it('a facility-bound fullmakt covers its facility; one without a facility covers all of the customer\'s facilities', async () => {
    const { body } = await get(powersOfAttorney, 'powers-of-attorney')
    const by = (assignment: string) => body.data.find(item => item.assignment === assignment)!
    expect(by('supplier_switch').covered_facility_references).toEqual([facility.b1])
    expect(new Set(by('information_only').covered_facility_references as string[])).toEqual(new Set([facility.b1, facility.b2]))
    expect(by('move_out').covered_facility_references).toEqual([facility.b2])
  })

  it('each contract carries the facility reference of GET /sites', async () => {
    const { body } = await get(contracts, 'contracts')
    expect(Object.fromEntries(body.data.map(item => [item.contract_reference, item.facility_reference]))).toEqual({
      [contractRef.b1]: facility.b1, [contractRef.b2]: facility.b1, [contractRef.b3]: facility.b2,
    })
  })
})

describe('AVT-100: paged history per facility with the right date', () => {
  it('says which date start_date is', async () => {
    const { body } = await get(contracts, 'contracts')
    const by = (reference: string) => body.data.find(item => item.contract_reference === reference)!
    const day = (reference: string) => [String(by(reference).start_date).slice(0, 10), by(reference).start_date_basis]
    expect(day(contractRef.b1)).toEqual(['2026-12-01', 'actual'])
    expect(day(contractRef.b3)).toEqual(['2027-03-01', 'confirmed'])
    // Only requested: start_date still shows it (unchanged), and the basis says it is not a start.
    expect(day(contractRef.b2)).toEqual(['2027-02-01', 'requested'])
  })

  it('pages one facility\'s contracts, newest first, with a cursor bound to that facility', async () => {
    const first = await get(contracts, `contracts?facility_reference=${facility.b1}&limit=1`)
    expect(first.status).toBe(200)
    expect(first.body.data.map(item => item.contract_reference)).toEqual([contractRef.b2])
    expect(first.body.page?.has_more).toBe(true)
    const cursor = first.body.page!.next_cursor!
    const second = await get(contracts, `contracts?facility_reference=${facility.b1}&limit=1&cursor=${cursor}`)
    expect(second.body.data.map(item => item.contract_reference)).toEqual([contractRef.b1])
    expect(second.body.page?.has_more).toBe(false)
    // The cursor of one facility's history is not valid for the whole list.
    expect((await get(contracts, `contracts?limit=1&cursor=${cursor}`)).status).toBe(400)
  })

  it('accepts the derived facility reference of the website application answer', async () => {
    const derived = publicReference('facility', companyB, siteB2)!
    const { body } = await get(contracts, `contracts?facility_reference=${derived}`)
    expect(body.data.map(item => item.contract_reference)).toEqual([contractRef.b3])
  })

  it('a facility of company A, or of A naming B\'s customer, is 404 facility_not_found', async () => {
    for (const reference of [facility.a, facility.trap, publicReference('facility', companyA, trapSiteA)!]) {
      const { status, text } = await get(contracts, `contracts?facility_reference=${reference}`)
      expect(status).toBe(404)
      expect(text).toContain('facility_not_found')
      expect(text).not.toContain('contract-a-trap')
    }
  })
})
