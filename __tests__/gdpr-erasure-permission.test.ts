// finding: GDPR-ERASE-01 (ägarbeslut 2026-12-02, docs/gdpr/erasure-flow.md)
// customers.erasure.execute ges bara handläggare och administratörer; den
// nativa personalprofilen (20261203020010) är identisk med TS-modellen.
import { applyOwnerDecisionRoleProfiles } from './helpers/staffRoleProfiles'
import { describe, expect, it } from 'vitest'
import { getRoleProfilePermissions, ROLE_PERMISSION_PROFILES } from '@/lib/admin/accessModel'
import { getAdminNavigationGroups } from '@/lib/admin/navigation'
import { getPermissionMeta } from '@/lib/rbac/catalog'
import { ERASURE_PERMISSION, RESTRICTION_PERMISSION, createGdprDatabase } from './helpers/gdprErasureDatabase'

const HANDLERS = ['operations_manager', 'operations_agent', 'super_admin', 'company_admin', 'admin']

describe('GDPR-ERASE-01: behörigheten customers.erasure.execute', () => {
  it('finns i katalogen som högriskbehörighet för kunder', () => {
    expect(getPermissionMeta('customers.erasure.execute')).toMatchObject({
      label: 'Radera/anonymisera kunduppgifter (GDPR)', area: 'Kunder', risk: 'high',
    })
  })

  it('ges bara handläggare och administratörer i TS-modellen', () => {
    const holders = Object.keys(ROLE_PERMISSION_PROFILES)
      .filter((role) => getRoleProfilePermissions(role).includes('customers.erasure.execute'))
      .sort()
    expect(holders).toEqual([...HANDLERS].sort())
  })

  it('den nativa profilen och role_permissions matchar TS-modellen', async () => {
    const db = await createGdprDatabase()
    await db.exec(`insert into public.roles(key) select unnest(array['super_admin','company_admin','admin','operations_manager',
      'operations_agent','customer_service_agent','customer_service_manager','finance_readonly'])`)
    await db.exec((await import('node:fs')).readFileSync(`supabase/migrations/${ERASURE_PERMISSION}`, 'utf8'))
    // GDPR art. 18: den senare framåtprofilen lägger till customers.restriction.execute.
    await db.exec((await import('node:fs')).readFileSync(`supabase/migrations/${RESTRICTION_PERMISSION}`, 'utf8'))
    // Den senare faktureringsprofilen (20261203100000) bygger på den applicerade profilen och behåller GDPR-behörigheterna.
    await db.exec((await import('node:fs')).readFileSync('supabase/migrations/20261203100000_company_billing_settings_command.sql', 'utf8'))
    // V2-ED-DDQ: energidelningsprofilen läggs till additivt.
    await db.exec((await import('node:fs')).readFileSync('supabase/migrations/20261208700100_ediel_energy_sharing_staff_role_profile.sql', 'utf8'))
    await applyOwnerDecisionRoleProfiles(db)
    const granted = await db.query<{ role_key: string }>(
      `select role_key from public.role_permissions where permission_key = 'customers.erasure.execute' order by role_key`)
    expect(granted.rows.map((row) => row.role_key)).toEqual([...HANDLERS].sort())
    for (const role of Object.keys(ROLE_PERMISSION_PROFILES)) {
      const { rows } = await db.query<{ p: string[] }>('select public.gridex_staff_role_profile_v1($1) p', [role])
      expect(rows[0].p, role).toEqual(getRoleProfilePermissions(role).sort())
    }
    // Kör om: befintliga katalog- och rollrader bevaras (ON CONFLICT / NOT EXISTS).
    await db.exec((await import('node:fs')).readFileSync(`supabase/migrations/${ERASURE_PERMISSION}`, 'utf8'))
    const again = await db.query<{ n: number }>(`select count(*)::int n from public.role_permissions where permission_key = 'customers.erasure.execute'`)
    expect(again.rows).toEqual([{ n: HANDLERS.length }])
    await db.close()
  }, 60_000)

  it('menyn visar GDPR bara med behörigheten', () => {
    const items = (permissions: string[]) => getAdminNavigationGroups({ permissions, isPlatformAdmin: false })
      .flatMap((group) => group.items.map((item) => item.href))
    expect(items(getRoleProfilePermissions('operations_agent'))).toContain('/admin/gdpr')
    expect(items(getRoleProfilePermissions('customer_service_agent'))).not.toContain('/admin/gdpr')
  })
})
