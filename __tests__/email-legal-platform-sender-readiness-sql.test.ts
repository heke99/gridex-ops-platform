// QB7 (owner decision 2026-12-19): legal and critical mail may go from the platform sender when the
// company's domain is not verified. The dispatch readiness view and the online-signature guard run
// in PGlite with company_email_settings DDL from supabase/schema.sql, minimal companies, rules,
// templates and signature-request tables, and migration 20261219370000. Two companies (A
// unverified, B verified) plus C whose platform sender is turned off. Not a full schema replay.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261219370000_legal_mail_platform_sender_readiness.sql', 'utf8')
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const C = 'c0000000-0000-4000-8000-00000000000c'
let db: PGlite

function settingsDdl() {
  const found = schema.match(/CREATE TABLE public\.company_email_settings \([\s\S]*?\n\);/)?.[0]
  if (!found) throw new Error('company_email_settings DDL missing from schema.sql')
  return found
}

type Readiness = { company_id: string; event_key: string; can_send: boolean; requires_platform_fallback: boolean; issues: string[] }

async function readiness(companyId: string, eventKey: string) {
  const { rows } = await db.query<Readiness>(
    'select company_id, event_key, can_send, requires_platform_fallback, issues from public.gridex_tenant_email_dispatch_readiness_v where company_id = $1 and event_key = $2',
    [companyId, eventKey])
  return rows[0]
}

async function signatureInsert(companyId: string) {
  try {
    await db.query('insert into public.customer_contract_signature_requests(company_id) values ($1)', [companyId])
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create table public.companies (id uuid primary key, name text not null, legal_company_id uuid);
    create table public.email_event_rules (company_id uuid, event_key text, template_key text, enabled boolean, is_active boolean, updated_at timestamptz default now());
    create table public.company_email_templates (id uuid primary key default gen_random_uuid(), company_id uuid, template_key text, language text,
      name text, subject text, body_html text, body_text text, is_active boolean, updated_at timestamptz default now());
    create table public.customer_contract_signature_requests (id uuid primary key default gen_random_uuid(), company_id uuid not null);`)
  await db.exec(settingsDdl())
  await db.exec(migration)
  await db.exec(`create trigger customer_contract_signature_requests_email_readiness_tg
    before insert on public.customer_contract_signature_requests
    for each row execute function public.gridex_require_signature_tenant_email_readiness_v1();`)
})
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec(`delete from public.customer_contract_signature_requests; delete from public.company_email_settings;
    delete from public.company_email_templates; delete from public.email_event_rules; delete from public.companies;
    insert into public.companies(id, name) values ('${A}', 'Elbolaget A'), ('${B}', 'Elbolaget B'), ('${C}', 'Elbolaget C');`)
  for (const company of [A, B, C]) {
    await db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
      values ($1, 'contract.confirmation_sent', 'sv', 'Avtalsbekräftelse', 'Ditt avtal', '<p>Hej {{customer_name}}</p>', 'Hej {{customer_name}}', true),
             ($1, 'contract.application_received', 'sv', 'Ansökan mottagen', 'Tack', '<p>Hej {{customer_name}}</p>', 'Hej {{customer_name}}', true)`, [company])
  }
  await db.exec(`insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, sender_mode, fallback_allowed, is_active) values
    ('${A}', 'Kundtjänst A', 'kundtjanst@bolaget-a.se', 'bolaget-a.se', 'pending_dns', 'fallback_platform_sender', true, true),
    ('${B}', 'Kundtjänst B', 'kundtjanst@bolaget-b.se', 'bolaget-b.se', 'verified', 'verified_domain', true, true),
    ('${C}', 'Kundtjänst C', 'kundtjanst@bolaget-c.se', 'bolaget-c.se', 'not_started', 'fallback_platform_sender', false, true)`)
})

describe('juridiska kundmail i databasens beredskapsvy', () => {
  it('bolag utan verifierad domän kan skicka juridiska mejl via plattformens avsändare', async () => {
    expect(await readiness(A, 'contract.confirmation_sent')).toMatchObject({ can_send: true, requires_platform_fallback: true })
    const issues = (await readiness(A, 'contract.confirmation_sent')).issues
    expect(issues.join(' ')).not.toMatch(/kräver verifierad/)
    expect(issues).toContain('Skickas via plattformens avsändare med bolagets svarsadress tills domänen är verifierad')
  })

  it('bolag med verifierad domän skickar från sin egen avsändare, utan plattformens', async () => {
    expect(await readiness(B, 'contract.confirmation_sent')).toMatchObject({ can_send: true, requires_platform_fallback: false })
  })

  it('juridiska och vanliga mejl följer samma regel', async () => {
    for (const company of [A, B, C]) {
      const legal = await readiness(company, 'contract.confirmation_sent')
      const plain = await readiness(company, 'contract.application_received')
      expect([company, legal.can_send, legal.requires_platform_fallback]).toEqual([company, plain.can_send, plain.requires_platform_fallback])
    }
  })

  it('bolag som stängt av plattformens avsändare och saknar verifierad domän kan inte skicka', async () => {
    expect(await readiness(C, 'contract.confirmation_sent')).toMatchObject({ can_send: false, requires_platform_fallback: false })
  })

  it('en verifierad rad vars adress ligger utanför domänen räknas inte som bolagets egen avsändare', async () => {
    await db.exec(`update public.company_email_settings set sender_email = 'kundtjanst@bolaget-a.se' where company_id = '${B}'`)
    expect(await readiness(B, 'contract.confirmation_sent')).toMatchObject({ can_send: true, requires_platform_fallback: true })
  })

  it('avstängd avsändare stoppar juridiska mejl även med verifierad domän', async () => {
    await db.exec(`update public.company_email_settings set is_active = false where company_id = '${B}'`)
    expect(await readiness(B, 'contract.confirmation_sent')).toMatchObject({ can_send: false })
  })
})

describe('signeringslänk kräver att avtalsbekräftelsen kan skickas', () => {
  it('tillåts för bolag utan verifierad domän när plattformens avsändare får användas', async () => {
    expect(await signatureInsert(A)).toBeNull()
    expect(await signatureInsert(B)).toBeNull()
  })

  it('stoppas när ingen avsändare kan skicka bekräftelsen', async () => {
    expect(await signatureInsert(C)).toMatch(/online_signature_tenant_legal_email_not_ready/)
  })

  it('stoppas när bekräftelseregeln är avstängd', async () => {
    await db.exec(`insert into public.email_event_rules(company_id, event_key, template_key, enabled, is_active)
      values ('${A}', 'contract.confirmation_sent', 'contract.confirmation_sent', false, true)`)
    expect(await signatureInsert(A)).toMatch(/online_signature_tenant_legal_email_not_ready/)
  })
})
