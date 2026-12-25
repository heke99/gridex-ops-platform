// r4456: SV.03, R26
// Ingen ny spärrlista: sändningen fortsätter med föregående lista och driften larmas direkt. Larmcronen, larmkön och utkorgen körs
// mot hela schemat i PGlite. Listorna skapas i provet. Bara leverantören av e-post är utbytt.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

type Mail = { to: string; subject: string; text: string; html: string }
const io = vi.hoisted(() => {
  process.env.PLATFORM_FALLBACK_FROM_EMAIL = 'avsandare@example.invalid'
  process.env.NEXT_PUBLIC_APP_URL = 'https://ops.example.invalid'
  process.env.CRON_SECRET = 'secret'
  return { db: null as unknown as PGlite, send: vi.fn() }
})
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/email/providers', () => ({ EmailProviderBeforeRequestError: class extends Error {}, getEmailProvider: () => ({ sendEmail: io.send }) }))
vi.mock('@/lib/email/withdrawalConfirmation', () => ({ preparePendingWithdrawalConfirmations: async () => ({ deferred: 0 }) }))

import { GET as alarmCron } from '@/app/api/cron/ediel/alarm-mail/route'
import { applyForwardMigration } from './helpers/forwardMigration'
import { A, B, createAlarmMailDatabase, DRIFT, id, OLDER_ALARMS, seed as seedDatabase } from './helpers/alarmMailDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const MIGRATION = '20270102200000_ediel_crl_overdue_alarm', HOUR = 3_600_000
const seed = (sql: string) => seedDatabase(io.db, sql)
const rows = async <T,>(sql: string) => (await io.db.query<T>(sql)).rows
const tick = async () => {
  await seed(`update tenant_email_outbox set created_at=created_at-interval '6 minutes'`)
  const response = await alarmCron(new NextRequest('https://ops.example.invalid/api/cron/ediel/alarm-mail', { headers: { authorization: 'Bearer secret' } }))
  expect((await response.json()).ok).toBe(true)
}
const mails = () => io.send.mock.calls.map(([mail]) => mail as Mail)
let dir: string
const stamp = (at: number) => new Date(at).toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
const lists = new Map<string, string>()
/** En äkta lista från en egen test-CA. */
function crl(ca: string, next: number, from = next - 48 * HOUR): string {
  const key = `${ca}:${next}:${from}`, p = (name: string) => join(dir, `${ca}.${name}`)
  if (lists.has(key)) return lists.get(key)!
  try { readFileSync(p('pem')) } catch {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('key'), '-out', p('pem'), '-days', '30', '-subj', `/CN=Synthetic ${ca}`, '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], { stdio: 'ignore' })
    writeFileSync(p('txt'), ''); writeFileSync(p('number'), '1000')
    writeFileSync(p('cnf'), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p('txt')}\ncertificate=${p('pem')}\nprivate_key=${p('key')}\ncrlnumber=${p('number')}\ndefault_md=sha256\n`)
  }
  execFileSync('openssl', ['ca', '-config', p('cnf'), '-gencrl', '-crl_lastupdate', stamp(from), '-crl_nextupdate', stamp(next), '-out', p('crl')], { stdio: 'ignore' })
  const pem = readFileSync(p('crl'), 'utf8')
  lists.set(key, pem)
  return pem
}
const start = Math.floor(Date.now() / 1000) * 1000, ago = (hours: number) => start - hours * HOUR
let next = 1000
async function edition(company: string, options: { environment?: string; crls?: string[]; fetched?: { ca: string; next: number }[]; validTo?: number } = {}) {
  const version = id(next++), environment = options.environment ?? 'production'
  await io.db.exec('set session_replication_role = replica')
  await io.db.query(`insert into gridex_certificate_trust.authority_versions select r.* from (select jsonb_populate_record(null::gridex_certificate_trust.authority_versions, $1::jsonb) r) x, lateral (select (x.r).*) r`,
    [JSON.stringify({ id: version, company_id: company, environment, receiver_ediel_id: version.slice(-5), register_version: '1', original_reference: 'r', original_sha256: 'a'.repeat(64), legal_authority_reference: 'r', process_authority_reference: 'r', owner_register_reference: 'r', publisher_role: 'r', anchors: ['x'], intermediates: [], crls: options.crls ?? [crl('initial', ago(-400))],
      recipient_fingerprints: ['x'], valid_from: new Date(ago(500)).toISOString(), valid_to: new Date(options.validTo ?? ago(-500)).toISOString(), published_at: new Date(ago(500)).toISOString()})])
  await io.db.exec('set session_replication_role = origin')
  for (const list of options.fetched ?? []) await fetched(version, company, list.ca, list.next)
  return version
}
/** Varje CA har sin egen källa i utgåvan. */
async function sourceOf(version: string, company: string, ca: string) {
  const url = `https://crl.example.invalid/${ca}.crl`, known = await io.db.query<{ id: string }>('select id from gridex_certificate_trust.crl_sources where authority_version_id=$1 and url=$2', [version, url])
  if (known.rows[0]) return known.rows[0].id
  const source = id(next++)
  await io.db.query(`insert into gridex_certificate_trust.crl_sources select r.* from (select jsonb_populate_record(null::gridex_certificate_trust.crl_sources, $1::jsonb) r) x, lateral (select (x.r).*) r`,
    [JSON.stringify({ id: source, authority_version_id: version, company_id: company, url, created_at: new Date(ago(500)).toISOString() })])
  return source
}
async function fetched(version: string, company: string, ca: string, at: number) {
  await io.db.exec('set session_replication_role = replica')
  const source = await sourceOf(version, company, ca)
  await io.db.query(`insert into gridex_certificate_trust.crl_snapshots select r.* from (select jsonb_populate_record(null::gridex_certificate_trust.crl_snapshots, $1::jsonb) r) x, lateral (select (x.r).*) r`,
    [JSON.stringify({ id: id(next++), source_id: source, company_id: company, crl_pem: crl(ca, at), crl_sha256: createHash('sha256').update(crl(ca, at)).digest('hex'), this_update: new Date(at - 48 * HOUR).toISOString(), next_update: new Date(at).toISOString(), fetched_at: new Date(start).toISOString(), recorded_at: new Date(start).toISOString() })])
  await io.db.exec('set session_replication_role = origin')
}
const kinds = async () => (await rows<{ kind: string }>('select kind from gridex_ops_alarm_mail_queue_v1() order by kind,event_key')).map(row => row.kind)

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-crl-alarm-'))
  io.db = await createAlarmMailDatabase([MIGRATION, '20270120545100_alarm_delivery_recipient'])
}, 300_000)
afterAll(async () => { await io.db?.close(); if (dir) rmSync(dir, { recursive: true, force: true }) })
beforeEach(async () => {
  io.send.mockReset().mockResolvedValue({ status: 'sent', providerMessageId: 'fake' })
  await seed(`delete from ops_alarm_mails; delete from tenant_email_outbox; delete from ediel_drift_alarms; delete from customer_operation_tasks; delete from gridex_certificate_trust.crl_snapshots; delete from gridex_certificate_trust.crl_sources; delete from gridex_certificate_trust.authority_versions`)
})

