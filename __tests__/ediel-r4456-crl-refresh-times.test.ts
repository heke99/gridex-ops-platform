// r4456: SV.15, C04
// The saved list's nextUpdate decides when the next one is fetched. The refresh runs minute by
// minute against the real SQL functions in PGlite. Own test CAs and addresses under example.invalid.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const rpc = vi.hoisted(() => ({ run: null as null | ((name: string, args: Record<string, unknown>) => Promise<unknown>) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  try { return { data: await rpc.run!(name, args), error: null } } catch (error) { return { data: null, error } }
} } }))

import { crlDerToPem, parseCrl } from '@/lib/ediel/security/crl/derCrl'
import type { CrlFetchPort, CrlLdapPort } from '@/lib/ediel/security/crl/crlFetch'
import { crlFetchDue, refreshCrlSources, supabaseCrlSnapshotStore } from '@/lib/ediel/security/crl/crlRefresh'

const migration = (name: string) => readFileSync(`supabase/migrations/${name}`, 'utf8')
const id = (n: number) => `43000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), alice = id(3), bob = id(4)
const HOST = 'crl.synthetic.example.invalid', ONE = `https://${HOST}/one.crl`, TWO = `https://${HOST}/two.crl`
const at = (clock: string) => new Date(`2027-01-15T${clock}:00.000Z`)
let dir: string, db: PGlite
const openssl = (args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' })
function createCa(name: string, subject = `/CN=Synthetic ${name}`) {
  const p = (file: string) => join(dir, `${name}-${file}`)
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('ca.key'), '-out', p('ca.pem'), '-days', '30', '-subj', subject])
  writeFileSync(p('index.txt'), ''); writeFileSync(p('number'), '1000')
  writeFileSync(p('ca.cnf'), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p('index.txt')}\ncertificate=${p('ca.pem')}\nprivate_key=${p('ca.key')}\ncrlnumber=${p('number')}\ndefault_md=sha256\n`)
  const stamp = (time: Date) => time.toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
  return { pem: readFileSync(p('ca.pem'), 'utf8'), crl: (from: Date, to: Date) => {
    openssl(['ca', '-config', p('ca.cnf'), '-gencrl', '-crl_lastupdate', stamp(from), '-crl_nextupdate', stamp(to), '-out', p('crl.pem')])
    const { der } = parseCrl(readFileSync(p('crl.pem')))
    return { der, pem: crlDerToPem(der) }
  } }
}
type List = { der: Buffer; pem: string }
let one: ReturnType<typeof createCa>, two: ReturnType<typeof createCa>, v3: ReturnType<typeof createCa>
let start: List, first: List, second: List, twoFirst: List

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-crl-times-'))
  one = createCa('one'); two = createCa('two'); v3 = createCa('v3', '/C=SE/O=Expisoft AB/CN=EDIEL CA v3')
  start = one.crl(new Date('2027-01-14T14:00:00Z'), at('02:00')); first = one.crl(at('02:00'), at('14:00')); second = one.crl(at('13:55'), new Date('2027-01-16T02:00:00Z'))
  twoFirst = two.crl(at('02:00'), at('14:00'))
}, 60_000)
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })

const service = async <T,>(sql: string, params: unknown[] = []) => {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select true $$;
    insert into public.companies values ('${companyA}'),('${companyB}');
    insert into public.user_profiles values ('${alice}','active'),('${bob}','active');
    insert into public.company_memberships select c.id,u.id,'active',true,now() from public.companies c cross join public.user_profiles u;`)
  for (const name of ['20260930163734_ediel_versioned_certificate_trust_authority_v1.sql', '20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql',
    '20261213310000_ediel_crl_sources_ldap_cdp.sql', '20261228200000_ediel_crl_refresh_due_times.sql']) await db.exec(migration(name))
  rpc.run = async (name, args) => {
    const keys = Object.keys(args)
    return (await service<{ r: unknown }>(`select public.${name}(${keys.map((key, index) => `${key}=>$${index + 1}`).join(',')}) as r`, Object.values(args)))[0].r
  }
})
afterEach(async () => { await db.close() })

