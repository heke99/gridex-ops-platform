// QB23 (owner request 2026-12-20): the renewal and end notice mails. Three new events
// (contract.renewal_information, contract.term_end_reminder, contract.renewal_confirmation)
// with Swedish defaults, rules, labels and variable contracts, and a new default for
// contract.end_information with the price and notice period after the end. Every default
// renders with all its facts and never with an empty fact; a saved earlier end_information
// text still renders. Migration 20261222791000 seeds the templates and rules per company
// (never over a saved one) and moves only unchanged earlier end_information rows to the new
// default; 20261222792000 lists the three events in the dispatch readiness view. PGlite with
// the real DDL; two companies.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CANONICAL_EMAIL_EVENT_LABELS, DEFAULT_EMAIL_EVENT_RULES } from '@/lib/email/emailEvents'
import { DEFAULT_EMAIL_TEMPLATES, type CompanyEmailTemplate } from '@/lib/email/emailTemplates'
import { EMAIL_EVENT_VARIABLE_CONTRACTS, emailEventRequiredVariables, sampleEmailVariablesForEvent } from '@/lib/email/eventVariableContracts'
import { renderEmailTemplate, validateEmailTemplateVariableContract } from '@/lib/email/templateRenderer'
import {
  CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE,
  CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES,
  PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE,
  PREVIOUS_CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES,
} from '@/lib/email/contractRenewalEmails'

type Row = Record<string, unknown>
const NEW_KEYS = ['contract.renewal_information', 'contract.term_end_reminder', 'contract.renewal_confirmation'] as const
const ALL_KEYS = [...NEW_KEYS, 'contract.end_information'] as const
const FACTS = ['term_end_date', 'contract_form_text', 'binding_text', 'after_term_text', 'price_after_term', 'notice_period_text',
  'termination_text', 'customer_service_contact'] as const
const read = (name: string) => fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', name), 'utf8')
const SEED = read('20261222791000_seed_contract_renewal_mail_templates.sql')
const NEW_TEXTS = read('20261222881000_contract_renewal_mail_templates_price_reason_summary.sql')
const VIEW_BEFORE = [read('20261222370000_legal_mail_platform_sender_readiness.sql'), read('20261222710000_email_readiness_contract_delivery_mails.sql'),
  read('20261222761000_email_readiness_contract_copy_mail.sql')]
