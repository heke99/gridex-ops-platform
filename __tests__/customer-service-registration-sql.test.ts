import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'
import { currentStaffRoleProfile } from './helpers/currentStaffRoleProfile'
import { ROLE_PERMISSION_PROFILES, getRoleProfilePermissions } from '@/lib/admin/accessModel'

const file = '20270120680762_customer_service_registers_customers.sql'
it('ger kundtjänst bara rätten att registrera, en gång, och kundtjänstchefen minst samma', async () => {
  const db = await createFullCanonicalDatabase()
  const roles = ['owner', ...Object.keys(ROLE_PERMISSION_PROFILES)]
  const granted = async () => (await db.query<{ role_key: string; permission_key: string; effect: string }>(
    'select role_key,permission_key,effect from role_permissions order by role_key collate "C"')).rows
  try {
    for (const role of roles) await db.query("insert into roles(key,name,scope,is_active) values ($1,$1,$2,true)", [role, role === 'super_admin' ? 'platform' : 'company'])
    for (let run = 0; run < 2; run++) {
      await applyForwardMigration(db, file)
      const expected = roles.filter(role => getRoleProfilePermissions(role === 'owner' ? 'company_admin' : role).includes('customers.register')).sort()
      expect(await granted()).toEqual(expected.map(role_key => ({ role_key, permission_key: 'customers.register', effect: 'allow' })))
    }
    await db.exec("update role_permissions set effect='deny' where role_key='customer_service_agent'")
    await applyForwardMigration(db, file)
    expect((await granted()).find(row => row.role_key === 'customer_service_agent')?.effect).toBe('deny')
    await db.exec(currentStaffRoleProfile)
    for (const role of Object.keys(ROLE_PERMISSION_PROFILES)) {
      const [row] = (await db.query<{ p: string[] }>('select gridex_staff_role_profile_v1($1) p', [role])).rows
      expect([...row.p].sort(), role).toEqual([...getRoleProfilePermissions(role)].sort())
    }
    const agent = getRoleProfilePermissions('customer_service_agent'), manager = getRoleProfilePermissions('customer_service_manager')
    expect(agent.filter(key => !manager.includes(key))).toEqual([])
    for (const key of ['customers.write', 'customers.erasure.execute', 'contracts.create', 'contracts.edit_draft', 'contracts.publish', 'pricing.write', 'users.write', 'partner_exports.write']) expect(agent).not.toContain(key)
  } finally { await db.close() }
}, 180_000)
