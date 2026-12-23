// Owner decision 2026-12-20 ("Alla kundmejl"): customer mail goes only from the company's own
// verified sender. Migration 20261231801000 makes both readiness views say so and, through
// can_send, the online-signature guard. PGlite with company_email_settings DDL from
// supabase/schema.sql, minimal companies/rules/templates/signature-request tables, the previous
// view migrations (20261231370000 for the guard function, 20261231792000 for the dispatch view (761000 plus the renewal notices),
// the event view as 20260616205000 left it) and the new one. "Gridex El AB" (A) is verified,
// "gridex el 2" (B) is not and still allows the platform sender. Fixture data only.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/creditNoteEmails'

const schema = readFileSync('supabase/schema.sql', 'utf8')
const guard = readFileSync('supabase/migrations/20261231370000_legal_mail_platform_sender_readiness.sql', 'utf8')
const previous = readFileSync('supabase/migrations/20261231792000_email_readiness_contract_renewal_mails.sql', 'utf8')
const dispatcher = readFileSync('supabase/migrations/20260616205000_tenant_email_outbox_dispatcher.sql', 'utf8')
const migration = readFileSync('supabase/migrations/20261231801000_verified_sender_customer_mail_readiness_views.sql', 'utf8')
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const ISSUE = 'Kundmejl kräver verifierad avsändare: utskicket väntar tills bolagets domän är verifierad'
let db: PGlite
let dispatchColumnsBefore: Array<{ column_name: string; data_type: string }> = []
let eventColumnsBefore: Array<{ column_name: string; data_type: string }> = []
let eventsBefore: string[] = []
let creditNoteBefore: unknown = null

function settingsDdl() {
  const found = schema.match(/CREATE TABLE public\.company_email_settings \([\s\S]*?\n\);/)?.[0]
  if (!found) throw new Error('company_email_settings DDL missing from schema.sql')
  return found
}

function eventViewDdl() {
  const found = dispatcher.match(/create or replace view public\.tenant_event_mail_readiness_v as[\s\S]*?from base;/)?.[0]
  if (!found) throw new Error('tenant_event_mail_readiness_v definition missing from 20260616205000')
  return found
}

