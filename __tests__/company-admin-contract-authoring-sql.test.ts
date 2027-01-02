import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { currentStaffRoleProfile } from './helpers/currentStaffRoleProfile'
import { getRoleProfilePermissions } from '@/lib/admin/accessModel'

const file = '20270120680760_company_admin_contract_authoring'
const COMPANY = ['contracts.create', 'contracts.create_version', 'contracts.edit_draft', 'contracts.publish', 'contracts.read',
  'contracts.write', 'pricing.publish', 'pricing.read', 'pricing.write']
const AUTHOR = COMPANY.slice(0, 3)
const ROLES = ['owner', 'company_admin', 'pricing_manager', 'super_admin', 'admin', 'operations_manager', 'customer_service_agent', 'customer_service_manager']

it('ger ägare och bolagsansvarig rätt att skapa avtal, en gång, och rör varken kundtjänst eller ett uttryckligt nej', async () => {
  const db = await createFullCanonicalDatabase()
  const rights = async (role: string) => (await db.query<{ key: string; effect: string }>(`select p.key, rp.effect from role_permissions rp
    join roles r on r.id=rp.role_id join permissions p on p.id=rp.permission_id
    where r.key=$1 and p.key = any($2) order by p.key collate "C"`, [role, COMPANY])).rows
  const allowed = (keys: string[]) => keys.map(key => ({ key, effect: 'allow' }))
  try {
    for (const role of ROLES) {
      await db.query("insert into roles(key,name,scope,is_active) values ($1,$1,$2,true)", [role, role === 'super_admin' ? 'platform' : 'company'])
    }
    await db.exec("insert into permissions(key,name,is_active) values ('contracts.read','Läsa',true),('contracts.write','Ändra',true),('pricing.read','Läsa pris',true),('pricing.write','Ändra pris',true)")
    for (let run = 0; run < 2; run++) {
      await applyForwardMigration(db, file)
      expect(await rights('owner')).toEqual(allowed(COMPANY))
      expect(await rights('company_admin')).toEqual(allowed(COMPANY))
      expect(await rights('pricing_manager')).toEqual(allowed(AUTHOR))
      expect(await rights('super_admin')).toEqual(allowed(['contracts.create']))
      for (const role of ROLES.slice(4)) expect(await rights(role), role).toEqual([])
    }
    // Hemsidan och andra säljkanaler följer inte med.
    expect((await db.query("select 1 from role_permissions rp join permissions p on p.id=rp.permission_id where p.key like 'contracts.publish.%'")).rows).toEqual([])
    await db.exec("update role_permissions set effect='deny' where role_key='owner' and permission_key='contracts.create'")
    await applyForwardMigration(db, file)
    expect((await rights('owner'))[0]).toEqual({ key: 'contracts.create', effect: 'deny' })
    // Personalens behörighetskontroll i databasen och i koden ska säga samma sak.
    const sql = currentStaffRoleProfile
    const profiles = JSON.parse(/\('(\{.*\})'::jsonb\)->p_role_key/.exec(sql)![1]) as Record<string, string[]>
    await db.exec(sql)
    for (const role of Object.keys(profiles)) {
      const actual = (await db.query<{ p: string[] }>('select gridex_staff_role_profile_v1($1) p', [role])).rows[0].p
      expect([...actual].sort(), role).toEqual([...getRoleProfilePermissions(role)].sort())
      expect(actual.includes('contracts.create'), role).toBe(['company_admin', 'super_admin'].includes(role))
    }
  } finally { await db.close() }
}, 180_000)
