import { expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'
import { companyContext, customerStartCatalog, newCompany, registrar } from './helpers/customerStartCatalog'
import { getCompanyOnboardingReadiness, recalculateCompanyOnboardingReadiness } from '@/lib/onboarding/companyReadiness'
import { signatureEmailBlocker } from '@/lib/customer-contracts/signatureEmailReadiness'

let db: PGlite
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => db) }))

const first = '00000000-0000-4000-8000-000000004201'
const second = '00000000-0000-4000-8000-000000004202'
const admin1 = '00000000-0000-4000-8000-000000004203'
const admin2 = '00000000-0000-4000-8000-000000004204'

async function startup(company: string) {
  await recalculateCompanyOnboardingReadiness(company)
  const { tasks, ready } = await getCompanyOnboardingReadiness(company)
  expect(ready).toBe(false)
  expect(tasks).toHaveLength(11)
  return tasks.filter(task => task.status === 'complete').map(task => task.task_key).sort()
}

it('låter Gridex El 2 välja balansansvarig utan dokument och lämnar första bolaget orört', async () => {
  db = await createFullCanonicalDatabase()
  try {
    await customerStartCatalog(db)
    await applyForwardMigration(db, '20270120680652_initial_company_contact.sql')
    await newCompany(db, first, admin1, 1)
    expect(await startup(first)).toEqual([])
    await newCompany(db, second, admin2, 2)
    expect(await startup(second)).toEqual([])
    expect(await companyContext(db, admin2, second)).toMatchObject({
      selected_company_id: second, roles: ['company_admin'], is_platform_admin: false,
    })
    expect(await companyContext(db, admin1, second)).not.toMatchObject({ selected_company_id: second })
    expect((await db.query('select user_id,membership_role from public.company_memberships where company_id=$1', [second])).rows)
      .toEqual([{ user_id: admin2, membership_role: 'company_admin' }])
    expect((await db.query('select owner_user_id from gridex_first_z03.owner_bindings where company_id=$1', [second])).rows).toEqual([{ owner_user_id: admin2 }])
    expect((await db.query("select public.gridex_company_operations_contact_user_v1($1,'test') who", [second])).rows).toEqual([{ who: admin2 }])
    for (const [company, admin] of [[first, admin1], [second, admin2]]) {
      expect((await db.query('select actor_id from gridex_first_z03.assigned_owner_v1($1)', [company])).rows)
        .toEqual([{ actor_id: admin }])
      expect((await db.query('select 1 from gridex_first_z03.decisions where company_id=$1', [company])).rows).toEqual([])
    }
    expect((await db.query('select sender_email,domain,verification_status from public.company_email_settings where company_id=$1', [second])).rows)
      .toEqual([{ sender_email: 'bolag2@example.invalid', domain: 'example.invalid', verification_status: 'not_started' }])
    expect(await signatureEmailBlocker(second)).toContain('en verifierad domän')
    // Syntetisk registerpost. Inga beslut eller befogenheter läggs till för bolagen.
    const actor = '00000000-0000-4000-8000-000000004205'
    await db.query("insert into public.platform_market_actors(id,name,status,match_status) values ($1,'Provbalans','active','verified')", [actor])
    await db.query("insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ($1,'EdielId','11111',true)", [actor])
    await db.query("insert into public.platform_actor_roles(actor_id,actor_role,is_active) values ($1,'balance_responsible',true)", [actor])
    // Båda lägena finns enbart i samma lokala minnesdatabas. Ingen anslutning till drift.
    for (const environment of ['test', 'production']) {
      const result = await pgliteServiceClient(() => db).rpc('canonical_save_ediel_brp_setting', {
        p_company_id: second, p_actor_user_id: registrar, p_setting: {
          environment, brp_ediel_id: '11111', brp_name: 'Provbalans', is_default: true,
        },
      })
      expect(result.error).toBeNull()
      expect(result.data).toBeTruthy()
      expect((await db.query(`select basis,source_original,source_reference,registered_by
        from gridex_brp_changes.registry_registrations where company_id=$1 and environment=$2`, [second, environment])).rows)
        .toEqual([{ basis: 'company_choice', source_original: null, source_reference: 'Valt av bolaget', registered_by: registrar }])
      expect(await startup(second)).toEqual(environment === 'test' ? [] : ['brp_settings'])
    }
    expect(await startup(first)).toEqual([])
    expect((await db.query('select id from public.ediel_brp_settings where company_id=$1', [first])).rows).toEqual([])
    for (const table of ['user_permissions', 'user_permission_overrides','tenant_contract_assignments','customer_contracts',
      'supplier_switch_requests','ediel_messages','ediel_outbox','billing_underlays','customer_invoices']) {
      expect((await db.query(`select 1 from public.${table} where company_id in ($1,$2)`, [first, second])).rows, table).toEqual([])
    }
  } finally { await db.close() }
}, 300_000)