async function columns(view: string) {
  const { rows } = await db.query<{ column_name: string; data_type: string }>(
    `select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [view])
  return rows
}

type Dispatch = { event_key: string; can_send: boolean; requires_platform_fallback: boolean; fallback_allowed: boolean; issues: string[] }
async function dispatch(companyId: string, eventKey: string) {
  const { rows } = await db.query<Dispatch>(
    `select event_key, can_send, requires_platform_fallback, fallback_allowed, issues from public.gridex_tenant_email_dispatch_readiness_v
      where company_id = $1 and event_key = $2`, [companyId, eventKey])
  return rows[0]
}

type EventReadiness = { can_send_customer_mail: boolean; blockers: string[]; fallback_allowed: boolean }
async function eventReadiness(companyId: string) {
  const { rows } = await db.query<EventReadiness>(
    'select can_send_customer_mail, blockers, fallback_allowed from public.tenant_event_mail_readiness_v where company_id = $1', [companyId])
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
    create table public.companies (id uuid primary key, name text not null, legal_company_id uuid, primary_contact_email text, support_email text);
    create table public.email_event_rules (id uuid primary key default gen_random_uuid(), company_id uuid, event_key text, template_key text,
      enabled boolean, is_active boolean, updated_at timestamptz default now());
    create table public.company_email_templates (id uuid primary key default gen_random_uuid(), company_id uuid, template_key text, language text,
      name text, subject text, body_html text, body_text text, is_active boolean, updated_at timestamptz default now());
    create table public.customer_contract_signature_requests (id uuid primary key default gen_random_uuid(), company_id uuid not null);`)
  await db.exec(settingsDdl())
  await db.exec(guard)
  await db.exec(previous)
  await db.exec(eventViewDdl())
  await db.exec(`alter view public.tenant_event_mail_readiness_v set (security_invoker = true);
    revoke all on table public.tenant_event_mail_readiness_v from public, anon, authenticated;
    grant select on table public.tenant_event_mail_readiness_v to service_role;
    create trigger customer_contract_signature_requests_email_readiness_tg
      before insert on public.customer_contract_signature_requests
      for each row execute function public.gridex_require_signature_tenant_email_readiness_v1();`)
  dispatchColumnsBefore = await columns('gridex_tenant_email_dispatch_readiness_v')
  eventColumnsBefore = await columns('tenant_event_mail_readiness_v')
  await db.exec(`insert into public.companies(id, name) values ('${A}', 'X')`)
  eventsBefore = (await db.query<{ event_key: string }>('select event_key from public.gridex_tenant_email_dispatch_readiness_v order by event_key')).rows.map((r) => r.event_key)
  await db.exec('delete from public.companies')
  await db.exec(migration)
  // The latest definition: only {{withdrawal_url}} in the withdrawal information is added.
  await db.exec(readFileSync('supabase/migrations/20261231874000_email_readiness_withdrawal_link.sql', 'utf8'))
  await db.exec(`insert into public.companies(id, name) values ('${A}', 'X')`)
  creditNoteBefore = await dispatch(A, 'invoice.credit_note_issued')
  await db.exec('delete from public.companies')
  await db.exec(readFileSync('supabase/migrations/20261231891100_email_readiness_credit_note_mail.sql', 'utf8'))
})
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec(`delete from public.customer_contract_signature_requests; delete from public.company_email_settings;
    delete from public.company_email_templates; delete from public.email_event_rules; delete from public.companies;
    insert into public.companies(id, name, support_email) values ('${A}', 'Gridex El AB', 'support@gridex-el.example'), ('${B}', 'gridex el 2', 'support@gridexel2.example');
    insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, sender_mode, fallback_allowed, is_active) values
      ('${A}', 'Kundtjänst Gridex El', 'kundtjanst@gridex-el.example', 'gridex-el.example', 'verified', 'verified_domain', true, true),
      ('${B}', 'Kundtjänst gridex el 2', 'kundtjanst@gridexel2.example', 'gridexel2.example', 'pending_dns', 'fallback_platform_sender', true, true);`)
  for (const company of [A, B]) {
    for (const key of ['contract.confirmation_sent', 'contract.copy_sent', 'contract.application_received', 'contract.renewal_information', 'contract.renewal_confirmation']) {
      await db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
        values ($1, $2, 'sv', $2, 'Ämne', '<p>Hej {{customer_name}}</p>', 'Hej {{customer_name}}', true)`, [company, key])
      await db.query(`insert into public.email_event_rules(company_id, event_key, template_key, enabled, is_active) values ($1, $2, $2, true, true)`, [company, key])
    }
  }
})

describe('gridex_tenant_email_dispatch_readiness_v kräver verifierad avsändare', () => {
  it('ett overifierat bolag kan inte skicka kundmejl, inte heller juridiska, och plattformens avsändare används aldrig', async () => {
    for (const key of ['contract.confirmation_sent', 'contract.copy_sent', 'contract.application_received']) {
      const row = await dispatch(B, key)
      expect(row).toMatchObject({ can_send: false, requires_platform_fallback: false, fallback_allowed: true })
      expect(row.issues).toContain(ISSUE)
      expect(row.issues.join(' ')).not.toMatch(/plattformens avsändare/)
    }
  })

  it('förlängningsmejlen (792000) finns kvar som juridiska och kräver verifierad avsändare', async () => {
    for (const key of ['contract.renewal_information', 'contract.renewal_confirmation']) {
      expect(await dispatch(B, key)).toMatchObject({ can_send: false, requires_platform_fallback: false })
      expect((await dispatch(B, key)).issues).toContain(ISSUE)
      expect(await dispatch(A, key)).toMatchObject({ can_send: true, requires_platform_fallback: false })
    }
    const { rows } = await db.query<{ event_key: string; legal_or_critical: boolean }>(
      `select distinct event_key, legal_or_critical from public.gridex_tenant_email_dispatch_readiness_v where event_key like 'contract.renewal_%' or event_key = 'contract.term_end_reminder' order by event_key`)
    expect(rows).toEqual([
      { event_key: 'contract.renewal_confirmation', legal_or_critical: true },
      { event_key: 'contract.renewal_information', legal_or_critical: true },
      { event_key: 'contract.term_end_reminder', legal_or_critical: false },
    ])
  })

  it('kreditnotans mejl finns i vyn från 891100 med standardmallens variabler', async () => {
    expect(creditNoteBefore).toBeUndefined()
    const [template] = CREDIT_NOTE_DEFAULT_EMAIL_TEMPLATES
    const key = template.template_key
    expect(await dispatch(A, key)).toMatchObject({ can_send: false, issues: expect.arrayContaining(['Mailmall saknas']) })
    for (const company of [A, B]) await db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
      values ($1, $2, 'sv', $3, $4, $5, $6, true)`, [company, key, template.name, template.subject, template.body_html, template.body_text])
    expect(await dispatch(A, key)).toMatchObject({ can_send: true, issues: [] })
    expect(await dispatch(B, key)).toMatchObject({ can_send: false, issues: expect.arrayContaining([ISSUE]) })
  })

  it('det verifierade bolaget kan skicka, utan problemrad om avsändaren', async () => {
    for (const key of ['contract.confirmation_sent', 'contract.copy_sent']) {
      const row = await dispatch(A, key)
      expect(row).toMatchObject({ can_send: true, requires_platform_fallback: false })
      expect(row.issues).not.toContain(ISSUE)
    }
  })

  it('en avsändaradress utanför den verifierade domänen räknas inte som verifierad', async () => {
    await db.exec(`update public.company_email_settings set sender_email = 'kundtjanst@annan.example' where company_id = '${A}'`)
    expect(await dispatch(A, 'contract.copy_sent')).toMatchObject({ can_send: false })
  })

  it('behåller alla händelser, contract.copy_sent inräknad, samma kolumner, security_invoker och behörigheter', async () => {
    const after = (await db.query<{ event_key: string }>(`select event_key from public.gridex_tenant_email_dispatch_readiness_v where company_id = '${A}' order by event_key`)).rows.map((r) => r.event_key)
    expect(after).toEqual([...eventsBefore, 'invoice.credit_note_issued'].sort())
    expect(after).toContain('contract.copy_sent')
    for (const key of ['contract.renewal_information', 'contract.term_end_reminder', 'contract.renewal_confirmation']) expect(after).toContain(key)
    expect(await columns('gridex_tenant_email_dispatch_readiness_v')).toEqual(dispatchColumnsBefore)
    const { rows } = await db.query<{ reloptions: string[] | null }>(`select reloptions from pg_class where oid = 'public.gridex_tenant_email_dispatch_readiness_v'::regclass`)
    expect(rows[0].reloptions).toContain('security_invoker=true')
    const grants = await db.query<{ role: string; can: boolean }>(
      `select r as role, has_table_privilege(r, 'public.gridex_tenant_email_dispatch_readiness_v', 'select') as can from unnest(array['anon','authenticated','service_role']) as r order by r`)
    expect(grants.rows).toEqual([{ role: 'anon', can: false }, { role: 'authenticated', can: false }, { role: 'service_role', can: true }])
  })
})

