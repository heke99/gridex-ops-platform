// Runs the partner read-scope backfill runbook end to end in PGlite against the
// columns it touches (integration_api_clients, integration_api_requests and
// audit_logs with its NOT NULL/actor constraints). Website and Mina sidor keys
// must never receive partner_*.read, paused keys are covered, every change has
// an audit row and the built-in verification refuses a broken result.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const runbook = readFileSync('quality/audits/api-yta-granskning-2026-12-14/partner-read-scopes-backfill.sql', 'utf8')

const id = (value: number) => `20000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1)
const companyB = id(2)
const keys = {
  partnerWriter: id(10),
  pausedPartnerWriter: id(11),
  readOnlyPartner: id(12),
  websiteWithPartnerWrite: id(13),
  minaSidorGranular: id(14),
  tenantWebsiteWithTraffic: id(15),
  revokedPartnerWriter: id(16),
  quarterlyReader: id(17),
  disabledPartnerWriter: id(18),
} as const

const ddl = `
create table public.integration_api_clients (
  id uuid primary key, company_id uuid not null, name text not null, status text not null,
  scopes text[] not null default '{}', profile_key text, last_used_at timestamptz,
  revoked_at timestamptz, deleted_at timestamptz, updated_at timestamptz not null default now(),
  constraint integration_api_clients_status_check check (status in ('active','paused','disabled','revoked','expired'))
);
create table public.integration_api_requests (
  id uuid primary key default gen_random_uuid(), company_id uuid, api_client_id uuid references public.integration_api_clients(id),
  method text not null, route text not null, status_code integer, created_at timestamptz not null default now()
);
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid,
  entity_type text not null, entity_id text not null, action text not null,
  old_values jsonb, new_values jsonb, metadata jsonb, created_at timestamptz not null default now(),
  actor_type text not null check (actor_type in ('user','system')), system_actor text,
  request_id text not null, correlation_id text not null, resource_type text not null, resource_id text not null,
  constraint audit_logs_system_actor_check check (actor_user_id is not null or nullif(system_actor,'') is not null)
);`

type Client = { id: string; company: string; name: string; status: string; scopes: string[]; revoked?: boolean; partnerReads?: boolean }
const clients: Client[] = [
  { id: keys.partnerWriter, company: companyA, name: 'partner writer', status: 'active', scopes: ['partner_customers.write', 'customer_profile.read', 'customer_invoices.read'] },
  { id: keys.pausedPartnerWriter, company: companyA, name: 'paused partner writer', status: 'paused', scopes: ['partner_contracts.write', 'customer_contracts.read'] },
  { id: keys.disabledPartnerWriter, company: companyB, name: 'disabled partner writer', status: 'disabled', scopes: ['partner_sites.write', 'customer_sites.read'] },
  { id: keys.readOnlyPartner, company: companyB, name: 'read-only partner', status: 'active', scopes: ['customer_profile.read', 'customer_sites.read'], partnerReads: true },
  { id: keys.websiteWithPartnerWrite, company: companyA, name: 'website with partner write', status: 'active', scopes: ['website_events.write', 'partner_contracts.write', 'customer_contracts.read'] },
  { id: keys.minaSidorGranular, company: companyB, name: 'mina sidor granular', status: 'active', scopes: ['customer_profile.read', 'customer_contact.write', 'customer_documents.read'], partnerReads: true },
  { id: keys.tenantWebsiteWithTraffic, company: companyA, name: 'tenant website', status: 'active', scopes: ['website_contracts.read', 'customer_profile.read', 'customer_sites.read'], partnerReads: true },
  { id: keys.revokedPartnerWriter, company: companyA, name: 'revoked partner writer', status: 'revoked', scopes: ['partner_customers.write', 'customer_profile.read'], revoked: true },
  { id: keys.quarterlyReader, company: companyB, name: 'quarterly reader', status: 'active', scopes: ['customer_invoices.read'] },
]

let db: PGlite

async function scopesOf(key: string): Promise<string[]> {
  const result = await db.query<{ scopes: string[] }>('select scopes from public.integration_api_clients where id = $1', [key])
  return result.rows[0].scopes
}

async function partnerReadsOf(key: string): Promise<string[]> {
  return (await scopesOf(key)).filter((scope) => /^partner_.*\.read$/.test(scope)).sort()
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(ddl)
  for (const client of clients) {
    await db.query(
      'insert into public.integration_api_clients (id, company_id, name, status, scopes, revoked_at) values ($1, $2, $3, $4, $5, $6)',
      [client.id, client.company, client.name, client.status, client.scopes, client.revoked ? new Date().toISOString() : null],
    )
    if (client.partnerReads) {
      await db.query(
        "insert into public.integration_api_requests (company_id, api_client_id, method, route, status_code) values ($1, $2, 'GET', '/api/partner/v1/customers/customer_x', 200)",
        [client.company, client.id],
      )
    }
  }
})

afterEach(async () => { await db.close() })

describe('partner read-scope backfill runbook', () => {
  it('grants mapped partner reads to partner keys, including paused and disabled ones', async () => {
    await db.exec(runbook)
    expect(await partnerReadsOf(keys.partnerWriter)).toEqual(['partner_customers.read', 'partner_invoices.read'])
    expect(await partnerReadsOf(keys.pausedPartnerWriter)).toEqual(['partner_contracts.read'])
    expect(await partnerReadsOf(keys.disabledPartnerWriter)).toEqual(['partner_sites.read'])
    expect(await partnerReadsOf(keys.readOnlyPartner)).toEqual(['partner_customers.read', 'partner_sites.read'])
    // Only adds: every scope the key had is kept.
    expect(await scopesOf(keys.partnerWriter)).toEqual(expect.arrayContaining(clients[0].scopes))
  })

  it('never grants partner reads to website or Mina sidor keys, whichever criterion they meet', async () => {
    await db.exec(runbook)
    expect(await partnerReadsOf(keys.websiteWithPartnerWrite)).toEqual([])
    expect(await partnerReadsOf(keys.minaSidorGranular)).toEqual([])
    expect(await partnerReadsOf(keys.tenantWebsiteWithTraffic)).toEqual([])
    expect(await partnerReadsOf(keys.revokedPartnerWriter)).toEqual([])
    expect(await partnerReadsOf(keys.quarterlyReader)).toEqual([])
  })

  it('writes one system audit row per changed key and nothing on a repeated run', async () => {
    await db.exec(runbook)
    const audit = await db.query<{ entity_id: string; company_id: string; action: string; entity_type: string; actor_user_id: string | null; system_actor: string; old_values: { scopes: string[] }; new_values: { scopes: string[] } }>(
      'select entity_id, company_id, action, entity_type, actor_user_id, system_actor, old_values, new_values from public.audit_logs order by entity_id',
    )
    expect(audit.rows.map((row) => row.entity_id)).toEqual(
      [keys.partnerWriter, keys.pausedPartnerWriter, keys.readOnlyPartner, keys.disabledPartnerWriter].sort(),
    )
    for (const row of audit.rows) {
      const client = clients.find((candidate) => candidate.id === row.entity_id)!
      expect(row.company_id).toBe(client.company)
      expect(row.entity_type).toBe('integration_api_client')
      expect(row.action).toBe('api_client.permissions_updated')
      expect(row.actor_user_id).toBeNull()
      expect(row.system_actor).toBe('partner_read_scopes_backfill_runbook')
      expect(row.old_values.scopes.sort()).toEqual([...client.scopes].sort())
      expect(row.new_values.scopes.sort()).toEqual((await scopesOf(client.id)).sort())
    }

    await db.exec(runbook)
    expect((await db.query('select 1 from public.audit_logs')).rows).toHaveLength(audit.rows.length)
  })

  it('reports zero missing and zero forbidden keys in the verification step', async () => {
    const results = await db.exec(runbook)
    const verification = results.find((result) => result.fields.some((field) => field.name === 'partner_keys_missing_reads'))
    expect(verification?.rows).toEqual([{
      partner_keys_missing_reads: 0, website_or_portal_keys_with_partner_reads: 0,
      backfilled_partner_keys_with_portal_data_reads: 0, updated_keys: 4, audited_changes: 4,
    }])
  })

  it('aborts and rolls back when the audit rows do not match the updated keys', async () => {
    await db.exec(`
      create function public.drop_audit_row() returns trigger language plpgsql as $$ begin return null; end $$;
      create trigger drop_audit_row before insert on public.audit_logs for each row execute function public.drop_audit_row();`)
    await expect(db.exec(runbook)).rejects.toThrow(/audited_changes=0, updated_keys=4/)
    await db.exec('rollback').catch(() => undefined)
    expect(await partnerReadsOf(keys.partnerWriter)).toEqual([])
  })

  // An admin "Spara avancerat" between the run before and the run after the
  // deploy re-saves the customer_portal_data group of a backfilled partner key
  // (it still holds customer_*.read), which adds customer_legal.read and
  // customer_events.read. Those two scopes alone must not fail the second run.
  const portalDataGroup = [
    'customer_profile.read', 'customer_sites.read', 'customer_contracts.read', 'customer_invoices.read',
    'customer_metering.read', 'customer_legal.read', 'customer_events.read', 'customer_power_of_attorney.read',
  ]

  it('passes the second run when a backfilled partner key was re-saved with the Mina sidor data group', async () => {
    await db.exec(runbook)
    await db.query('update public.integration_api_clients set scopes = array(select distinct s from unnest(scopes || $2::text[]) s) where id = $1', [keys.partnerWriter, portalDataGroup])
    const results = await db.exec(runbook)
    const verification = results.find((result) => result.fields.some((field) => field.name === 'partner_keys_missing_reads'))
    expect(verification?.rows).toEqual([{
      partner_keys_missing_reads: 0, website_or_portal_keys_with_partner_reads: 0,
      backfilled_partner_keys_with_portal_data_reads: 1, updated_keys: 0, audited_changes: 0,
    }])
    expect(await partnerReadsOf(keys.partnerWriter)).toEqual(['partner_customers.read', 'partner_invoices.read'])
  })

  it.each([
    ['a website scope', ['website_events.write']],
    ['a Mina sidor scope', ['customer_portal.read']],
    ['a Mina sidor write scope', ['customer_contact.write']],
  ])('still aborts the second run when a backfilled partner key gained %s', async (_label, extra) => {
    await db.exec(runbook)
    await db.query('update public.integration_api_clients set scopes = scopes || $2::text[] where id = $1', [keys.partnerWriter, [...portalDataGroup, ...extra]])
    await expect(db.exec(runbook)).rejects.toThrow(/website_or_portal_with_partner_reads=1/)
  })

  it('still aborts when a key the runbook never changed holds Mina sidor data reads and a partner read', async () => {
    await db.query("update public.integration_api_clients set scopes = '{customer_legal.read,partner_customers.read}' where id = $1", [keys.quarterlyReader])
    await expect(db.exec(runbook)).rejects.toThrow(/website_or_portal_with_partner_reads=1/)
  })

  it('aborts and rolls back when a website or portal key already holds a partner read', async () => {
    await db.query("update public.integration_api_clients set scopes = scopes || '{partner_customers.read}' where id = $1", [keys.minaSidorGranular])
    await expect(db.exec(runbook)).rejects.toThrow(/partner read-scope backfill verification failed/)
    await db.exec('rollback').catch(() => undefined)
    expect(await partnerReadsOf(keys.partnerWriter)).toEqual([])
    expect((await db.query('select 1 from public.audit_logs')).rows).toHaveLength(0)
  })
})