async function publish(company: string, receiver: string, anchors: string[], points: string[]) {
  const scope = JSON.stringify({ companyId: company, environment: 'test', receiverEdielId: receiver, registerVersion: 'v1', originalReference: 'synthetic://o',
    legalAuthorityReference: 'L', processAuthorityReference: 'P', ownerRegisterReference: 'O', validFrom: '2026-01-01T00:00:00Z', validTo: '2099-01-01T00:00:00Z' })
  const materials = JSON.stringify({ recipientFingerprints: ['a'.repeat(64)], anchors, intermediates: [], crls: [start.pem], crlDistributionPoints: points })
  const [proposal] = await service<{ id: string }>('select public.gridex_ediel_certificate_trust_propose_v2($1,$2::jsonb,$3::bytea,$4::jsonb) as id', [alice, scope, new Uint8Array([1]), materials])
  await service('select public.gridex_ediel_certificate_trust_approve_v2($1,$2)', [bob, proposal.id])
}
/** What each address answers at the time: a list, or null for no answer. */
function directory(answer: (url: string, now: Date) => List | null) {
  const calls: string[] = []
  const run = async (clock: string | Date, extra: { ldap?: CrlLdapPort } = {}) => {
    const now = typeof clock === 'string' ? at(clock) : clock
    const fetch: CrlFetchPort = async url => {
      calls.push(`${now.toISOString().slice(11, 16)} ${url.slice(url.lastIndexOf('/') + 1)}`)
      const list = answer(url, now)
      if (!list) throw new Error('no answer')
      return new Response(new Uint8Array(list.der))
    }
    return refreshCrlSources({ store: supabaseCrlSnapshotStore(), allowedHosts: [HOST, 'ldap.synthetic.example.invalid'], fetch, now, timeoutMs: 1000, ...extra })
  }
  return { calls, run }
}
const saved = async () => (await db.query<{ company_id: string; crl_pem: string; next_update: Date; fetched_at: Date }>(
  'select company_id,crl_pem,next_update,fetched_at from gridex_certificate_trust.crl_snapshots order by recorded_at,company_id')).rows
const alarms = async () => (await db.query<{ code: string; failed_at: Date; company_id: string }>('select code,failed_at,company_id from gridex_certificate_trust.crl_fetch_alarms order by failed_at')).rows
const current = async (company: string, receiver: string) => (await service<{ r: { crls: string[] } }>("select public.gridex_ediel_certificate_trust_read_v1($1,'test',$2) as r", [company, receiver]))[0].r.crls
const minutes = (from: string, count: number) => Array.from({ length: count }, (_, minute) => new Date(at(from).getTime() + minute * 60_000))

