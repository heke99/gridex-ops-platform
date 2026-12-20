// QB23 (avtalsmallar-plan avsnitt 7): staff can send the customer a copy of the
// archived signed contract, and a staff-uploaded signed PDF is mailed to the
// customer once. No existing mail event fits (contract.package_sent is the
// AVT-021 delivery at signing, with the terms), so the copy has its own event,
// contract.copy_sent: a Swedish default text, a rule and template per company
// (migration 20261219760000, a company's saved template or rule is never
// overwritten) and a row in the dispatch readiness view (20261219761000, same
// columns, security_invoker and grants). PGlite with the real DDL; two companies.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CANONICAL_EMAIL_EVENT_LABELS, DEFAULT_EMAIL_EVENT_RULES } from '@/lib/email/emailEvents'
import { DEFAULT_EMAIL_TEMPLATES, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { EMAIL_EVENT_VARIABLE_CONTRACTS, sampleEmailVariablesForEvent } from '@/lib/email/eventVariableContracts'
import { isLegalOrCritical } from '@/lib/email/sendCompanyEmail'
import { renderEmailTemplate } from '@/lib/email/templateRenderer'

type Row = Record<string, unknown>
const KEY = 'contract.copy_sent'
const read = (name: string) => fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8')
const SEED = read('20261219760000_seed_contract_copy_mail_template.sql')
const VIEW_BEFORE = [read('20261219370000_legal_mail_platform_sender_readiness.sql'), read('20261219710000_email_readiness_contract_delivery_mails.sql')]
const VIEW = read('20261219761000_email_readiness_contract_copy_mail.sql')
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
function schemaPart(source: string) {
  const found = schema.match(new RegExp(source, 's'))
  if (!found) throw new Error(`Missing ${source}`)
  return found[0]
}
const defaultTemplate = () => DEFAULT_EMAIL_TEMPLATES.find((row) => row.template_key === KEY)

describe('the contract.copy_sent registry', () => {
  it('has a label, a rule, a Swedish default template and a variable contract', () => {
    expect(CANONICAL_EMAIL_EVENT_LABELS[KEY]).toBe('Kopia av signerat avtal')
    expect(DEFAULT_EMAIL_EVENT_RULES).toContainEqual({ event_key: KEY, template_key: KEY })
    expect(defaultTemplate()).toMatchObject({ name: 'Kopia av signerat avtal', subject: 'Kopia av ditt signerade avtal {{contract_name}} ({{contract_number}})' })
    expect(EMAIL_EVENT_VARIABLE_CONTRACTS[KEY as keyof typeof EMAIL_EVENT_VARIABLE_CONTRACTS]).toMatchObject({
      eventKey: KEY, templateKey: KEY,
      required: ['customer_name', 'company_name', 'contract_name', 'contract_number', 'agreement_pdf_note', 'support_email'],
      optional: ['first_name', 'last_name', 'customer_number', 'signed_at', 'portal_url'],
    })
  })

  it('is legal/critical mail, like the package mail at signing', () => {
    expect(isLegalOrCritical({ eventKey: KEY, templateKey: KEY })).toBe(true)
  })

  it('renders the default text with the contract and the PDF note', () => {
    const row = defaultTemplate()!
    const template = { ...row, id: 'default', company_id: A, language: 'sv', is_active: true, created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z' } as CompanyEmailTemplate
    const rendered = renderEmailTemplate(template, { ...sampleEmailVariablesForEvent(KEY), contract_name: 'Fastpris 12', contract_number: 'AVT-1', agreement_pdf_note: 'Ditt signerade avtal bifogas som PDF.' }, { eventKey: KEY })
    expect(rendered.subject).toBe('Kopia av ditt signerade avtal Fastpris 12 (AVT-1)')
    expect(rendered.text).toContain('Ditt signerade avtal bifogas som PDF.')
    expect(rendered.html).toContain('Ditt signerade avtal bifogas som PDF.')
  })
})

describe('migration 20261219760000 seeds the template and rule per company', () => {
  let db: PGlite
  const templates = async (companyId: string) => (await db.query<Row>(
    `select template_key, name, subject, body_html, body_text, language, is_active from company_email_templates where company_id = $1 and template_key = $2`, [companyId, KEY])).rows
  const rules = async (companyId: string) => (await db.query<Row>(
    `select event_key, template_key, enabled, is_active from email_event_rules where company_id = $1 and event_key = $2`, [companyId, KEY])).rows

  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`create table public.companies (id uuid primary key, name text not null);`)
    await db.exec(schemaPart(String.raw`CREATE TABLE public\.company_email_templates \(.*?\n\);`))
    await db.exec(schemaPart(String.raw`CREATE TABLE public\.email_event_rules \(.*?\n\);`))
    await db.exec(schemaPart(String.raw`ALTER TABLE ONLY public\.company_email_templates\s+ADD CONSTRAINT company_email_templates_company_id_template_key_language_key [^;]*;`))
    await db.exec(schemaPart(String.raw`ALTER TABLE ONLY public\.email_event_rules\s+ADD CONSTRAINT email_event_rules_company_id_event_key_template_key_key [^;]*;`))
    await db.query(`insert into companies values ($1, 'Elbolaget A'), ($2, 'Elbolaget B')`, [A, B])
    // Company A already saved its own copy text (inactive) and turned the rule off.
    await db.query(`insert into company_email_templates (company_id, template_key, name, subject, body_html, body_text, is_active)
      values ($1, $2, 'A egen', 'A-ÄMNE', '<p>A {{customer_name}}</p>', 'A {{customer_name}}', false)`, [A, KEY])
    await db.query(`insert into email_event_rules (company_id, event_key, template_key, enabled, is_active) values ($1, $2, $2, false, true)`, [A, KEY])
    await db.exec(SEED)
  }, 60_000)
  afterAll(async () => { await db?.close() })

  it('company B gets the default text exactly, active, in Swedish, and an enabled rule', async () => {
    const row = defaultTemplate()!
    expect(await templates(B)).toEqual([{ template_key: KEY, name: row.name, subject: row.subject, body_html: row.body_html, body_text: row.body_text, language: 'sv', is_active: true }])
    expect(await rules(B)).toEqual([{ event_key: KEY, template_key: KEY, enabled: true, is_active: true }])
  })

  it('company A keeps its own saved template and its turned-off rule', async () => {
    expect(await templates(A)).toEqual([expect.objectContaining({ name: 'A egen', subject: 'A-ÄMNE', is_active: false })])
    expect(await rules(A)).toEqual([expect.objectContaining({ enabled: false })])
  })

  it('a second run changes nothing', async () => {
    const before = JSON.stringify([await templates(A), await templates(B), await rules(A), await rules(B)])
    await db.exec(SEED)
    expect(JSON.stringify([await templates(A), await templates(B), await rules(A), await rules(B)])).toBe(before)
  })
})

