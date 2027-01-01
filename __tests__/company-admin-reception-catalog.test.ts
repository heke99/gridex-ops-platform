import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { applyForwardMigration } from './helpers/forwardMigration'

it('ger bara bolagsansvarig den befintliga rätten att ta emot svar och lämnar ett nej orört', async () => {
  const db = await createFullCanonicalDatabase()
  const backfill = '20270120680663_company_admin_reception'
  const roles = () => db.query(`select r.key, rp.effect from role_permissions rp
    join roles r on r.id = rp.role_id join permissions p on p.id = rp.permission_id
    where p.key in ('communication.send','communication.read') order by p.key, r.key`).then(r => r.rows)
  try {
    await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql','utf8'))
    await db.exec(readFileSync('supabase/migrations/20260522_customer_flow_access_repair.sql','utf8'))
    await db.exec(readFileSync('supabase/migrations/20260924003708_communication_permission_registry_completion.sql','utf8'))
    await applyForwardMigration(db,'20270120680634_first_switch_role_permissions')
    await applyForwardMigration(db,'20270120680651_request_saved_contract_signature')
    expect(await roles()).toEqual([])
    await db.exec("update permissions set is_active=false where key in ('communication.send','communication.read')")
    await applyForwardMigration(db, backfill)
    expect(await roles()).toEqual([])
    await db.exec("update permissions set is_active=true where key in ('communication.send','communication.read')")
    await applyForwardMigration(db, backfill)
    await applyForwardMigration(db, backfill)
    expect(await roles()).toEqual(Array(2).fill({ key:'company_admin', effect:'allow' }))
    await db.exec("update role_permissions set effect='deny',permission_key=null,role_key=null where permission_key in ('communication.send','communication.read')")
    await applyForwardMigration(db, backfill)
    expect(await roles()).toEqual(Array(2).fill({ key:'company_admin', effect:'deny' }))
  } finally { await db.close() }
}, 180_000)