describe('SV.15 the fetch starts three minutes before nextUpdate', () => {
  it('fetches a source without a list at once, then not until 13.57', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    const d = directory((_url, now) => now >= at('13:55') ? second : first)
    expect(await d.run('06:00')).toEqual({ refreshed: 1, failed: 0 })
    for (const clock of ['06:01', '08:00', '13:56']) expect(await d.run(clock)).toEqual({ refreshed: 0, failed: 0, notDue: 1 })
    expect(d.calls).toEqual(['06:00 one.crl'])
    expect(await d.run('13:57')).toEqual({ refreshed: 1, failed: 0 })
    expect(d.calls).toEqual(['06:00 one.crl', '13:57 one.crl'])
    expect(await current(companyA, '11111')).toEqual([second.pem])
  })

  it('an unchanged list is not a renewal: its times stay and the next minute asks again', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    const d = directory((_url, now) => now >= at('13:58') ? second : first)
    await d.run('06:00')
    const [before] = await saved()
    expect(await d.run('13:57')).toEqual({ refreshed: 0, failed: 0, unchanged: 1 })
    expect(await saved()).toEqual([before])
    expect(before.fetched_at).toEqual(at('06:00'))
    expect(await d.run('13:58')).toEqual({ refreshed: 1, failed: 0 })
    expect(d.calls.slice(1)).toEqual(['13:57 one.crl', '13:58 one.crl'])
    expect(await saved()).toHaveLength(2)
    expect(await alarms()).toEqual([])
  })

  it('without an answer: one attempt per minute, one failure row, the previous list stays', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    const d = directory((_url, now) => now < at('13:00') ? first : null)
    await d.run('06:00')
    for (const now of minutes('13:57', 6)) expect(await d.run(now)).toEqual({ refreshed: 0, failed: 1 })
    expect(d.calls).toHaveLength(7)
    expect(await alarms()).toEqual([{ code: 'crl_fetch_failed', failed_at: at('13:57'), company_id: companyA }])
    expect(await current(companyA, '11111')).toEqual([first.pem])
  })

  it('after the limit: every minute for a quarter, then every tenth minute, with one failure row per hour', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    const d = directory((_url, now) => now < at('13:00') ? first : null)
    await d.run('06:00')
    for (const now of minutes('13:57', 75)) await d.run(now)
    expect(d.calls.slice(1).map(call => call.slice(0, 5))).toEqual([
      '13:57', '13:58', '13:59', ...Array.from({ length: 15 }, (_, minute) => `14:${String(minute).padStart(2, '0')}`), '14:20', '14:30', '14:40', '14:50', '15:00', '15:10'])
    expect((await alarms()).map(alarm => alarm.failed_at)).toEqual([at('13:57'), at('15:00')])
  })

  it('a new list ends the episode: the next failure is saved at once', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    const third = one.crl(at('14:00'), at('14:10'))
    const d = directory((_url, now) => now < at('13:00') ? first : now.getTime() === at('14:01').getTime() ? third : null)
    await d.run('06:00')
    await d.run('13:57'); await d.run('14:01'); await d.run('14:07'); await d.run('14:08')
    expect((await alarms()).map(alarm => alarm.failed_at)).toEqual([at('13:57'), at('14:07')])
  })

  it('every tenth minute holds also when the runs start at different seconds', () => {
    const nextUpdate = '2027-01-15T14:00:30.000Z', from = at('14:20').getTime()
    const due = Array.from({ length: 60 }, (_, minute) => new Date(from + minute * 60_000 + (minute * 37 % 60) * 1000)).filter(now => crlFetchDue({ nextUpdate }, now))
    expect(due.map(now => now.toISOString().slice(11, 16))).toEqual(['14:20', '14:30', '14:40', '14:50', '15:00', '15:10'])
  })

  it('one failure row per hour also when two saved lists start at the same time', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    const twins = [one.crl(at('02:00'), at('13:00')), one.crl(at('02:00'), at('13:30'))]
    const d = directory((_url, now) => now < at('12:57') ? twins[0] : now < at('13:10') ? twins[1] : null)
    await d.run('06:00'); await d.run('12:58')
    expect(await saved()).toHaveLength(2)
    for (const now of minutes('13:27', 10)) await d.run(now)
    expect(await alarms()).toHaveLength(1)
  })

  it('a slow address does not push a later source past its minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2027-01-15T14:20:52Z'))
    try {
      const nextUpdate = '2027-01-15T14:00:00.000Z', asked: string[] = []
      const store = { listSources: async () => [ONE, TWO].map(url => ({ sourceId: url, url, caPems: [one.pem], nextUpdate, lastFailureAt: null })), saveSnapshot: async () => {}, recordFailure: async () => {} }
      const fetch: CrlFetchPort = async url => { asked.push(url); vi.setSystemTime(Date.now() + 10_000); throw new Error('no answer') }
      expect(await refreshCrlSources({ store, allowedHosts: [HOST], fetch, timeoutMs: 1000 })).toEqual({ refreshed: 0, failed: 2 })
      expect(asked).toEqual([ONE, TWO])
    } finally { vi.useRealTimers() }
  })

  it('a source with a check time is also fetched once a day, and hourly after a failure; others are not', () => {
    const day = { nextUpdate: '2027-01-20T14:00:00Z', checkedAt: '2027-01-14T08:00:00Z' }, due = (source: object, time: string) => crlFetchDue({ ...day, ...source }, new Date(`2027-01-15T${time}Z`))
    expect(due({}, '07:59:59')).toBe(false)
    expect(due({}, '08:00:00')).toBe(true)
    expect(due({ checkedAt: undefined }, '08:00:00')).toBe(false)
    expect(due({ lastFailureAt: '2027-01-15T08:00:00Z' }, '08:59:59')).toBe(false)
    expect(due({ lastFailureAt: '2027-01-15T08:00:00Z' }, '09:00:00')).toBe(true)
    // Nära utgången gäller den vanliga tiden, trots felet nyss.
    expect(due({ nextUpdate: '2027-01-15T08:10:00Z', lastFailureAt: '2027-01-15T08:00:00Z' }, '08:07:00')).toBe(true)
  })

  it('an unreadable saved time fetches rather than waits', () => {
    for (const nextUpdate of [null, undefined, 'not a time']) expect(crlFetchDue({ nextUpdate }, at('08:00'))).toBe(true)
  })
})

