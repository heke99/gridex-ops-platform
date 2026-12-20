// Plan row 22v: the database readiness view gridex_tenant_email_dispatch_readiness_v
// did not list the two new contract deliveries, contract.summary_sent and
// contract.package_sent (AVT-021/AVT-088), so the company card could not show
// whether they can be sent. Migration 20261219710000 recreates the view with the
// two events, as legal/critical mail with the variables of
// lib/email/eventVariableContracts.ts, and keeps every column, the column order,
// security_invoker and the grants. PGlite with company_email_settings DDL from
// supabase/schema.sql, minimal companies/rules/templates, the previous view
// migration and the new one. Two companies (A unverified with platform sender,
// B verified) never see each other's templates.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { EMAIL_EVENT_VARIABLE_CONTRACTS } from '@/lib/email/eventVariableContracts'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const previous = readFileSync('supabase/migrations/20261219370000_legal_mail_platform_sender_readiness.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261219710000_email_readiness_contract_delivery_mails.sql', 'utf8')
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const NEW_EVENTS = ['contract.summary_sent', 'contract.package_sent'] as const
let db: PGlite
let columnsBefore: Array<{ column_name: string; data_type: string }> = []
let eventsBefore: string[] = []

function settingsDdl() {
  const found = schema.match(/CREATE TABLE public\.company_email_settings \([\s\S]*?\n\);/)?.[0]
  if (!found) throw new Error('company_email_settings DDL missing from schema.sql')
  return found
}

async function viewColumns() {
  const { rows } = await db.query<{ column_name: string; data_type: string }>(
    `select column_name, data_type from information_schema.columns
      where table_schema = 'public' and table_name = 'gridex_tenant_email_dispatch_readiness_v' order by ordinal_position`)
  return rows
}

type Readiness = { company_id: string; event_key: string; can_send: boolean; legal_or_critical: boolean; requires_platform_fallback: boolean; issues: string[]; template_id: string | null }
async function readiness(companyId: string, eventKey: string) {
  const { rows } = await db.query<Readiness>(
    `select company_id, event_key, can_send, legal_or_critical, requires_platform_fallback, issues, template_id
       from public.gridex_tenant_email_dispatch_readiness_v where company_id = $1 and event_key = $2`, [companyId, eventKey])
  return rows
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create table public.companies (id uuid primary key, name text not null, legal_company_id uuid);
    create table public.email_event_rules (company_id uuid, event_key text, template_key text, enabled boolean, is_active boolean, updated_at timestamptz default now());
    create table public.company_email_templates (id uuid primary key default gen_random_uuid(), company_id uuid, template_key text, language text,
      name text, subject text, body_html text, body_text text, is_active boolean, updated_at timestamptz default now());`)
  await db.exec(settingsDdl())
  await db.exec(previous)
  // The grants as the lockdown (20260802190000) left them.
  await db.exec(`revoke all on table public.gridex_tenant_email_dispatch_readiness_v from public, anon, authenticated;
    grant select on table public.gridex_tenant_email_dispatch_readiness_v to service_role;`)
  columnsBefore = await viewColumns()
  await db.exec(`insert into public.companies(id, name) values ('${A}', 'X')`)
  eventsBefore = (await db.query<{ event_key: string }>('select event_key from public.gridex_tenant_email_dispatch_readiness_v order by event_key')).rows.map((r) => r.event_key)
  await db.exec(`delete from public.companies`)
  await db.exec(migration)
})
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec(`delete from public.company_email_settings; delete from public.company_email_templates;
    delete from public.email_event_rules; delete from public.companies;
    insert into public.companies(id, name) values ('${A}', 'Elbolaget A'), ('${B}', 'Elbolaget B');
    insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, sender_mode, fallback_allowed, is_active) values
      ('${A}', 'Kundtjänst A', 'kundtjanst@bolaget-a.se', 'bolaget-a.se', 'pending_dns', 'fallback_platform_sender', true, true),
      ('${B}', 'Kundtjänst B', 'kundtjanst@bolaget-b.se', 'bolaget-b.se', 'verified', 'verified_domain', true, true);`)
})

async function seedTemplate(companyId: string, key: string, body: string) {
  await db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
    values ($1, $2, 'sv', $2, 'Ämne', $3, $3, true)`, [companyId, key, body])
}

