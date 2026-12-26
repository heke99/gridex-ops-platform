// finding: LIFE-04
// ediel-defect: LIFE-04
// Kör den kanoniska gridex_create_supplier_switch_v1 (ur supabase/schema.sql)
// mot db1-indexet ux_switch_company_meter_start_contract och därefter mot
// migrationen 20261211000700 i PGlite. Ett avvisat/avbrutet byte får inte
// hindra ett nytt byte för samma mätpunkt och startdatum; två levande eller
// ett slutfört och ett nytt byte för samma mätpunkt och datum spärras fortfarande.
import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261211000700_supplier_switch_meter_start_live_index.sql'
const schema = readFileSync('supabase/schema.sql', 'utf8')

function functionDdl(name: string): string {
  const start = schema.indexOf(`CREATE FUNCTION public.${name}(`)
  if (start < 0) throw new Error(`${name} saknas i schema.sql`)
  const bodyTag = /AS (\$[A-Za-z_]*\$)/.exec(schema.slice(start))![1]
  const bodyStart = schema.indexOf(bodyTag, start) + bodyTag.length
  const end = schema.indexOf(`${bodyTag};`, bodyStart) + bodyTag.length + 1
  return schema.slice(start, end)
}

// db1-indexet som 20261211000700 ersätter, ordagrant ur schemafångsten före migreringen
// (38c80a3c). Fångsten efter migreringen innehåller bara efterföljaren ..._live.
const INDEX_BEFORE_MIGRATION: Readonly<Record<string, string>> = {
  ux_switch_company_meter_start_contract: "CREATE UNIQUE INDEX ux_switch_company_meter_start_contract ON public.supplier_switch_requests USING btree (company_id, metering_point_id, requested_start_date, COALESCE((metadata ->> 'customer_contract_id'::text), ''::text)) WHERE ((metering_point_id IS NOT NULL) AND (requested_start_date IS NOT NULL));",
}

function indexDdl(name: string): string {
  const line = schema.split('\n').find(row => row.startsWith(`CREATE UNIQUE INDEX ${name} `)) ?? INDEX_BEFORE_MIGRATION[name]
  if (!line) throw new Error(`${name} saknas i schema.sql`)
  return line
}

const id = (n: number) => `6c040000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), customer = id(2), site = id(3), meter = id(4), otherCompany = id(5)
let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create schema extensions;
    create table public.supplier_switch_requests(
      id uuid primary key default gen_random_uuid(), company_id uuid, customer_id uuid not null, site_id uuid not null,
      metering_point_id uuid, request_type text not null default 'switch', status text not null default 'draft',
      requested_start_date date, automation_key text, metadata jsonb not null default '{}'::jsonb,
      incoming_supplier_name text not null,
      created_at timestamptz not null default now(), updated_at timestamptz not null default now());
    create table public.supplier_switch_events(id uuid primary key default gen_random_uuid(), switch_request_id uuid not null,
      event_type text, event_status text, message text, payload jsonb, company_id uuid, created_by uuid);
    -- Skrivarkontrollen testas på annat håll; här prövas bara index och insert.
    create function public.gridex_assert_switch_writer_v1(p_company_id uuid) returns void language sql as 'select';
    -- Behörigheten till skyddade kunder (PR #1607) prövas i r443-proven; kunden här är inte skyddad.
    create schema gridex_protected_customers;
    create function gridex_protected_customers.assert_caller_v1(p_company_id uuid, p_customer_id uuid) returns void language sql as 'select';
    -- Att id hör till bolaget (25.23) prövas i r4456-rpc-company-isolation; id:n här är bolagets egna.
    create schema gridex_switch_references;
    create function gridex_switch_references.assert_own_v1(p_company_id uuid, p_customer_id uuid, p_refs jsonb, p_block_source text) returns void language sql as 'select';
  `)
  await db.exec(indexDdl('ux_switch_company_meter_start_contract'))
  await db.exec(functionDdl('gridex_create_supplier_switch_v1'))
})

afterEach(async () => { await db.close() })

async function create(companyId: string, status: string, startDate: string, contractId = id(9)) {
  const result = await db.query<{ r: { request: { id: string; status: string }; existing: boolean } }>(
    `select public.gridex_create_supplier_switch_v1($1, $2::jsonb, '{}'::jsonb) as r`,
    [companyId, JSON.stringify({ customer_id: customer, site_id: site, metering_point_id: meter, request_type: 'move_in',
      status, requested_start_date: startDate, incoming_supplier_name: 'Syntetisk Elhandel AB', metadata: { contract_id: contractId } })],
  )
  return result.rows[0].r
}

async function applyMigration() {
  expect(existsSync(MIGRATION)).toBe(true)
  await db.exec(readFileSync(MIGRATION, 'utf8'))
}

describe('LIFE-04: nytt leverantörsbyte efter avvisat byte för samma mätpunkt och datum', () => {
  it('db1-indexet ensamt spärrar ett nytt inflyttsbyte efter avvisning (grundorsak)', async () => {
    await create(company, 'rejected', '2027-02-01')
    await expect(create(company, 'queued', '2027-02-01')).rejects.toThrow(/ux_switch_company_meter_start_contract/)
  })

  for (const closed of ['rejected', 'failed', 'cancelled', 'cancelled_before_start']) {
    it(`skapar nytt byte när det tidigare är ${closed}`, async () => {
      await applyMigration()
      await create(company, closed, '2027-02-01')
      const next = await create(company, 'queued', '2027-02-01')
      expect(next.existing).toBe(false)
      expect(next.request.status).toBe('queued')
    })
  }

  it('spärrar fortfarande två levande byten för samma mätpunkt och datum', async () => {
    await applyMigration()
    await create(company, 'submitted', '2027-02-01')
    await expect(create(company, 'queued', '2027-02-01')).rejects.toThrow(/ux_switch_company_meter_start_contract_live/)
  })

  it('spärrar fortfarande ett nytt byte för samma datum efter ett slutfört byte', async () => {
    await applyMigration()
    await create(company, 'completed', '2027-02-01')
    await expect(create(company, 'queued', '2027-02-01')).rejects.toThrow(/ux_switch_company_meter_start_contract_live/)
  })

  it('ett avvisat byte återöppnas inte till levande status när ett nytt redan finns', async () => {
    await applyMigration()
    const rejected = await create(company, 'rejected', '2027-02-01')
    await create(company, 'queued', '2027-02-01')
    await expect(db.query(`update public.supplier_switch_requests set status = 'queued' where id = $1`, [rejected.request.id]))
      .rejects.toThrow(/ux_switch_company_meter_start_contract_live/)
  })

  it('nyckeln är fortsatt per bolag', async () => {
    await applyMigration()
    await create(company, 'submitted', '2027-02-01')
    const other = await create(otherCompany, 'queued', '2027-02-01')
    expect(other.existing).toBe(false)
  })

  it('det gamla indexet finns inte kvar efter migrationen', async () => {
    await applyMigration()
    const { rows } = await db.query<{ indexname: string }>(
      `select indexname from pg_indexes where tablename = 'supplier_switch_requests' and indexname like 'ux_switch_company_meter_start%'`)
    expect(rows.map(row => row.indexname)).toEqual(['ux_switch_company_meter_start_contract_live'])
  })

  it('har company_id först i den unika nyckeln (F-8/F-10)', async () => {
    await applyMigration()
    const { rows } = await db.query<{ def: string }>(
      `select pg_get_indexdef('public.ux_switch_company_meter_start_contract_live'::regclass) as def`)
    expect(rows[0].def).toMatch(/USING btree \(company_id, metering_point_id, requested_start_date,/)
  })
})
