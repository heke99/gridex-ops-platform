// Samlad åtgärdsplan 2026-12-19, avsnitt 13, rad 3v: the template
// withdrawal.portal_late_notice showed as a missing optional template until each
// company saved its templates again. Like every other default template, each
// company now has its own row: migration 20261224611000 seeds the late notice
// and the two new AVT-021 deliveries (contract.summary_sent, contract.package_sent),
// with their event rules, for every existing company, and never overwrites a
// template or rule a company has saved. Run on PGlite with the real table DDL
// and unique keys; two companies. The readiness check then reads those rows.
import fs from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown }))

vi.mock('@/lib/customer-operations/automationConfig', () => ({ validateAutomationUserConfig: async () => ({ ok: true }) }))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: () => ({ limit: async () => ({ data: [{ verification_status: 'verified', is_active: true, sender_mode: 'verified_domain',
    fallback_allowed: true, sender_email: 'kund@bolag.test', sender_name: 'Bolag', domain: 'bolag.test' }], error: null }) }),
}))
vi.mock('@/lib/supabase/service', () => {
  // Only the two tables the template checks read come from PGlite; the rest are present and ready.
  function from(table: string) {
    const filters: Array<[string, unknown]> = []
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
      or: () => query,
      limit: () => query,
      then: async (resolve: (value: unknown) => unknown) => {
        if (table !== 'company_email_templates' && table !== 'email_event_rules') return resolve({ data: [{ id: 'ready' }], error: null })
        const params = filters.map(([, value]) => value)
        const where = filters.map(([column], index) => `${column} = $${index + 1}`).join(' AND ')
        const rows = (await (port.db as PGlite).query<Row>(`SELECT * FROM public.${table}${where ? ` WHERE ${where}` : ''}`, params)).rows
        return resolve({ data: rows, error: null })
      },
    }
    return query
  }
  return { supabaseService: { from, rpc: async () => ({ data: { ready: true }, error: null }) } }
})

import { DEFAULT_EMAIL_TEMPLATES } from '@/lib/email/emailTemplates'
import { DEFAULT_EMAIL_EVENT_RULES } from '@/lib/email/emailEvents'
import { evaluateCustomerApplicationAutomationReadiness } from '@/lib/website/customerApplicationAutomationReadiness'

const db = () => port.db as PGlite
const MIGRATION = fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261224611000_seed_withdrawal_and_contract_delivery_templates.sql'), 'utf8')
const A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000b2'
const NEW_KEYS = ['withdrawal.portal_late_notice', 'contract.summary_sent', 'contract.package_sent']

function schemaPart(source: string) {
  const pattern = new RegExp(source, 's')
  const schema = fs.readFileSync(path.join(process.cwd(), 'supabase', 'schema.sql'), 'utf8')
  const found = schema.match(pattern)
  if (!found) throw new Error(`Missing ${pattern}`)
  return found[0]
}

const templates = async (companyId: string) => (await db().query<Row>(
  `SELECT template_key, name, subject, body_html, body_text, language, is_active FROM company_email_templates WHERE company_id = $1 ORDER BY template_key`, [companyId])).rows
const rules = async (companyId: string) => (await db().query<Row>(
  `SELECT event_key, template_key, enabled, is_active FROM email_event_rules WHERE company_id = $1 ORDER BY event_key`, [companyId])).rows

beforeAll(async () => {
  process.env.GRIDEX_AUTOMATION_USER_ID = '00000000-0000-4000-8000-000000000099'
  process.env.CRON_SECRET = 'synthetic'
  port.db = new PGlite()
  await db().exec(`CREATE TABLE public.companies (id uuid PRIMARY KEY, name text NOT NULL);`)
  await db().exec(schemaPart(String.raw`CREATE TABLE public\.company_email_templates \(.*?\n\);`))
  await db().exec(schemaPart(String.raw`CREATE TABLE public\.email_event_rules \(.*?\n\);`))
  await db().exec(schemaPart(String.raw`ALTER TABLE ONLY public\.company_email_templates\s+ADD CONSTRAINT company_email_templates_company_id_template_key_language_key [^;]*;`))
  await db().exec(schemaPart(String.raw`ALTER TABLE ONLY public\.email_event_rules\s+ADD CONSTRAINT email_event_rules_company_id_event_key_template_key_key [^;]*;`))
  await db().query(`INSERT INTO companies VALUES ($1, 'Elbolaget A'), ($2, 'Elbolaget B')`, [A, B])
  // Both companies were seeded before the three new templates existed.
  for (const companyId of [A, B]) {
    for (const row of DEFAULT_EMAIL_TEMPLATES.filter((template) => !NEW_KEYS.includes(template.template_key))) {
      await db().query(`INSERT INTO company_email_templates (company_id, template_key, name, subject, body_html, body_text) VALUES ($1, $2, $3, $4, $5, $6)`,
        [companyId, row.template_key, row.name, row.subject, row.body_html, row.body_text])
    }
    for (const rule of DEFAULT_EMAIL_EVENT_RULES.filter((item) => !NEW_KEYS.includes(item.event_key))) {
      await db().query(`INSERT INTO email_event_rules (company_id, event_key, template_key) VALUES ($1, $2, $3)`, [companyId, rule.event_key, rule.template_key])
    }
  }
  // Company A already saved its own late notice (inactive) and turned the summary rule off.
  await db().query(`INSERT INTO company_email_templates (company_id, template_key, name, subject, body_html, body_text, is_active)
    VALUES ($1, 'withdrawal.portal_late_notice', 'A egen', 'A-ÄMNE', '<p>A-TEXT {{customer_name}}</p>', 'A-TEXT {{customer_name}}', false)`, [A])
  await db().query(`INSERT INTO email_event_rules (company_id, event_key, template_key, enabled, is_active)
    VALUES ($1, 'contract.summary_sent', 'contract.summary_sent', false, true)`, [A])
}, 60_000)
afterAll(async () => { await db().close() })