describe('migration 20261219761000 lists the copy in the dispatch readiness view', () => {
  let db: PGlite
  let columnsBefore: Row[] = []
  let eventsBefore: string[] = []
  const viewColumns = async () => (await db.query<Row>(`select column_name, data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'gridex_tenant_email_dispatch_readiness_v' order by ordinal_position`)).rows
  const events = async (companyId: string) => (await db.query<{ event_key: string }>(
    `select event_key from public.gridex_tenant_email_dispatch_readiness_v where company_id = $1 order by event_key`, [companyId])).rows.map((row) => row.event_key)
  const readiness = async (companyId: string) => (await db.query<Row & { issues: string[] }>(
    `select can_send, legal_or_critical, requires_platform_fallback, issues, template_id from public.gridex_tenant_email_dispatch_readiness_v where company_id = $1 and event_key = $2`, [companyId, KEY])).rows
  const seedTemplate = (companyId: string, body: string) => db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
    values ($1, $2, 'sv', $2, 'Ämne', $3, $3, true)`, [companyId, KEY, body])

  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create table public.companies (id uuid primary key, name text not null, legal_company_id uuid);
      create table public.email_event_rules (company_id uuid, event_key text, template_key text, enabled boolean, is_active boolean, updated_at timestamptz default now());
      create table public.company_email_templates (id uuid primary key default gen_random_uuid(), company_id uuid, template_key text, language text,
        name text, subject text, body_html text, body_text text, is_active boolean, updated_at timestamptz default now());`)
    await db.exec(schemaPart(String.raw`CREATE TABLE public\.company_email_settings \(.*?\n\);`))
    for (const sql of VIEW_BEFORE) await db.exec(sql)
    columnsBefore = await viewColumns()
    await db.exec(`insert into public.companies(id, name) values ('${A}', 'X')`)
    eventsBefore = await events(A)
    await db.exec(`delete from public.companies`)
    await db.exec(VIEW)
  }, 60_000)
  afterAll(async () => { await db?.close() })

  beforeEach(async () => {
    await db.exec(`delete from public.company_email_settings; delete from public.company_email_templates;
      delete from public.email_event_rules; delete from public.companies;
      insert into public.companies(id, name) values ('${A}', 'Elbolaget A'), ('${B}', 'Elbolaget B');
      insert into public.company_email_settings(company_id, sender_name, sender_email, domain, verification_status, sender_mode, fallback_allowed, is_active) values
        ('${A}', 'Kundtjänst A', 'kundtjanst@bolaget-a.se', 'bolaget-a.se', 'pending_dns', 'fallback_platform_sender', true, true),
        ('${B}', 'Kundtjänst B', 'kundtjanst@bolaget-b.se', 'bolaget-b.se', 'verified', 'verified_domain', true, true);`)
  })

  it('was missing before; now listed once per company beside every earlier event', async () => {
    expect(eventsBefore).not.toContain(KEY)
    expect(await events(A)).toEqual([...eventsBefore, KEY].sort())
    expect(await events(B)).toEqual([...eventsBefore, KEY].sort())
  })

  it('is legal/critical: platform sender for A, own sender for B, each with its own template', async () => {
    await seedTemplate(A, '<p>Hej {{customer_name}} {{agreement_pdf_note}}</p>')
    await seedTemplate(B, '<p>Hej {{customer_name}}</p>')
    const [[a], [b]] = [await readiness(A), await readiness(B)]
    expect(a).toMatchObject({ legal_or_critical: true, can_send: true, requires_platform_fallback: true })
    expect(b).toMatchObject({ legal_or_critical: true, can_send: true, requires_platform_fallback: false })
    expect(a.template_id).not.toBe(b.template_id)
  })

  it('accepts exactly the variables of the application contract', async () => {
    const contract = EMAIL_EVENT_VARIABLE_CONTRACTS[KEY as keyof typeof EMAIL_EVENT_VARIABLE_CONTRACTS]
    await seedTemplate(A, [...contract.required, ...contract.optional].map((name) => `{{${name}}}`).join(' '))
    expect((await readiness(A))[0]).toMatchObject({ can_send: true })
    await db.exec(`delete from public.company_email_templates`)
    await seedTemplate(A, '{{customer_name}} {{legal_versions_summary}}')
    const [row] = await readiness(A)
    expect(row.can_send).toBe(false)
    expect(row.issues.join(' ')).toMatch(/variabelkontrakt är ogiltigt: legal_versions_summary/)
  })

  it('a turned-off rule stops it; a company without the template cannot send', async () => {
    await seedTemplate(B, '<p>{{agreement_pdf_note}}</p>')
    await db.exec(`insert into public.email_event_rules(company_id, event_key, template_key, enabled, is_active) values ('${B}', '${KEY}', '${KEY}', false, true)`)
    expect((await readiness(B))[0].issues).toContain('Utskicket är avstängt')
    expect((await readiness(A))[0]).toMatchObject({ can_send: false, template_id: null })
  })

  it('keeps the same columns in the same order, security_invoker and service_role-only reads', async () => {
    expect(columnsBefore.length).toBeGreaterThan(0)
    expect(await viewColumns()).toEqual(columnsBefore)
    const { rows } = await db.query<{ reloptions: string[] }>(`select reloptions from pg_class where oid = 'public.gridex_tenant_email_dispatch_readiness_v'::regclass`)
    expect(rows[0].reloptions).toContain('security_invoker=true')
    const grants = await db.query<Row>(`select r as role, has_table_privilege(r, 'public.gridex_tenant_email_dispatch_readiness_v', 'select') as can
      from unnest(array['anon','authenticated','service_role']) as r order by r`)
    expect(grants.rows).toEqual([{ role: 'anon', can: false }, { role: 'authenticated', can: false }, { role: 'service_role', can: true }])
  })
})
