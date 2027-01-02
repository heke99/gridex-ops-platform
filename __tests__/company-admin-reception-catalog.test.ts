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
    // Ägaren får samma rätt, exakt en gång, men bara när rollen finns och är aktiv.
    await db.exec("insert into roles(key,name,scope,is_active) values ('owner','Ägare','company',false) on conflict (key) do update set is_active=false")
    await applyForwardMigration(db, '20270120680694_owner_reception')
    expect(await roles()).toEqual(Array(2).fill({ key:'company_admin', effect:'allow' }))
    await db.exec("update roles set is_active=true where key='owner'")
    await applyForwardMigration(db, '20270120680694_owner_reception')
    await applyForwardMigration(db, '20270120680694_owner_reception')
    expect(await roles()).toEqual(['company_admin','owner','company_admin','owner'].map(key => ({ key, effect:'allow' })))
    await db.exec("update role_permissions set effect='deny' where role_key='owner' and permission_key in ('communication.send','communication.read')")
    await applyForwardMigration(db, '20270120680694_owner_reception')
    expect((await roles()).filter(row => (row as { key: string }).key === 'owner')).toEqual(Array(2).fill({ key:'owner', effect:'deny' }))
    await db.exec("delete from role_permissions where role_key='owner' and permission_key in ('communication.send','communication.read')")
    await db.exec("update role_permissions set effect='deny',permission_key=null,role_key=null where permission_key in ('communication.send','communication.read')")
    await applyForwardMigration(db, backfill)
    expect(await roles()).toEqual(Array(2).fill({ key:'company_admin', effect:'deny' }))
  } finally { await db.close() }
}, 180_000)