describe('C04 one request per address, one saved list per company and CA', () => {
  it('four sources in two companies share one request and get their own rows', async () => {
    for (const [company, receiver] of [[companyA, '11111'], [companyA, '22222'], [companyB, '11111'], [companyB, '22222']]) await publish(company, receiver, [one.pem], [ONE])
    const d = directory(() => first)
    expect(await d.run('06:00')).toEqual({ refreshed: 4, failed: 0 })
    expect(d.calls).toEqual(['06:00 one.crl'])
    expect((await saved()).map(row => row.company_id).sort()).toEqual([companyA, companyA, companyB, companyB])
  })

  it('a source that is not due does not stop a later one, and one company never decides when the other is fetched', async () => {
    await publish(companyA, '11111', [one.pem], [ONE]); await publish(companyB, '11111', [one.pem, two.pem], [TWO])
    const late = two.crl(at('02:00'), at('23:00'))
    const d = directory((url, now) => url === TWO ? late : now >= at('13:55') ? second : first)
    await d.run('06:00')
    expect(await d.run('13:57')).toEqual({ refreshed: 1, failed: 0, notDue: 1 })
    expect(d.calls.slice(2)).toEqual(['13:57 one.crl'])
    // The other order: the source that waits is listed first.
    const store = supabaseCrlSnapshotStore(), listed = (await store.listSources()).sort((a, b) => Date.parse(b.nextUpdate!) - Date.parse(a.nextUpdate!))
    const fetch: CrlFetchPort = async () => new Response(new Uint8Array(late.der))
    expect(await refreshCrlSources({ store: { ...store, listSources: async () => [listed[0], { ...listed[1], url: TWO, caPems: [two.pem], nextUpdate: null }] }, allowedHosts: [HOST], fetch, now: at('13:58') })).toEqual({ refreshed: 1, failed: 0, notDue: 1 })
  })

  it('a source without a list writes one failure row per hour, whatever the other source has written', async () => {
    await publish(companyA, '11111', [one.pem], [ONE]); await publish(companyB, '11111', [two.pem], [TWO])
    const d = directory((url, now) => url === TWO && now < at('06:03') ? twoFirst : null)
    for (const now of minutes('06:00', 3)) await d.run(now)
    expect((await alarms()).map(alarm => alarm.company_id)).toEqual([companyA])
    await db.exec('truncate gridex_certificate_trust.crl_snapshots, gridex_certificate_trust.crl_fetch_alarms')
    await publish(companyB, '22222', [two.pem], [TWO])
    const store = supabaseCrlSnapshotStore(), [source] = await store.listSources()
    await store.recordFailure(source.sourceId, 'crl_fetch_failed', at('07:00').toISOString())
    expect((await store.listSources()).filter(item => item.lastFailureAt !== null).map(item => item.sourceId)).toEqual([source.sourceId])
  })

  it('a list that cannot be saved is a failure of its own and does not stop the next source', async () => {
    await publish(companyA, '11111', [one.pem], [ONE]); await publish(companyB, '11111', [one.pem], [ONE])
    const run = rpc.run!; let saves = 0
    rpc.run = async (name, args) => { if (name === 'gridex_ediel_crl_snapshot_record_v1' && ++saves === 1) throw new Error('store unavailable'); return run(name, args) }
    expect(await directory(() => first).run('06:00')).toEqual({ refreshed: 1, failed: 1 })
    expect(await saved()).toHaveLength(1)
    expect((await alarms()).map(alarm => alarm.code)).toEqual(['crl_store_failed'])
  })

  it('an endless answer is read only to the limit', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    let read = 0
    const fetch: CrlFetchPort = async () => new Response(new ReadableStream({ pull(controller) { read += 1000; if (read > 100_000) controller.close(); else controller.enqueue(new Uint8Array(1000)) } }))
    expect(await refreshCrlSources({ store: supabaseCrlSnapshotStore(), allowedHosts: [HOST], fetch, now: at('06:00'), maxBytes: 5000, timeoutMs: 1000 })).toEqual({ refreshed: 0, failed: 1 })
    expect(read).toBeLessThan(10_000)
  })

  it('two lists in the same directory, or the same name in two directories, are separate searches', async () => {
    const address = (host: string, name: string) => `ldap://${host}:389/cn=${name},o=${name.endsWith('v2') ? 'Steria' : 'Expisoft'} AB,c=SE?certificateRevocationList;binary?`, host = 'ldap.synthetic.example.invalid', other = 'ldap2.synthetic.example.invalid'
    const v2 = createCa('v2', '/C=SE/O=Steria AB/CN=EDIEL CA v2'), asked: string[] = [], store = { saveSnapshot: async () => {}, recordFailure: async () => {},
      listSources: async () => [address(host, 'EDIEL CA v2'), address(host, 'EDIEL CA v3'), address(other, 'EDIEL CA v3')].map(url => ({ sourceId: url, url, caPems: [v2.pem, v3.pem] })) }
    // The CA of each list is matched by name before the search, so every source gets a CA with its own name.
    await refreshCrlSources({ store, allowedHosts: [host, other], fetch: async () => { throw new Error('unused') }, ldap: async query => { asked.push(`${query.host} ${query.dn}`); return [] }, now: at('06:00'), timeoutMs: 1000 })
    expect(new Set(asked).size).toBe(3); expect(asked).toHaveLength(3)
  })

  it('one CA without an answer does not stop the other', async () => {
    await publish(companyA, '11111', [one.pem, two.pem], [ONE, TWO])
    await publish(companyB, '11111', [one.pem, two.pem], [ONE, TWO])
    const d = directory(url => url === ONE ? null : twoFirst)
    expect(await d.run('06:00')).toEqual({ refreshed: 2, failed: 2 })
    expect(d.calls.sort()).toEqual(['06:00 one.crl', '06:00 two.crl'])
    expect((await saved()).map(row => row.crl_pem)).toEqual([twoFirst.pem, twoFirst.pem])
  })

  it.each([
    ['another status', { status: 503 }, 'crl_http_status'],
    ['a redirect', { status: 302, headers: { location: `https://${HOST}/moved.crl` } }, 'crl_http_status'],
    ['a list over the size limit', { status: 200 }, 'crl_too_large'],
    ['a declared size over the limit', { status: 200, headers: { 'content-length': '999999999' } }, 'crl_too_large'],
  ])('%s is read once and refused for every source', async (_name, init, code) => {
    await publish(companyA, '11111', [one.pem], [ONE]); await publish(companyB, '11111', [one.pem], [ONE])
    let requests = 0
    const fetch: CrlFetchPort = async () => { requests++; return new Response(init.status === 302 ? null : new Uint8Array(first.der), init) }
    expect(await refreshCrlSources({ store: supabaseCrlSnapshotStore(), allowedHosts: [HOST], fetch, now: at('06:00'), maxBytes: 64, timeoutMs: 1000 })).toEqual({ refreshed: 0, failed: 2 })
    expect(requests).toBe(1)
    expect((await alarms()).map(alarm => alarm.code)).toEqual([code, code])
  })

  it('a failure that cannot be saved does not stop the other source, but fails the run', async () => {
    await publish(companyA, '11111', [one.pem], [ONE])
    await publish(companyB, '11111', [two.pem], [TWO])
    const run = rpc.run!
    rpc.run = async (name, args) => { if (name === 'gridex_ediel_crl_fetch_failure_record_v1') throw new Error('store unavailable'); return run(name, args) }
    for (const failing of [ONE, TWO]) {
      await db.exec('begin')
      await expect(directory(url => url === failing ? null : url === ONE ? first : twoFirst).run('06:00')).rejects.toThrow('store unavailable')
      expect(await saved()).toHaveLength(1)
      await db.exec('rollback')
    }
  })

  it('company A without the signing CA is refused while company B gets the same list', async () => {
    await publish(companyA, '11111', [two.pem], [ONE])
    await publish(companyB, '11111', [one.pem], [ONE])
    const d = directory(() => first)
    expect(await d.run('06:00')).toEqual({ refreshed: 1, failed: 1 })
    expect((await saved()).map(row => row.company_id)).toEqual([companyB])
    expect((await alarms()).map(({ code, company_id }) => ({ code, company_id }))).toEqual([{ code: 'crl_signature_invalid', company_id: companyA }])
    expect(await current(companyA, '11111')).toEqual([start.pem])
  })

  it('LDAP sources share one search, also when the directory never answers', async () => {
    const address = 'ldap://ldap.synthetic.example.invalid:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
    await publish(companyA, '11111', [v3.pem], [address])
    await publish(companyB, '11111', [v3.pem], [address])
    const list = v3.crl(at('02:00'), at('14:00'))
    let searches = 0
    const hang: CrlLdapPort = () => { searches++; return new Promise(() => undefined) }
    const started = Date.now()
    expect(await directory(() => null).run('05:00', { ldap: hang })).toEqual({ refreshed: 0, failed: 2 })
    expect(searches).toBe(1)
    expect(Date.now() - started).toBeLessThan(1900)
    expect(await directory(() => null).run('06:00', { ldap: async () => { searches++; return [list.der] } })).toEqual({ refreshed: 2, failed: 0 })
    expect(searches).toBe(2)
  })
})

describe('the source function in the database', () => {
  it('only the server may list the sources', async () => {
    for (const role of ['anon', 'authenticated']) for (const name of ['public.gridex_ediel_crl_sources_v1()', 'gridex_certificate_trust.crl_sources_v1()']) {
      const { rows } = await db.query<{ allowed: boolean }>('select has_function_privilege($1,$2,$3) as allowed', [role, name, 'execute'])
      expect(rows).toEqual([{ allowed: false }])
    }
  })

  it('the migration stops when the function it replaces is not the known one', async () => {
    await expect(db.exec(migration('20261228200000_ediel_crl_refresh_due_times.sql'))).rejects.toThrow('ediel_crl_sources_prerequisite_changed')
  })
})
