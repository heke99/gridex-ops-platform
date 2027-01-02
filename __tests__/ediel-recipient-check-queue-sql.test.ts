// Turordning, lås och spår för den automatiska certifikatkontrollen. Hela schemat och riktig SQL, påhittad publicering.
// Själva certifikatprövningen ingår inte här. Varje prov körs i en transaktion som rullas tillbaka.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { devNull } from 'node:os'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { seed, uid } from './helpers/newBusinessGateDatabase'

let db: PGlite
const [first, other, admin, plain, plan, decision, root] = [1, 2, 3, 4, 5, 6, 7].map(n => uid(5000 + n))
const receivers = ['34001', '34002']
const call = async <T = Record<string, unknown>>(name: string, args: unknown[], role = 'service_role') => {
  await db.exec(`savepoint one; set local role ${role}`)
  try {
    const value = (await db.query<{ v: T }>(`select public.${name}(${args.map((_, n) => `$${n + 1}`).join(',')}) v`, args)).rows[0].v
    await db.exec('reset role')
    return value
  } catch (error) { await db.exec('rollback to savepoint one'); throw error }
}
type Claim = { status: string; checkId: string; receiver: string; companyId: string; actorUserId: string }
const next = (person: string | null = null, role?: string) => call<Claim>('ediel_recipient_check_next_v1', [person], role)
const finish = (id: string, outcome: string, reason: string | null) => call<boolean>('ediel_recipient_check_finish_v1', [id, outcome, reason])
const scope = (id: string) => call('ediel_recipient_check_scope_v1', [id])
const overview = (who = admin) => call('ediel_recipient_check_overview_v1', [who])
const age = (time: string) => db.exec(`update gridex_certificate_trust.recipient_checks set started_at=started_at-interval '${time}',finished_at=finished_at-interval '${time}'`)

// En påhittad utfärdare med rätt namn. Nyckeln kastas direkt.
const issuer = () => new X509Certificate(execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:4096', '-sha256', '-nodes', '-keyout', devNull, '-days', '30',
  '-subj', '/C=SE/O=Expisoft AB/CN=EDIEL CA v3', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 }))

beforeAll(async () => {
  const ca = issuer(), time = (value: string) => `'${new Date(value).toISOString()}'`
  db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await applyForwardMigration(db, '20270120680628_automatic_recipient_checks')
  await applyForwardMigration(db, '20270120680629_single_recipient_read')
  await applyForwardMigration(db, '20270120680699_recheck_failed_certificate_program')
  await seed(db, `
    insert into companies(id,name,status,is_active,lifecycle_status,created_at) values('${first}','Första','active',true,'active',now()-interval '2 days'),('${other}','Andra','active',true,'active',now());
    ${[admin, plain].map(id => `insert into auth.users(id,email,email_confirmed_at) values('${id}','${id}@prov.test',now());
      insert into user_profiles(id,email,user_status) values('${id}','${id}@prov.test','active') on conflict(id) do update set user_status='active';`).join('')}
    insert into admin_users(user_id,role,is_active) values('${admin}','super_admin',true);`)
  // Bara fälten som turordningen läser har betydelse. Övriga obligatoriska fält får påhittade värden.
  const filler: Record<string, string> = { uuid: `'${uid(5999)}'`, text: `repeat('a',64)`, jsonb: `'{}'`, bytea: `'x'`, 'timestamp with time zone': 'now()', integer: '1', bigint: '1', boolean: 'true' }
  const insert = async (table: string, values: Record<string, string>) => {
    const needed = (await db.query<{ column_name: string; data_type: string }>(`select column_name,data_type from information_schema.columns
      where table_schema||'.'||table_name=$1 and is_nullable='NO' and column_default is null and is_generated='NEVER'`, [table])).rows
    const checks = (await db.query<{ conname: string }>(`select conname from pg_constraint where conrelid=$1::regclass and contype='c'`, [table])).rows
    const all = { ...Object.fromEntries(needed.map(c => [c.column_name, filler[c.data_type]])), ...values }
    await seed(db, `${checks.map(c => `alter table ${table} drop constraint "${c.conname}";`).join('')}
      insert into ${table}(${Object.keys(all).join(',')}) values(${Object.values(all).join(',')})`)
  }
  await insert('gridex_registry_import.xml_file_decisions', { id: `'${decision}'` })
  await insert('gridex_registry_import.publication_plans', { id: `'${plan}'`, decision_id: `'${decision}'`,
    publication: `'${JSON.stringify({ routes: [...receivers, '91100'].map(edielId => ({ edielId, family: 'PRODAT', status: 'candidate', routeSha256: 'b'.repeat(64) })) })}'` })
  await insert('gridex_registry_import.electricity_sources', { plan_id: `'${plan}'`, file_time: 'now()' })
  await insert('gridex_certificate_trust.ca_root_decisions', { id: `'${root}'`, version: `'v3'`, environment: `'production'`, verified_by: `'${admin}'`,
    root_der: `decode('${ca.raw.toString('base64')}','base64')`, root_sha256: `'${ca.fingerprint256.replaceAll(':', '').toLowerCase()}'`,
    valid_from: time(ca.validFrom), valid_to: time(ca.validTo), verified_at: 'now()', approved_at: 'now()' })
}, 300_000)
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback') })
afterAll(async () => { await db?.close() })