describe('tenant_event_mail_readiness_v kräver verifierad avsändare', () => {
  it('blockeraren verified_sender_required för det overifierade bolaget, inget för det verifierade', async () => {
    const b = await eventReadiness(B)
    expect(b.can_send_customer_mail).toBe(false)
    expect(b.blockers).toEqual(['verified_sender_required'])
    const a = await eventReadiness(A)
    expect(a).toMatchObject({ can_send_customer_mail: true, blockers: [] })
  })

  it('de gamla plattformsblockerarna finns inte kvar, inte heller när plattformens avsändare är avstängd', async () => {
    await db.exec(`update public.company_email_settings set fallback_allowed = false where company_id = '${B}'`)
    expect((await eventReadiness(B)).blockers).toEqual(['verified_sender_required'])
  })

  it('samma kolumner, security_invoker och behörigheter', async () => {
    expect(await columns('tenant_event_mail_readiness_v')).toEqual(eventColumnsBefore)
    const { rows } = await db.query<{ reloptions: string[] | null }>(`select reloptions from pg_class where oid = 'public.tenant_event_mail_readiness_v'::regclass`)
    expect(rows[0].reloptions).toContain('security_invoker=true')
    const grants = await db.query<{ role: string; can: boolean }>(
      `select r as role, has_table_privilege(r, 'public.tenant_event_mail_readiness_v', 'select') as can from unnest(array['anon','authenticated','service_role']) as r order by r`)
    expect(grants.rows).toEqual([{ role: 'anon', can: false }, { role: 'authenticated', can: false }, { role: 'service_role', can: true }])
  })
})

describe('onlinesignering', () => {
  it('the withdrawal information may use the customer link, other mails may not', async () => {
    for (const key of ['contract.cooling_off_sent', 'contract.confirmation_sent']) {
      await db.query(`delete from public.company_email_templates where company_id = $1 and template_key = $2`, [A, key])
      await db.query(`delete from public.email_event_rules where company_id = $1 and event_key = $2`, [A, key])
      await db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
        values ($1, $2, 'sv', $2, 'Ämne', '<p>{{withdrawal_url}}</p>', '{{withdrawal_url}}', true)`, [A, key])
      await db.query(`insert into public.email_event_rules(company_id, event_key, template_key, enabled, is_active) values ($1, $2, $2, true, true)`, [A, key])
    }
    expect((await dispatch(A, 'contract.cooling_off_sent')).issues.join()).not.toContain('variabelkontrakt')
    expect((await dispatch(A, 'contract.confirmation_sent')).issues.join()).toContain('withdrawal_url')
  })

  it('kräver bolagets verifierade avsändare; det andra bolaget påverkas inte', async () => {
    expect(await signatureInsert(B)).toMatch(/online_signature_tenant_legal_email_not_ready/)
    expect(await signatureInsert(A)).toBeNull()
  })
})