describe('SV.03 larm när ingen ny spärrlista finns', () => {
  it('ett mejl när listan har gått ut, en påminnelse efter 24 timmar och inget när en ny lista har hämtats', async () => {
    const version = await edition(A, { fetched: [{ ca: 'one', next: ago(2) }] })
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0]).toMatchObject({ to: DRIFT, subject: 'Larm i Gridex OPS: åtgärd behövs' })
    expect(mails()[0].text).toMatch(/^Ingen ny spärrlista har hämtats från en certifikatutfärdare\. .*föregående listan\.\nGäller hela plattformen\.\nEn ny lista skulle ha kommit senast \d{4}-\d\d-\d\d \d\d:\d\d svensk tid\.\nhttps:\/\/ops\.example\.invalid\/admin\/ediel\/certificate-trust\/certificates\n/)
    // 23 timmar går: samma lista är nu 25 timmar gammal.
    await seed(`update gridex_certificate_trust.crl_snapshots set next_update=next_update-interval '23 hours';
      update ops_alarm_mails set event_key=replace(event_key,'${ago(2) / 1000}','${ago(25) / 1000}')`)
    await tick(); await tick()
    expect(mails()).toHaveLength(2)
    expect(mails()[1].text).toContain('Påminnelse: spärrlistan')
    await seed('delete from ops_alarm_mails')
    expect(await kinds()).toEqual(['crl_overdue_reminder'])
    await fetched(version, A, 'one', ago(-20))
    expect(await kinds()).toEqual([])
  }, 60_000)
  it('påminnelsens tid är en driftinställning: 24 timmar från början, 1 till 168', async () => {
    const column = async () => (await rows<{ hours: number }>('select crl_reminder_hours hours from ops_alarm_mail_settings'))[0].hours
    expect(await column()).toBe(24)
    await edition(A, { fetched: [{ ca: 'one', next: ago(23) }] })
    expect(await kinds()).toEqual(['crl_overdue'])
    try {
      await io.db.exec('update ops_alarm_mail_settings set crl_reminder_hours=12')
      expect(await kinds()).toEqual(['crl_overdue_reminder'])
      for (const hours of [0, 169, 'null']) await expect(io.db.exec(`update ops_alarm_mail_settings set crl_reminder_hours=${hours}`)).rejects.toThrow()
    } finally { await io.db.exec('update ops_alarm_mail_settings set crl_reminder_hours=24') }
  })
  it('larmar inte medan listan gäller, inte för en avslutad utgåva och inte för en äldre lista när en nyare finns', async () => {
    await edition(A, { fetched: [{ ca: 'one', next: ago(-1) }, { ca: 'one', next: ago(30) }] })
    await edition(B, { fetched: [{ ca: 'one', next: ago(30) }], validTo: ago(1) })
    expect(await kinds()).toEqual([])
  })
  it('samma lista i två bolag ger ett larm utan bolagsnamn, och varje CA och miljö har sitt eget', async () => {
    await edition(A, { fetched: [{ ca: 'one', next: ago(2) }] }); await edition(B, { fetched: [{ ca: 'one', next: ago(2) }] })
    expect(await rows('select company_id,company_name,outbox_company_id=(select sending_company_id from ops_alarm_mail_settings) platform,recipient_email,urgent from gridex_ops_alarm_mail_queue_v1()'))
      .toEqual([{ company_id: null, company_name: null, platform: true, recipient_email: DRIFT, urgent: true }])
    await edition(A, { fetched: [{ ca: 'two', next: ago(2) }] }); await edition(A, { environment: 'test', fetched: [{ ca: 'one', next: ago(2) }] })
    expect(await kinds()).toEqual(['crl_overdue', 'crl_overdue', 'crl_overdue'])
    await tick()
    expect(mails()).toHaveLength(1)
    expect(mails()[0].text.match(/Testmiljö: /g)).toHaveLength(1)
    expect(mails()[0].text).not.toMatch(/Bolag [AB]/)
  }, 60_000)
  it('utgåvans startlista larmar tills en lista från samma CA har hämtats', async () => {
    const version = await edition(A, { crls: [crl('one', ago(3)), crl('two', ago(-3))] })
    expect(await rows(`select kind,extract(epoch from due_at)::bigint::text due from gridex_ops_alarm_mail_queue_v1()`)).toEqual([{ kind: 'crl_overdue', due: String(ago(3) / 1000) }])
    await fetched(version, A, 'two', ago(-20))
    expect(await kinds()).toEqual(['crl_overdue'])
    await fetched(version, A, 'one', ago(-20))
    expect(await kinds()).toEqual([])
  })
  it('en startlista som inte går att läsa larmar en gång, tills den är ersatt', async () => {
    await edition(A, { crls: ['trasig'] })
    expect(await kinds()).toEqual(['crl_unreadable'])
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    await edition(A, { environment: 'test', crls: ['trasig'] })
    expect(await kinds()).toEqual(['crl_unreadable'])
    expect(mails()[0].text).toMatch(/går inte att läsa eller saknar tid.*\nGäller hela plattformen\.\nIngen frist är registrerad\./)
  }, 60_000)
  it('startlistan bedöms för varje utgåva: en hämtad lista i ett bolag tystar inte ett annat', async () => {
    await edition(A, { crls: [crl('one', ago(3))], fetched: [{ ca: 'one', next: ago(-20) }] })
    expect(await kinds()).toEqual([])
    await edition(B, { crls: [crl('one', ago(3))] })
    expect(await kinds()).toEqual(['crl_overdue'])
  })
  it('kön läses snabbt även med många stora listor', async () => {
    await edition(A, { fetched: [{ ca: 'one', next: ago(-20) }] })
    await seed(`with v as (insert into gridex_certificate_trust.authority_versions select (jsonb_populate_record(v, jsonb_build_object('id',gen_random_uuid(),'receiver_ediel_id','x'||n))).* from gridex_certificate_trust.authority_versions v, generate_series(1,100) n returning id,company_id),
      s as (insert into gridex_certificate_trust.crl_sources(authority_version_id,company_id,url) select id,company_id,'https://crl.example.invalid/one.crl' from v returning id,company_id)
      insert into gridex_certificate_trust.crl_snapshots(source_id,company_id,crl_pem,crl_sha256,this_update,next_update,fetched_at)
      select s.id,s.company_id,replace(x.crl_pem,'-----END',repeat('AAAA',250000)||E'\\n-----END'),x.crl_sha256,x.this_update,now()-interval '1 hour',now() from s, (select * from gridex_certificate_trust.crl_snapshots limit 1) x`)
    const started = performance.now()
    expect(await kinds()).toEqual(['crl_overdue'])
    expect(performance.now() - started).toBeLessThan(3000)
  }, 60_000)
  it('läser tiden i en äkta lista rätt, även efter 2049, och svarar tomt för en trasig', async () => {
    const at = async (pem: string) => (await io.db.query<{ at: Date | null }>('select next_update at from gridex_certificate_trust.crl_head_v1($1)', [pem])).rows[0].at?.getTime() ?? null
    expect(await at(crl('one', ago(5)))).toBe(ago(5))
    expect(await at(crl('one', Date.UTC(2051, 0, 2, 3, 4, 5), ago(5)))).toBe(Date.UTC(2051, 0, 2, 3, 4, 5))
    for (const broken of ['', '-----BEGIN X509 CRL-----\nAAAA\n-----END X509 CRL-----', '-----BEGIN X509 CRL-----\n***\n-----END X509 CRL-----', crl('one', ago(5)).slice(0, 120)]) expect(await at(broken)).toBeNull()
  })
  it('bytets, uppsägningens och spärrlistans lager ligger i nummerordning, och de äldre larmen finns kvar i kön', async () => {
    await seed(`insert into ediel_drift_alarms(id,company_id,environment,alarm_kind,alarm_key,severity,summary) values('${id(900)}','${A}','production','ack_deadline_overdue','k','critical','x');
      insert into customer_operation_tasks(id,company_id,customer_id,task_type,status,priority,title,due_at,metadata) values('${id(901)}','${A}','${id(902)}','grid_termination_notice','open','high','x',now()-interval '1 day','{}')`)
    expect([...OLDER_ALARMS, MIGRATION]).toEqual([...OLDER_ALARMS, MIGRATION].sort())
    const layer = async (name: string) => (await rows<{ prosrc: string }>(`select prosrc from pg_proc where oid='public.${name}()'::regprocedure`))[0].prosrc
    expect(await layer('gridex_ops_alarm_mail_queue_v1')).toContain('gridex_ops_alarm_mail_queue_base_v1')
    expect(await layer('gridex_ops_alarm_mail_queue_base_v1')).toContain('gridex_ops_alarm_mail_queue_before_actor_test_v1')
    expect(await layer('gridex_ops_alarm_mail_queue_before_actor_test_v1')).toContain('gridex_termination_notice_alarms_v1')
    expect(await layer('gridex_ops_alarm_mail_queue_sources_v1')).toContain('switch24h:')
    await edition(A, { fetched: [{ ca: 'one', next: ago(2) }] })
    expect(await kinds()).toEqual(['ack_overdue', 'crl_overdue', 'termination_notice_late'])
  })
  it('ingen klientroll kan läsa larmen, och tjänsten når bara kön', async () => {
    const can = async (role: string) => (await rows<{ f: string }>(`select f from unnest(array['public.gridex_ops_alarm_mail_queue_v1()','public.gridex_ops_alarm_mail_queue_base_v1()','gridex_certificate_trust.crl_alarms_v1()','gridex_certificate_trust.crl_head_v1(text)']) f where has_function_privilege('${role}',f,'execute')`)).map(row => row.f)
    expect(await can('anon')).toEqual([]); expect(await can('authenticated')).toEqual([])
    expect(await can('service_role')).toEqual(['public.gridex_ops_alarm_mail_queue_v1()'])
  })
  it('migreringen stannar med ett tydligt fel och ändrar inget när uppsägningens larmlager saknas', async () => {
    // Schemat före bytets och uppsägningens larm. Senare fångster innehåller redan båda.
    const db = await createFullCanonicalDatabase('2b32d0b18')
    try {
      await db.exec(readFileSync(`supabase/migrations/${OLDER_ALARMS[3]}.sql`, 'utf8'))
      await expect(db.exec(`begin;${readFileSync(`supabase/migrations/${MIGRATION}.sql`, 'utf8')}`)).rejects.toThrow('ediel_crl_overdue_alarm_requires_20261227100000')
      await db.exec('rollback')
      expect((await db.query(`select to_regprocedure('public.gridex_ops_alarm_mail_queue_base_v1()') base, to_regprocedure('public.gridex_ops_alarm_mail_queue_v1()') is not null queue`)).rows).toEqual([{ base: null, queue: true }])
    } finally { await db.close() }
  }, 180_000)
})

describe('SV.03 när larmen för certifikat ligger ovanpå', () => {
  it('spärrlistans larm mejlas fortfarande bara en gång', async () => {
    for (const file of ['20270102202000_ediel_certificate_affected_companies', '20270102211000_ediel_certificate_alarms']) await applyForwardMigration(io.db, file)
    await edition(A, { fetched: [{ ca: 'one', next: ago(2) }] })
    await tick(); await tick()
    expect(mails()).toHaveLength(1)
    expect(await kinds()).toEqual([])
  }, 60_000)
})