const VIEW = read('20261222792000_email_readiness_contract_renewal_mails.sql')
const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'b0000000-0000-4000-8000-00000000000b'
function schemaPart(source: string) {
  const found = schema.match(new RegExp(source, 's'))
  if (!found) throw new Error(`Missing ${source}`)
  return found[0]
}
const asTemplate = (row: { template_key: string; name: string; subject: string; body_html: string; body_text: string }): CompanyEmailTemplate =>
  ({ ...row, id: 'default', company_id: A, language: 'sv', is_active: true, created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z' })
const defaultTemplate = (key: string) => DEFAULT_EMAIL_TEMPLATES.find((row) => row.template_key === key)!

describe('the renewal and end notice registry', () => {
  it('has a label, a rule, a Swedish default and a variable contract for each new event', () => {
    expect(CANONICAL_EMAIL_EVENT_LABELS).toMatchObject({
      'contract.renewal_information': 'Information inför bindningstidens slut',
      'contract.term_end_reminder': 'Påminnelse inför avtalets slut',
      'contract.renewal_confirmation': 'Avtalet fortsätter efter bindningstiden',
    })
    for (const key of NEW_KEYS) {
      expect(DEFAULT_EMAIL_EVENT_RULES).toContainEqual({ event_key: key, template_key: key })
      expect(defaultTemplate(key)).toBeDefined()
      expect(EMAIL_EVENT_VARIABLE_CONTRACTS[key]).toMatchObject({ eventKey: key, templateKey: key })
    }
    expect(defaultTemplate('contract.end_information')).toEqual(CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE)
    expect(DEFAULT_EMAIL_TEMPLATES.filter((row) => row.template_key === 'contract.end_information')).toHaveLength(1)
  })

  it('renders every default with all facts, no placeholder left and no empty value', () => {
    for (const key of ALL_KEYS) {
      const rendered = renderEmailTemplate(asTemplate(defaultTemplate(key)), sampleEmailVariablesForEvent(key), { eventKey: key })
      for (const part of [rendered.subject, rendered.html, rendered.text]) {
        expect(part, key).not.toMatch(/\{\{|\}\}|undefined|null|XXX|\(\)|: \.|<strong><\/strong>/)
      }
      expect(rendered.text, key).toContain('1 mars 2027')
      expect(rendered.text, key).toContain('e-post support@example.invalid')
      if (key !== 'contract.term_end_reminder') expect(rendered.text, key).toContain('Priserna anges inklusive moms (25 %)')
    }
  })

  it('stops instead of printing an empty fact', () => {
    for (const key of ALL_KEYS) {
      const template = asTemplate(defaultTemplate(key))
      const required = emailEventRequiredVariables(key)
      const used = validateEmailTemplateVariableContract(template, key)
      for (const fact of FACTS) {
        if (!used.includes(fact)) continue
        expect(required.has(fact), `${key}:${fact}`).toBe(true)
        const variables = { ...sampleEmailVariablesForEvent(key), [fact]: '  ' }
        expect(() => renderEmailTemplate(template, variables, { eventKey: key }), `${key}:${fact}`)
          .toThrow(`email_template_required_variable_missing:${key}:${fact}`)
      }
    }
  })

  it('the earlier contract.end_information text a company may have saved still renders', () => {
    const rendered = renderEmailTemplate(asTemplate(PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE),
      sampleEmailVariablesForEvent('contract.end_information'), { eventKey: 'contract.end_information' })
    expect(rendered.subject).toBe('Ditt elavtal hos Exempel Energi AB upphör 2027-05-01')
  })

  it('names the 12 kap. 11 and 15 §§ facts: end date, what follows, price, notice period, termination and summary', () => {
    const information = defaultTemplate('contract.renewal_information')
    for (const fact of [...FACTS, 'terms_summary_text']) expect(information.body_html).toContain(`{{${fact}}}`)
    const confirmation = defaultTemplate('contract.renewal_confirmation')
    for (const fact of ['after_term_text', 'price_after_term', 'notice_period_text', 'termination_text', 'terms_summary_text']) {
      expect(confirmation.body_text).toContain(`{{${fact}}}`)
    }
  })
})

describe('N11/N14: the notice of a new price reads as one', () => {
  it('has its own sections for the price, the right to terminate, doing nothing and the summary, one item per line', () => {
    const rendered = renderEmailTemplate(asTemplate(defaultTemplate('contract.renewal_information')),
      sampleEmailVariablesForEvent('contract.renewal_information'), { eventKey: 'contract.renewal_information' })
    const order = ['Pris och villkor efter bindningstiden', 'Din rätt att säga upp avtalet', 'Om du inte gör något', 'Avtalssammanfattning']
    const at = order.map((heading) => rendered.html.indexOf(`<h3>${heading}</h3>`))
    expect(at.every((position, index) => position > (at[index - 1] ?? -1))).toBe(true)
    expect(rendered.html).toContain('<p style="white-space:pre-line">Elleverantör: ')
    expect(rendered.text).toMatch(/AVTALSSAMMANFATTNING\nElleverantör: .*\nElavtal: /)
  })
})

describe('migration 20261222791000 seeds the renewal templates and moves the earlier end_information default', () => {
  let db: PGlite
  let seeded: Row[] = []
  const templates = async (companyId: string, key: string) => (await db.query<Row>(
    `select template_key, name, subject, body_html, body_text, language, is_active from company_email_templates
      where company_id = $1 and template_key = $2`, [companyId, key])).rows
  const rules = async (companyId: string) => (await db.query<Row>(
    `select event_key, enabled from email_event_rules where company_id = $1 order by event_key`, [companyId])).rows

  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`create table public.companies (id uuid primary key, name text not null);`)
    await db.exec(schemaPart(String.raw`CREATE TABLE public\.company_email_templates \(.*?\n\);`))
    await db.exec(schemaPart(String.raw`CREATE TABLE public\.email_event_rules \(.*?\n\);`))
    await db.exec(schemaPart(String.raw`ALTER TABLE ONLY public\.company_email_templates\s+ADD CONSTRAINT company_email_templates_company_id_template_key_language_key [^;]*;`))
    await db.exec(schemaPart(String.raw`ALTER TABLE ONLY public\.email_event_rules\s+ADD CONSTRAINT email_event_rules_company_id_event_key_template_key_key [^;]*;`))
    await db.query(`insert into companies values ($1, 'Elbolaget A'), ($2, 'Elbolaget B')`, [A, B])
    const earlier = PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE
    // A: the earlier end_information default unchanged; its own renewal text (inactive) and a turned-off rule.
    await db.query(`insert into company_email_templates (company_id, template_key, name, subject, body_html, body_text)
      values ($1, 'contract.end_information', $2, $3, $4, $5)`, [A, earlier.name, earlier.subject, earlier.body_html, earlier.body_text])
    await db.query(`insert into company_email_templates (company_id, template_key, name, subject, body_html, body_text, is_active)
      values ($1, 'contract.renewal_information', 'A egen', 'A-ÄMNE', '<p>A {{customer_name}}</p>', 'A {{customer_name}}', false)`, [A])
    await db.query(`insert into email_event_rules (company_id, event_key, template_key, enabled, is_active)
      values ($1, 'contract.renewal_information', 'contract.renewal_information', false, true)`, [A])
    // B edited its end_information text.
    await db.query(`insert into company_email_templates (company_id, template_key, name, subject, body_html, body_text)
      values ($1, 'contract.end_information', $2, 'B egen rad', $3, $4)`, [B, earlier.name, earlier.body_html, earlier.body_text])
    await db.exec(SEED)
    // B keeps the seeded information text; its confirmation is edited after the seed.
    await db.query(`update company_email_templates set subject = 'B egen bekräftelse' where company_id = $1 and template_key = 'contract.renewal_confirmation'`, [B])
    seeded = [...await templates(B, 'contract.renewal_information'), ...await templates(B, 'contract.renewal_confirmation')]
    await db.exec(NEW_TEXTS)
    await db.exec(NEW_TEXTS)
  }, 60_000)
  afterAll(async () => { await db?.close() })

  it('gives B the three defaults exactly, active and in Swedish, with enabled rules', async () => {
    const [information, reminder] = CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES
    const [seededInformation, seededConfirmation] = PREVIOUS_CONTRACT_RENEWAL_DEFAULT_EMAIL_TEMPLATES
    expect(seeded).toEqual([{ ...seededInformation, language: 'sv', is_active: true },
      { ...seededConfirmation, subject: 'B egen bekräftelse', language: 'sv', is_active: true }])
    // 20261222881000: the unchanged default gets the new text; the edited confirmation is untouched.
    for (const row of [information, reminder]) expect(await templates(B, row.template_key)).toEqual([{ ...row, language: 'sv', is_active: true }])
    expect(await templates(B, 'contract.renewal_confirmation')).toEqual([seeded[1]])
    expect(await rules(B)).toEqual(NEW_KEYS.map((key) => ({ event_key: key, enabled: true })).sort((x, y) => x.event_key.localeCompare(y.event_key)))
  })

  it('keeps A\'s own template and turned-off rule; moves only A\'s unchanged earlier end_information', async () => {
    expect(await templates(A, 'contract.renewal_information')).toEqual([expect.objectContaining({ name: 'A egen', is_active: false })])
    expect((await rules(A)).find((row) => row.event_key === 'contract.renewal_information')).toEqual({ event_key: 'contract.renewal_information', enabled: false })
    const next = CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE
    expect(await templates(A, 'contract.end_information')).toEqual([{ template_key: next.template_key, name: next.name, subject: next.subject,
      body_html: next.body_html, body_text: next.body_text, language: 'sv', is_active: true }])
    expect(await templates(B, 'contract.end_information')).toEqual([expect.objectContaining({ subject: 'B egen rad',
      body_html: PREVIOUS_CONTRACT_END_INFORMATION_DEFAULT_TEMPLATE.body_html })])
  })

  it('a second run changes nothing', async () => {
    const snapshot = async () => JSON.stringify([await templates(A, 'contract.end_information'), await templates(B, 'contract.renewal_confirmation'),
      await rules(A), await rules(B)])
    const before = await snapshot()
    await db.exec(SEED)
    expect(await snapshot()).toBe(before)
  })
})

