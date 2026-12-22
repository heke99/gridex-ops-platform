// No Ediel masterplan ID: owner decision 2026-12-02: tenant billing configuration in OPS
// Proved on embedded PostgreSQL with the real forward migration 20261203100000:
// - only an actor with billing.settings.manage in exactly this company may save (no grant, a grant in another
//   company, a paused company: refused, nothing written, no audit row);
// - the database validates again (0–90 whole days, fixed choices, no other keys) independently of the form;
// - a change is versioned: revision+1, a new profile id per revision, an expected-revision conflict is refused,
//   an identical save writes nothing; other billing_settings keys (issuer series, provider keys) are preserved;
// - every change writes exactly one audit row with before/after values and the actor;
// - the permission is registered, granted explicitly to super_admin/company_admin/admin, and the native staff
//   role profile stays equal to the TS role model;
// - the command is executable by service_role only.
// The permission oracle gridex_actor_has_company_permission is a table stub here (its own native tests own it).
import { applyOwnerDecisionRoleProfiles } from './helpers/staffRoleProfiles'
import { readdirSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { getRoleProfilePermissions, ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'

const companyA = '00000000-0000-4000-8000-00000000000a'
const companyB = '00000000-0000-4000-8000-00000000000b'
const admin = '00000000-0000-4000-8000-0000000000a1'
const viewer = '00000000-0000-4000-8000-0000000000a2'
let db: PGlite

const seededSettings = {
  provider: 'nordfin',
  invoice_profile: { consolidation: { issuer_company_id: companyA, environment: 'test', issuer_series_key: 'nordfin_issuer_test', issue_authority: 'internal_issuer' } },
}
const valid = { payment_terms_due_days: 30, distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' }

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.permissions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text UNIQUE, name text NOT NULL, description text, category text, is_active boolean NOT NULL DEFAULT true);
    CREATE TABLE public.roles(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text);
    CREATE TABLE public.role_permissions(role_id uuid, role_key text, permission_id uuid, permission_key text, effect text);
    INSERT INTO public.roles(key) SELECT unnest(ARRAY['super_admin','company_admin','admin','operations_agent','finance_readonly','customer_service_agent']);
    INSERT INTO public.permissions(key,name) VALUES ('customers.move_out.register','Registrera utflytt');
    CREATE TABLE public.companies(id uuid PRIMARY KEY, status text NOT NULL, billing_settings jsonb NOT NULL DEFAULT '{}', updated_at timestamptz, updated_by uuid);
    CREATE TABLE public.audit_logs(id bigserial, company_id uuid, actor_user_id uuid, actor_type text, system_actor text, entity_type text, entity_id text,
      action text, old_values jsonb, new_values jsonb, metadata jsonb, resource_type text, resource_id text);
    CREATE TABLE public.test_grants(actor uuid, company uuid, permission text);
    CREATE FUNCTION public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) RETURNS boolean
      LANGUAGE sql AS $$ SELECT EXISTS(SELECT FROM public.test_grants g JOIN public.permissions p ON p.key=g.permission AND p.is_active
        WHERE g.actor=p_actor_user_id AND g.company=p_company_id AND g.permission=p_permission) $$;`)
  // Every earlier forward definition of the staff role profile in version order (from 20261202190000, which redefines
  // it completely), then this migration, which adds to whatever profile is applied.
  const ownMigration = '20261203100000_company_billing_settings_command.sql'
  for (const file of readdirSync('supabase/migrations', 'utf8').filter((name: string) => /^\d{14}_.*\.sql$/.test(name)).sort()) {
    if (file < '20261202190000' || file >= ownMigration) continue
    const sql = readFileSync(`supabase/migrations/${file}`, 'utf8')
    if (sql.includes('FUNCTION public.gridex_staff_role_profile_v1')) await db.exec(sql)
  }
  await db.exec(readFileSync('supabase/migrations/20261203100000_company_billing_settings_command.sql', 'utf8'))
}, 30_000)
afterAll(async () => { await db?.close() })

beforeEach(async () => {
  await db.exec(`DELETE FROM public.audit_logs; DELETE FROM public.test_grants; DELETE FROM public.companies;
    INSERT INTO public.test_grants VALUES ('${admin}','${companyA}','billing.settings.manage'),('${viewer}','${companyA}','billing_underlay.read');`)
  await db.query('INSERT INTO public.companies(id,status,billing_settings) VALUES ($1,$2,$3),($4,$2,$5)',
    [companyA, 'active', JSON.stringify(seededSettings), companyB, JSON.stringify({ payment_terms: { due_days: 15 } })])
})

async function save(company: string, actor: string, expectedRevision: number, settings: unknown) {
  const result = await db.query<{ receipt: { revision: number; changed: boolean; profileId: string } }>(
    'SELECT public.gridex_save_company_billing_settings_v1($1,$2,$3,$4::jsonb) AS receipt', [company, actor, expectedRevision, JSON.stringify(settings)])
  return result.rows[0].receipt
}
async function settingsOf(company: string) {
  return (await db.query<{ s: Record<string, unknown> }>('SELECT billing_settings s FROM public.companies WHERE id=$1', [company])).rows[0].s
}
async function auditRows() {
  return (await db.query<Record<string, unknown>>('SELECT company_id,actor_user_id,actor_type,entity_type,entity_id,action,old_values,new_values,metadata,resource_type,resource_id FROM public.audit_logs ORDER BY id')).rows
}

describe('gridex_save_company_billing_settings_v1', () => {
  it('refuses an actor without the permission and an actor whose grant is in another company', async () => {
    const before = [await settingsOf(companyA), await settingsOf(companyB)]
    await expect(save(companyA, viewer, 0, valid)).rejects.toMatchObject({ message: 'billing_settings_permission_denied', code: '42501' })
    await expect(save(companyB, admin, 0, valid)).rejects.toMatchObject({ message: 'billing_settings_permission_denied', code: '42501' })
    expect([await settingsOf(companyA), await settingsOf(companyB)]).toEqual(before)
    expect(await auditRows()).toEqual([])
  })

  it('validates again in the database and writes nothing on invalid input', async () => {
    for (const settings of [
      { ...valid, payment_terms_due_days: 91 },
      { ...valid, payment_terms_due_days: -1 },
      { ...valid, payment_terms_due_days: 30.5 },
      { ...valid, payment_terms_due_days: '30' },
      { ...valid, distribution_method: 'fax' },
      { ...valid, ocr_policy: null },
      { ...valid, payment_reference_policy: 'iban' },
      { ...valid, company_id: companyB },
      [valid],
    ]) {
      await expect(save(companyA, admin, 0, settings), JSON.stringify(settings)).rejects.toMatchObject({ message: 'billing_settings_invalid', code: '22023' })
    }
    expect(await settingsOf(companyA)).toEqual(seededSettings)
    expect(await auditRows()).toEqual([])
  })

  it('refuses a company that is not operational', async () => {
    await db.exec(`UPDATE public.companies SET status='paused' WHERE id='${companyA}'`)
    await expect(save(companyA, admin, 0, valid)).rejects.toMatchObject({ message: 'billing_settings_company_not_operational' })
    expect(await auditRows()).toEqual([])
  })

  it('saves revision 1, keeps the issuer series and other keys, and writes one audit row with before/after', async () => {
    const receipt = await save(companyA, admin, 0, valid)
    expect(receipt).toEqual({ revision: 1, changed: true, profileId: `ops:${companyA}:r1` })
    const stored = await settingsOf(companyA)
    expect(stored).toMatchObject({
      provider: 'nordfin',
      payment_terms: { due_days: 30 },
      invoice_profile: {
        consolidation: seededSettings.invoice_profile.consolidation,
        id: `ops:${companyA}:r1`, status: 'active', distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr',
      },
      settings_revision: { number: 1, saved_by: admin, saved_at: expect.any(String) },
    })
    expect(await settingsOf(companyB)).toEqual({ payment_terms: { due_days: 15 } })
    expect(await auditRows()).toEqual([{
      company_id: companyA, actor_user_id: admin, actor_type: 'user', entity_type: 'company', entity_id: companyA,
      action: 'billing_settings_updated', resource_type: 'company', resource_id: companyA,
      old_values: { revision: 0, payment_terms_due_days: null, invoice_profile_id: null, invoice_profile_status: null, distribution_method: null, ocr_policy: null, payment_reference_policy: null },
      new_values: { revision: 1, payment_terms_due_days: 30, invoice_profile_id: `ops:${companyA}:r1`, invoice_profile_status: 'active', distribution_method: 'customer_choice', ocr_policy: 'invoice_number', payment_reference_policy: 'ocr' },
      metadata: { source: 'ops_billing_settings', applies_to: 'invoices_prepared_after_change' },
    }])
  })

  it('versions every change: stale revision refused, identical save is a no-op, next change is revision 2', async () => {
    await save(companyA, admin, 0, valid)
    await expect(save(companyA, admin, 0, { ...valid, payment_terms_due_days: 10 })).rejects.toMatchObject({ message: 'billing_settings_revision_conflict', code: '40001' })
    expect(await save(companyA, admin, 1, valid)).toEqual({ revision: 1, changed: false, profileId: `ops:${companyA}:r1` })
    expect(await auditRows()).toHaveLength(1)
    expect(await save(companyA, admin, 1, { ...valid, payment_terms_due_days: 10, distribution_method: 'email' })).toEqual({ revision: 2, changed: true, profileId: `ops:${companyA}:r2` })
    const rows = await auditRows()
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({
      old_values: { revision: 1, payment_terms_due_days: 30, invoice_profile_id: `ops:${companyA}:r1`, distribution_method: 'customer_choice' },
      new_values: { revision: 2, payment_terms_due_days: 10, invoice_profile_id: `ops:${companyA}:r2`, distribution_method: 'email' },
    })
    expect(await settingsOf(companyA)).toMatchObject({ payment_terms: { due_days: 10 }, invoice_profile: { id: `ops:${companyA}:r2`, consolidation: seededSettings.invoice_profile.consolidation } })
  })

  it('is executable by service_role only', async () => {
    const privileges = await db.query<{ role: string; allowed: boolean }>(`SELECT r AS role, has_function_privilege(r,'public.gridex_save_company_billing_settings_v1(uuid,uuid,integer,jsonb)','EXECUTE') AS allowed
      FROM unnest(ARRAY['anon','authenticated','service_role']) r ORDER BY r`)
    expect(privileges.rows).toEqual([{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: false }, { role: 'service_role', allowed: true }])
  })
})

describe('billing.settings.manage permission', () => {
  it('is registered and granted explicitly to super_admin, company_admin and admin only', async () => {
    const catalog = await db.query<{ key: string; is_active: boolean }>(`SELECT key,is_active FROM public.permissions WHERE key='billing.settings.manage'`)
    expect(catalog.rows).toEqual([{ key: 'billing.settings.manage', is_active: true }])
    const granted = await db.query<{ role_key: string }>(`SELECT role_key FROM public.role_permissions WHERE permission_key='billing.settings.manage' ORDER BY role_key`)
    expect(granted.rows.map(row => row.role_key)).toEqual(['admin', 'company_admin', 'super_admin'])
    // Re-running the migration adds nothing twice.
    await db.exec(readFileSync('supabase/migrations/20261203100000_company_billing_settings_command.sql', 'utf8'))
    expect((await db.query(`SELECT 1 FROM public.role_permissions WHERE permission_key='billing.settings.manage'`)).rows).toHaveLength(3)
  })

  it('keeps the native staff role profile equal to the TS role model', async () => {
    // V2-ED-DDQ: den senare energidelningsprofilen bygger på den applicerade profilen.
    await db.exec(readFileSync('supabase/migrations/20261208700100_ediel_energy_sharing_staff_role_profile.sql', 'utf8'))
    await applyOwnerDecisionRoleProfiles(db)
    for (const role of Object.keys(ROLE_PERMISSION_PROFILES)) {
      const { rows } = await db.query<{ p: string[] }>('SELECT public.gridex_staff_role_profile_v1($1) p', [role])
      expect(rows[0].p, role).toEqual(getRoleProfilePermissions(role).sort())
      expect(rows[0].p.includes('billing.settings.manage'), role).toBe(['super_admin', 'company_admin', 'admin'].includes(role))
    }
  })
})
