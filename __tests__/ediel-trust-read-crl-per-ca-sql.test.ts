// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-10. Regression for read_v1 in 20261208810000: the first stored snapshot replaced
// every start CRL of the edition. After 20261213310000 the latest verified CRL is chosen per CA (issuer),
// and a CA without a new list keeps its verified start CRL. Synthetic CAs/CRLs via openssl, PGlite only.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const migration = (f: string) => readFileSync(`supabase/migrations/${f}`, 'utf8')
const id = (n: number) => `42000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), alice = id(2), bob = id(3)
let dir: string, db: PGlite
const openssl = (args: string[]) => execFileSync('openssl', args, { stdio: ['ignore', 'pipe', 'ignore'] })
function ca(name: string, subj: string) {
  const p = (f: string) => join(dir, `${name}-${f}`)
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('ca.key'), '-out', p('ca.pem'), '-days', '30', '-subj', subj])
  writeFileSync(p('index.txt'), ''); writeFileSync(p('crlnumber'), '1000')
  writeFileSync(p('ca.cnf'), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p('index.txt')}\ncertificate=${p('ca.pem')}\nprivate_key=${p('ca.key')}\ncrlnumber=${p('crlnumber')}\ndefault_crl_days=1\ndefault_md=sha256\n`)
  return { pem: readFileSync(p('ca.pem'), 'utf8'), crl: () => { openssl(['ca', '-config', p('ca.cnf'), '-gencrl', '-out', p('crl.pem')]); return readFileSync(p('crl.pem'), 'utf8') } }
}
const svc = async <T,>(sql: string, params: unknown[] = []) => {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
const ldap = (dn: string) => `ldap://sodir01.expisoft.se:389/${dn}?certificateRevocationList;binary?`
const V2 = 'cn=EDIEL CA v2,o=Steria AB,c=SE', V3 = 'cn=EDIEL CA v3,o=Expisoft AB,c=SE'

async function load(withFix: boolean) {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select true $$;
    insert into public.companies values ('${company}');
    insert into public.user_profiles values ('${alice}','active'),('${bob}','active');
    insert into public.company_memberships values ('${company}','${alice}','active',true,now()),('${company}','${bob}','active',true,now());`)
  await db.exec(migration('20260930163734_ediel_versioned_certificate_trust_authority_v1.sql'))
  await db.exec(migration('20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql'))
  if (withFix) await db.exec(migration('20261213310000_ediel_crl_sources_ldap_cdp.sql'))
}

let v2: ReturnType<typeof ca>, v3: ReturnType<typeof ca>, v2Start: string, v3Start: string, v2New: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-read-crl-'))
  v2 = ca('v2', '/C=SE/O=Steria AB/CN=EDIEL CA v2'); v3 = ca('v3', '/C=SE/O=Expisoft AB/CN=EDIEL CA v3')
  v2Start = v2.crl(); v3Start = v3.crl(); v2New = v2.crl()
})
afterAll(async () => { if (dir) rmSync(dir, { recursive: true, force: true }); await db?.close() })

async function scenario(cdps: [string, string]) {
  const scope = JSON.stringify({ companyId: company, environment: 'production', receiverEdielId: '12345', registerVersion: 'v1', originalReference: 'o',
    legalAuthorityReference: 'L', processAuthorityReference: 'P', ownerRegisterReference: 'O', validFrom: '2026-01-01T00:00:00Z', validTo: '2099-01-01T00:00:00Z' })
  const materials = JSON.stringify({ recipientFingerprints: ['a'.repeat(64)], anchors: [v2.pem, v3.pem], intermediates: [], crls: [v2Start, v3Start], crlDistributionPoints: cdps })
  const proposal = (await svc<{ id: string }>('select public.gridex_ediel_certificate_trust_propose_v2($1,$2::jsonb,$3::bytea,$4::jsonb) as id', [alice, scope, new Uint8Array([1]), materials]))[0].id
  await svc('select public.gridex_ediel_certificate_trust_approve_v2($1,$2)', [bob, proposal])
  const sources = (await svc<{ l: { sourceId: string; url: string }[] }>('select public.gridex_ediel_crl_sources_v1() as l'))[0].l
  const v2Source = sources.find(s => s.url === cdps[0])!, v3Source = sources.find(s => s.url === cdps[1])!
  // V2 succeeds (new verified CRL), V3 fails (alarm, no snapshot).
  await svc('select public.gridex_ediel_crl_snapshot_record_v1($1,$2,$3,$4,$5,$6)', [v2Source.sourceId, v2New, createHash('sha256').update(v2New, 'utf8').digest('hex'),
    new Date(Date.now() + 1000).toISOString(), new Date(Date.now() + 86400_000).toISOString(), new Date().toISOString()])
  await svc('select public.gridex_ediel_crl_fetch_failure_record_v1($1,$2,$3)', [v3Source.sourceId, 'crl_fetch_failed', new Date().toISOString()])
  return (await svc<{ r: { crls: string[] } }>(`select public.gridex_ediel_certificate_trust_read_v1($1,'production','12345') as r`, [company]))[0].r.crls
}

describe('read_v1 CRL selection per CA', () => {
  it('before the fix: V2 success drops the V3 start CRL (reproduces the regression)', async () => {
    await load(false)
    const crls = await scenario(['https://crl.synthetic.example.invalid/v2.crl', 'https://crl.synthetic.example.invalid/v3.crl'])
    expect(crls).toEqual([v2New])
    await db.close()
  })
  it('after the fix: V2 uses its new verified CRL and V3 keeps its verified start CRL', async () => {
    await load(true)
    const crls = await scenario([ldap(V2), ldap(V3)])
    expect(crls).toEqual([v2New, v3Start])
  })
  it('refuses to replace a changed read_v1 body (prosrc pin)', async () => {
    await db.close()
    await load(false)
    await db.exec(`create or replace function gridex_certificate_trust.read_v1(p_company_id uuid,p_environment text,p_receiver_ediel_id text) returns jsonb language sql as $$ select null::jsonb $$`)
    await expect(db.exec(migration('20261213310000_ediel_crl_sources_ldap_cdp.sql'))).rejects.toThrow(/read_v1_prerequisite_changed/)
  })
})