describe('migration 20261222792000 lists the renewal mails in the dispatch readiness view', () => {
  let db: PGlite
  let columnsBefore: Row[] = []
  let eventsBefore: string[] = []
  const viewColumns = async () => (await db.query<Row>(`select column_name, data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'gridex_tenant_email_dispatch_readiness_v' order by ordinal_position`)).rows
  const events = async (companyId: string) => (await db.query<{ event_key: string }>(
    `select event_key from public.gridex_tenant_email_dispatch_readiness_v where company_id = $1 order by event_key`, [companyId])).rows.map((row) => row.event_key)
  const readiness = async (companyId: string, key: string) => (await db.query<Row & { issues: string[] }>(
    `select can_send, legal_or_critical, requires_platform_fallback, issues, template_id from public.gridex_tenant_email_dispatch_readiness_v
      where company_id = $1 and event_key = $2`, [companyId, key])).rows
  const seedTemplate = (companyId: string, key: string, body: string) => db.query(`insert into public.company_email_templates(company_id, template_key, language, name, subject, body_html, body_text, is_active)
    values ($1, $2, 'sv', $2, 'Ämne', $3, $3, true)`, [companyId, key, body])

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
    for (const key of NEW_KEYS) expect(eventsBefore).not.toContain(key)
    expect(await events(A)).toEqual([...eventsBefore, ...NEW_KEYS].sort())
    expect(await events(B)).toEqual([...eventsBefore, ...NEW_KEYS].sort())
  })

  it('information and confirmation are legal mail, the reminder is not; each company reads its own template', async () => {
    for (const key of NEW_KEYS) {
      await seedTemplate(A, key, '<p>Hej {{customer_name}} {{term_end_date}}</p>')
      await seedTemplate(B, key, '<p>Hej {{customer_name}}</p>')
      const [[a], [b]] = [await readiness(A, key), await readiness(B, key)]
      expect(a.legal_or_critical).toBe(key !== 'contract.term_end_reminder')
      expect(b).toMatchObject({ can_send: true, requires_platform_fallback: false })
      expect(a.template_id).not.toBe(b.template_id)
    }
  })

  it('accepts exactly the variables of the application contract', async () => {
    for (const key of NEW_KEYS) {
      const contract = EMAIL_EVENT_VARIABLE_CONTRACTS[key]
      await seedTemplate(B, key, [...contract.required, ...contract.optional].map((name) => `{{${name}}}`).join(' '))
      expect((await readiness(B, key))[0], key).toMatchObject({ can_send: true })
    }
    await db.exec(`delete from public.company_email_templates`)
    await seedTemplate(B, 'contract.renewal_information', '{{customer_name}} {{legal_versions_summary}}')
    const [row] = await readiness(B, 'contract.renewal_information')
    expect(row.can_send).toBe(false)
    expect(row.issues.join(' ')).toMatch(/variabelkontrakt är ogiltigt: legal_versions_summary/)
  })

  it('keeps the same columns in the same order, security_invoker and service_role-only reads', async () => {
    expect(columnsBefore.length).toBeGreaterThan(0)
    expect(await viewColumns()).toEqual(columnsBefore)
    const options = (await db.query<{ reloptions: string[] | null }>(`select reloptions from pg_class where relname = 'gridex_tenant_email_dispatch_readiness_v'`)).rows[0]
    expect(options.reloptions).toContain('security_invoker=true')
    const grants = (await db.query<{ grantee: string }>(`select grantee from information_schema.role_table_grants
      where table_name = 'gridex_tenant_email_dispatch_readiness_v' and privilege_type = 'SELECT' order by grantee`)).rows.map((row) => row.grantee)
    expect(grants).toContain('service_role')
    expect(grants).not.toContain('anon')
    expect(grants).not.toContain('authenticated')
  })
})
