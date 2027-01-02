// Ägarrollen får minst allt som bolagets administratör får, i databasen som i koden.
import { readdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const FILE = '20261223910000_owner_role_company_admin_permissions.sql'
const sql = readFileSync(`supabase/migrations/${FILE}`, 'utf8')
const FIVE = ['billing.settings.manage', 'customers.erasure.execute', 'customers.move_out.register', 'customers.restriction.execute', 'ediel.energy_sharing.manage']
const schema = readFileSync('supabase/schema.sql', 'utf8')
const table = (name: string) => { const start = schema.indexOf(`CREATE TABLE public.${name} (`); return schema.slice(start, schema.indexOf('\n);', start) + 3) }
let db: PGlite

const granted = async (role: string, effect = 'allow') => (await db.query<{ k: string }>(`select rp.permission_key k from public.role_permissions rp
  join public.roles r on r.id = rp.role_id where r.key = $1 and rp.effect = $2 order by 1`, [role, effect])).rows.map((row) => row.k)

beforeAll(async () => {
  db = new PGlite()
  for (const name of ['roles', 'permissions', 'role_permissions']) await db.exec(table(name))
  await db.exec(`insert into public.roles(key, name) values ('owner','Ägare'),('company_admin','Bolagsansvarig'),('viewer','Läsare');
    insert into public.permissions(key, name) select k, k from unnest(array['customers.read','cases.read','platform.only',${FIVE.map((k) => `'${k}'`).join(',')}]) k;
    insert into public.role_permissions(role_id, role_key, permission_id, permission_key) select r.id, r.key, p.id, p.key from public.roles r, public.permissions p
      where (r.key = 'company_admin' and p.key <> 'platform.only') or (r.key = 'owner' and p.key = 'customers.read');
    insert into public.role_permissions(role_id, role_key, permission_id, permission_key, effect) select r.id, r.key, p.id, p.key, 'deny' from public.roles r, public.permissions p
      where r.key = 'owner' and p.key = 'cases.read';`)
})
afterAll(async () => { await db?.close() })

describe('owner har administratörens behörigheter', () => {
  it('lägger till de fem som saknades, exakt en gång, även vid omkörning', async () => {
    expect(await granted('owner')).toEqual(['customers.read'])
    const admin = await granted('company_admin')
    await db.exec(sql); await db.exec(sql)
    expect(await granted('owner')).toEqual(['customers.read', ...FIVE].sort())
    expect(await granted('company_admin')).toEqual(admin)
  })

  it('häver ingen uttrycklig nekan och ger inget till andra roller eller utöver administratören', async () => {
    expect(await granted('owner', 'deny')).toEqual(['cases.read'])
    expect(await granted('owner')).not.toContain('platform.only')
    expect(await granted('viewer')).toEqual([])
  })

  it('en senare migrering som ger company_admin en behörighet ger den också till owner', () => {
    const missing = readdirSync('supabase/migrations').filter((file) => /^\d{14}_.*\.sql$/.test(file) && file > FILE).filter((file) => {
      const text = readFileSync(`supabase/migrations/${file}`, 'utf8').replace(/--[^\n]*/g, '')
      return /INSERT INTO public\.role_permissions/i.test(text) && text.includes("'company_admin'") && !text.includes("'owner'")
    })
    // 20270120680663 glömde ägaren. 20270120680694 lägger till samma två rättigheter; company-admin-reception-catalog kör båda.
    expect(missing).toEqual(['20270120680663_company_admin_reception.sql'])
    expect(readFileSync('supabase/migrations/20270120680694_owner_reception.sql', 'utf8')).toContain("o.key = 'owner'")
  })
})