it('tar en mottagare i taget, låser mot dubbelkörning och slutar när alla är prövade', async () => {
  const a = await next()
  expect(a).toMatchObject({ status: 'claimed', receiver: '34001', actorUserId: admin, companyId: first })
  expect(await next()).toEqual({ status: 'busy' })
  expect(await next(admin)).toEqual({ status: 'busy' })
  expect(await finish(a.checkId, 'held', 'weak_key')).toBe(true)
  expect(await finish(a.checkId, 'held', 'weak_key')).toBe(false)
  const b = await next()
  expect(b.receiver).toBe('34002')
  await finish(b.checkId, 'held', 'certificate_revoked')
  expect(await next()).toEqual({ status: 'idle' })
  expect(await overview()).toMatchObject({ total: 3, done: 0, waiting: 0, running: false,
    attention: [{ receiver: '34001', reason: 'weak_key' }, { receiver: '34002', reason: 'certificate_revoked' }, { receiver: '91100', reason: 'register_unclear' }] })
})
it('prövar en hållen mottagare igen först efter ett dygn, men ett klick räcker efter en timme', async () => {
  for (let n = 0; n < 2; n++) await finish((await next()).checkId, 'held', 'weak_key')
  expect(await next(admin)).toEqual({ status: 'idle' })
  await age('2 hours')
  expect(await next()).toEqual({ status: 'idle' })
  const clicked = await next(admin)
  expect(clicked.receiver).toBe('34001')
  await finish(clicked.checkId, 'held', 'weak_key')
  await age('23 hours')
  expect((await next()).receiver).toBe('34002')
})
it('gör om ett oklart försök högst tre gånger på ett dygn', async () => {
  await finish((await next()).checkId, 'unclear', 'not_finished')
  await finish((await next()).checkId, 'held', 'weak_key')
  for (let n = 0; n < 2; n++) {
    await age('2 hours')
    const again = await next()
    expect(again.receiver).toBe('34001')
    await finish(again.checkId, 'unclear', 'not_finished')
  }
  await age('2 hours')
  expect(await next()).toEqual({ status: 'idle' })
})
it('gör inget när den som godkände utfärdaren inte längre är superadmin', async () => {
  const open = await next()
  expect(await scope(open.checkId)).toEqual({ actorUserId: admin, companyId: first })
  await db.exec(`update admin_users set is_active=false where user_id='${admin}'`)
  expect(await scope(open.checkId)).toBeNull()
  await finish(open.checkId, 'unclear', 'not_finished')
  expect(await next()).toEqual({ status: 'no_reviewer' })
  await expect(next(admin)).rejects.toThrow()
})
it('gör om kontroller som föll på att programmet saknades, men inte ett verkligt nej', async () => {
  await finish((await next()).checkId, 'held', 'certificate_check_failed')
  await finish((await next()).checkId, 'held', 'weak_key')
  expect(await next()).toEqual({ status: 'idle' })
  await age('61 minutes')
  const again = await next()
  expect(again.receiver).toBe('34001')
  await finish(again.checkId, 'held', 'certificate_not_verified')
  await age('61 minutes')
  expect(await next()).toEqual({ status: 'idle' })
})
it('provar varje timme utan gräns när kontrollprogrammet inte svarar', async () => {
  await finish((await next()).checkId, 'held', 'weak_key')
  await finish((await next()).checkId, 'unclear', 'check_unavailable')
  for (let n = 0; n < 5; n++) {
    expect(await next()).toEqual({ status: 'idle' })
    await age('61 minutes')
    const again = await next()
    expect(again.receiver).toBe('34002')
    await finish(again.checkId, 'unclear', 'check_unavailable')
  }
})
it('gör inget utan gällande utfärdare', async () => {
  await db.exec(`set local session_replication_role=replica; insert into gridex_certificate_trust.ca_root_revocations(decision_id,reason,verified_by) values('${root}','prov','${admin}'); set local session_replication_role=origin`)
  expect(await next()).toEqual({ status: 'no_issuer' })
})
it('släpper ett avbrutet försök efter tio minuter', async () => {
  const lost = await next()
  await age('11 minutes')
  expect(await scope(lost.checkId)).toBeNull()
  expect((await next()).receiver).toBe('34002')
})
it('godtar inte ett lyckat resultat utan kvitto', async () => {
  await finish((await next()).checkId, 'checked', null)
  expect((await db.query('select outcome,started_by from gridex_certificate_trust.recipient_checks')).rows).toEqual([{ outcome: 'unclear', started_by: 'schedule' }])
})
it('nekar den som inte är superadmin och inloggade användare', async () => {
  await expect(next(plain)).rejects.toThrow()
  await expect(overview(plain)).rejects.toThrow('recipient_check_super_admin_required')
  await expect(next(null, 'authenticated')).rejects.toThrow('permission denied')
})
it('väljer ett bolag utan egna uppgifter om nätägaren', async () => {
  await db.exec(`set local session_replication_role=replica; insert into grid_owners(id,name,owner_code,ediel_id,company_id) values('${uid(5100)}','Eget','34001','34001','${first}'); set local session_replication_role=origin`)
  expect(await next()).toMatchObject({ receiver: '34001', companyId: other })
})