describe('the two contract deliveries in the dispatch readiness view', () => {
  it('were missing before and are listed now, once per company', async () => {
    for (const key of NEW_EVENTS) expect(eventsBefore).not.toContain(key)
    for (const company of [A, B]) {
      for (const key of NEW_EVENTS) expect(await readiness(company, key)).toHaveLength(1)
    }
  })

  it('keeps every earlier event', async () => {
    const after = (await db.query<{ event_key: string }>(`select event_key from public.gridex_tenant_email_dispatch_readiness_v where company_id = '${A}' order by event_key`)).rows.map((r) => r.event_key)
    expect(after).toEqual([...eventsBefore, ...NEW_EVENTS].sort())
  })

  it('are legal/critical mail: platform sender for A, own sender for B, each with its own template', async () => {
    for (const key of NEW_EVENTS) {
      await seedTemplate(A, key, '<p>Hej {{customer_name}}, {{contract_name}} {{contract_number}}</p>')
      await seedTemplate(B, key, '<p>Hej {{customer_name}}</p>')
      const [a] = await readiness(A, key)
      const [b] = await readiness(B, key)
      expect(a).toMatchObject({ legal_or_critical: true, can_send: true, requires_platform_fallback: true })
      expect(b).toMatchObject({ legal_or_critical: true, can_send: true, requires_platform_fallback: false })
      expect(a.template_id).not.toBe(b.template_id)
    }
  })

  it('a company without the template cannot send, the other company is not affected', async () => {
    await seedTemplate(B, 'contract.summary_sent', '<p>Hej {{customer_name}}</p>')
    const [a] = await readiness(A, 'contract.summary_sent')
    expect(a).toMatchObject({ can_send: false, template_id: null })
    expect(a.issues).toContain('Mailmall saknas')
    expect((await readiness(B, 'contract.summary_sent'))[0].can_send).toBe(true)
  })

  it('accepts exactly the variables of the application contract for each event', async () => {
    for (const key of NEW_EVENTS) {
      const contract = EMAIL_EVENT_VARIABLE_CONTRACTS[key]
      const all = [...contract.required, ...contract.optional]
      await seedTemplate(A, key, all.map((name) => `{{${name}}}`).join(' '))
      expect((await readiness(A, key))[0]).toMatchObject({ can_send: true })
      await db.exec(`delete from public.company_email_templates`)
      await seedTemplate(A, key, '{{customer_name}} {{power_of_attorney_url}}')
      const [row] = await readiness(A, key)
      expect(row.can_send).toBe(false)
      expect(row.issues.join(' ')).toMatch(/variabelkontrakt är ogiltigt: power_of_attorney_url/)
      await db.exec(`delete from public.company_email_templates`)
    }
  })

  it('a turned-off rule stops the delivery', async () => {
    await seedTemplate(A, 'contract.package_sent', '<p>{{agreement_pdf_note}}</p>')
    await db.exec(`insert into public.email_event_rules(company_id, event_key, template_key, enabled, is_active)
      values ('${A}', 'contract.package_sent', 'contract.package_sent', false, true)`)
    const [row] = await readiness(A, 'contract.package_sent')
    expect(row.can_send).toBe(false)
    expect(row.issues).toContain('Utskicket är avstängt')
  })
})

describe('the view keeps its shape, options and grants', () => {
  it('same columns in the same order', async () => {
    expect(columnsBefore.length).toBeGreaterThan(0)
    expect(await viewColumns()).toEqual(columnsBefore)
  })

  it('stays security_invoker', async () => {
    const { rows } = await db.query<{ reloptions: string[] | null }>(
      `select reloptions from pg_class where oid = 'public.gridex_tenant_email_dispatch_readiness_v'::regclass`)
    expect(rows[0].reloptions).toContain('security_invoker=true')
  })

  it('only service_role may read it', async () => {
    const { rows } = await db.query<{ role: string; can: boolean }>(
      `select r as role, has_table_privilege(r, 'public.gridex_tenant_email_dispatch_readiness_v', 'select') as can
         from unnest(array['anon','authenticated','service_role']) as r order by r`)
    expect(rows).toEqual([{ role: 'anon', can: false }, { role: 'authenticated', can: false }, { role: 'service_role', can: true }])
  })
})
