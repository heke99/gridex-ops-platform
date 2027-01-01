import type { PGlite } from '@electric-sql/pglite'
import { expect, it, vi } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { companyContext, customerStartCatalog, newCompany } from './helpers/customerStartCatalog'
import { uid } from './helpers/newBusinessGateDatabase'
import { signatureEmailBlocker } from '@/lib/customer-contracts/signatureEmailReadiness'
import { seedDefaultCompanyEmailConfiguration } from '@/lib/email/bootstrap'

let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => db) }))

// Jämför innehåll och identiteter separat. En ändring i ett bolag ska inte ändra en rad i det andra.
const first = uid(8501), second = uid(8502), admin1 = uid(8511), admin2 = uid(8512)
async function defaults(company: string) {
  const rows = async (sql: string) => (await db.query(sql, [company])).rows
  return {
    tasks: await rows('select task_key, title, category, status from company_onboarding_tasks where company_id=$1 order by task_key'),
    templates: await rows('select template_key, name, subject, body_html, body_text, language, is_active from company_email_templates where company_id=$1 order by template_key,language'),
    rules: await rows('select event_key, template_key, enabled, delay_minutes, send_to_customer, send_to_admin from email_event_rules where company_id=$1 order by event_key'),
    controls: await rows(`select status, operating_environment, country_code, ediel_route_resolution_mode,
      ediel_manual_receiver_locked, ediel_production_enabled, billing_automation_enabled, invoice_export_enabled
      from companies where id=$1`),
  }
}

it('ger Gridex El 2 grundinställningarna och lämnar egna val, mottagare och beslut hos rätt bolag', async () => {
  db = await createFullCanonicalDatabase()
  try {
    await customerStartCatalog(db)
    await applyForwardMigration(db, '20270120680652_initial_company_contact')
    await newCompany(db, first, admin1, 1)
    const original = await defaults(first)
    expect(original.tasks).toHaveLength(11)
    expect(original.templates.length).toBeGreaterThan(0)
    expect(original.rules.length).toBeGreaterThan(0)
    expect(original.controls).toEqual([{ status: 'onboarding', operating_environment: 'test', country_code: 'SE',
      ediel_route_resolution_mode: 'automatic', ediel_manual_receiver_locked: true, ediel_production_enabled: false,
      billing_automation_enabled: false, invoice_export_enabled: false }])

    const change = async (company: string, marker: string) => {
      await db.query("update company_email_templates set subject=$2 where company_id=$1 and template_key='contract.confirmation_sent'", [company, marker])
      await db.query("update email_event_rules set enabled=not enabled where company_id=$1 and event_key='contract.confirmation_sent'", [company])
      await db.query("update company_onboarding_tasks set status='in_progress' where company_id=$1 and task_key='brp_settings'", [company])
      const state = await defaults(company)
      expect(state.tasks).not.toEqual(original.tasks)
      expect(state.templates).not.toEqual(original.templates)
      expect(state.rules).not.toEqual(original.rules)
      return state
    }

    const customized = await change(first, 'Första bolagets eget val')
    await newCompany(db, second, admin2, 2)
    expect(await defaults(second)).toEqual(original)
    await seedDefaultCompanyEmailConfiguration(second)
    expect(await defaults(second)).toEqual(original)
    await change(second, 'Andra bolagets eget val')
    expect(await defaults(first)).toEqual(customized)

    for (const [company, user, other] of [[first, admin1, second], [second, admin2, first]]) {
      expect(await companyContext(db, user, company)).toMatchObject({
        selected_company_id: company, roles: ['company_admin'], is_platform_admin: false,
      })
      expect(await companyContext(db, user, other)).not.toMatchObject({ selected_company_id: other })
      expect((await db.query('select user_id from company_memberships where company_id=$1', [company])).rows).toEqual([{ user_id: user }])
      expect((await db.query('select actor_id from gridex_first_z03.assigned_owner_v1($1)', [company])).rows).toEqual([{ actor_id: user }])
      expect((await db.query("select gridex_company_operations_contact_user_v1($1,'test') as who", [company])).rows).toEqual([{ who: user }])
      expect(await signatureEmailBlocker(company)).toContain('en verifierad domän')
    }
    const mail = await db.query(`select count(distinct s.sender_email)::int n, bool_and(s.sender_email=u.email and s.verification_status='not_started') as own
      from company_email_settings s join company_memberships m on m.company_id=s.company_id
      join auth.users u on u.id=m.user_id where s.company_id in ($1,$2)`, [first, second])
    expect(mail.rows).toEqual([{ n: 2, own: true }])
    for (const table of ['gridex_first_z03.decisions','tenant_contract_assignments','tenant_legal_overrides','legal_bundles',
      'ediel_brp_settings','integration_api_clients','customers','customer_contracts','customer_invoices','ediel_outbox','tenant_email_outbox']) {
      expect((await db.query('select 1 from ' + table + ' where company_id in ($1,$2)', [first, second])).rows, table).toEqual([])
    }
  } finally { await db.close() }
}, 300_000)