describe('row 3v: readiness before the seed', () => {
  it('company B is reported as missing the late notice and the new contract deliveries', async () => {
    const readiness = await evaluateCustomerApplicationAutomationReadiness(B)
    expect(readiness.checks.optional_email_templates_active).toBe(false)
    expect(readiness.checks.optional_email_rules_active).toBe(false)
    expect(readiness.checks.required_email_templates_active).toBe(false)
    expect(readiness.warnings).toContain('En eller flera valfria statusmailmallar saknas eller är inaktiva.')
  })
})

describe('migration 20261224611000 seeds the default templates per company', () => {
  // 20261224875000 then gives the rows that still are the seeded default the current text.
  beforeAll(async () => { await db().exec(MIGRATION); await db().exec(fs.readFileSync('supabase/migrations/20261224875000_withdrawal_mail_default_texts.sql', 'utf8')) })

  it('company B gets each new template exactly as the default text, active and in Swedish, and an enabled rule', async () => {
    const stored = (await templates(B)).filter((row) => NEW_KEYS.includes(String(row.template_key)))
    expect(stored).toEqual(NEW_KEYS.slice().sort().map((key) => {
      const row = DEFAULT_EMAIL_TEMPLATES.find((template) => template.template_key === key)!
      return { template_key: key, name: row.name, subject: row.subject, body_html: row.body_html, body_text: row.body_text, language: 'sv', is_active: true }
    }))
    expect((await rules(B)).filter((row) => NEW_KEYS.includes(String(row.event_key))))
      .toEqual(NEW_KEYS.slice().sort().map((key) => ({ event_key: key, template_key: key, enabled: true, is_active: true })))
  })

  it('company A keeps its own saved late notice and its turned-off rule; only what was missing is added', async () => {
    const stored = await templates(A)
    expect(stored.find((row) => row.template_key === 'withdrawal.portal_late_notice'))
      .toMatchObject({ name: 'A egen', subject: 'A-ÄMNE', body_text: 'A-TEXT {{customer_name}}', is_active: false })
    expect(stored.filter((row) => row.template_key === 'withdrawal.portal_late_notice')).toHaveLength(1)
    expect(stored.find((row) => row.template_key === 'contract.summary_sent')).toMatchObject({ is_active: true })
    expect((await rules(A)).find((row) => row.event_key === 'contract.summary_sent')).toMatchObject({ enabled: false })
  })

  it('every company now has exactly one row per default template and rule; a second run changes nothing', async () => {
    const before = JSON.stringify([await templates(A), await templates(B), await rules(A), await rules(B)])
    await db().exec(MIGRATION)
    expect(JSON.stringify([await templates(A), await templates(B), await rules(A), await rules(B)])).toBe(before)
    for (const companyId of [A, B]) {
      expect((await templates(companyId)).map((row) => row.template_key)).toEqual(DEFAULT_EMAIL_TEMPLATES.map((row) => row.template_key).sort())
      expect((await rules(companyId)).map((row) => row.event_key)).toEqual(DEFAULT_EMAIL_EVENT_RULES.map((row) => row.event_key).sort())
    }
  })

  it('readiness: company B no longer reports the late notice or the contract deliveries as missing', async () => {
    const readiness = await evaluateCustomerApplicationAutomationReadiness(B)
    expect(readiness.checks).toMatchObject({ optional_email_templates_active: true, optional_email_rules_active: true,
      required_email_templates_active: true, required_email_rules_active: true, optional_email_templates_renderable: true, required_email_templates_renderable: true })
    expect(readiness.warnings.join(' ')).not.toMatch(/statusmail|kundmail/)
  })

  it('readiness: company A\'s own choices still show (inactive late notice), never hidden by the seed', async () => {
    const readiness = await evaluateCustomerApplicationAutomationReadiness(A)
    expect(readiness.checks.optional_email_templates_active).toBe(false)
    expect(readiness.checks.required_email_rules_active).toBe(false)
    expect(readiness.blockers).toContain('En eller flera obligatoriska kundmailregler saknas eller är inaktiva.')
  })
})
