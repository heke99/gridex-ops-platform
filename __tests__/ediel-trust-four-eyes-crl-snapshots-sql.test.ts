// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, G2-TLS-KLARTEXT. Forward migration 20261208810000 runs in PGlite on top of
// 20260930163734 against declared ports of companies/memberships/profiles/permission.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const v1 = readFileSync('supabase/migrations/20260930163734_ediel_versioned_certificate_trust_authority_v1.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql', 'utf8')
const admin = readFileSync('supabase/migrations/20261208810100_ediel_plaintext_alarm_and_trust_admin_reads.sql', 'utf8')
const id = (n: number) => `40000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), alice = id(2), bob = id(3), outsider = id(4)
let db: PGlite
const svc = async <T,>(sql: string, params: unknown[] = []) => {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
const scope = (version: string, from: string, to: string) => JSON.stringify({ companyId: company, environment: 'production', receiverEdielId: '12345', registerVersion: version,
  originalReference: 'synthetic://register', legalAuthorityReference: 'L', processAuthorityReference: 'P', ownerRegisterReference: 'O', validFrom: from, validTo: to })
const materials = JSON.stringify({ recipientFingerprints: ['a'.repeat(64)], anchors: ['ANCHOR'], intermediates: [], crls: ['BOOTSTRAP-CRL'], crlDistributionPoints: ['https://crl.synthetic.example.invalid/ca.crl'] })
const pem = (n: number) => `-----BEGIN X509 CRL-----\nSYNTHETIC${n}\n-----END X509 CRL-----\n`
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')
const propose = (actor: string, version = 'v1', from = '2026-01-01T00:00:00Z', to = '2099-01-01T00:00:00Z') =>
  svc<{ id: string }>('select public.gridex_ediel_certificate_trust_propose_v2($1,$2::jsonb,$3::bytea,$4::jsonb) as id', [actor, scope(version, from, to), new Uint8Array([1]), materials])
const approve = (actor: string, proposal: string) => svc<{ id: string }>('select public.gridex_ediel_certificate_trust_approve_v2($1,$2) as id', [actor, proposal])
const read = async () => (await svc<{ r: { crls: string[] } | null }>(`select public.gridex_ediel_certificate_trust_read_v1($1,'production','12345') as r`, [company]))[0].r

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select a <> '${outsider}'::uuid $$;
    insert into public.companies values ('${company}');
    insert into public.user_profiles values ('${alice}','active'),('${bob}','active'),('${outsider}','active');
    insert into public.company_memberships values ('${company}','${alice}','active',true,now()),('${company}','${bob}','active',true,now()),('${company}','${outsider}','active',true,now());
  `)
  await db.exec(v1)
  await db.exec(forward)
  await db.exec(admin)
})
afterAll(async () => { await db.close() })

describe('four-eyes publication', () => {
  let proposal: string
  it('refuses the proposer as approver and an unauthorized approver', async () => {
    proposal = (await propose(alice))[0].id
    await expect(approve(alice, proposal)).rejects.toThrow(/four_eyes_required/)
    await expect(approve(outsider, proposal)).rejects.toThrow(/not_authorized/)
  })
  it('publishes when a second authorized actor approves, and records both actors', async () => {
    await approve(bob, proposal)
    const rows = (await db.query<{ publisher_role: string }>('select publisher_role from gridex_certificate_trust.authority_versions')).rows
    expect(rows).toEqual([{ publisher_role: `four_eyes:${alice}:${bob}` }])
    expect((await read())!.crls).toEqual(['BOOTSTRAP-CRL'])
  })
  it('keeps one edition per counterparty x environment (no overlap)', async () => {
    const second = (await propose(bob, 'v2'))[0].id
    await expect(approve(alice, second)).rejects.toThrow(/overlap/)
  })
  it('denies direct table access to service_role', async () => {
    await expect(svc('select * from gridex_certificate_trust.crl_snapshots')).rejects.toThrow(/permission denied/)
  })
})

describe('CRL snapshots', () => {
  let source: string
  it('lists sources with CA material for the cron', async () => {
    const list = (await svc<{ l: { sourceId: string; url: string; caPems: string[] }[] }>('select public.gridex_ediel_crl_sources_v1() as l'))[0].l
    expect(list).toHaveLength(1); expect(list[0].caPems).toEqual(['ANCHOR']); source = list[0].sourceId
  })
  const record = (n: number, thisUpdate: string, hash = sha(pem(n))) => svc('select public.gridex_ediel_crl_snapshot_record_v1($1,$2,$3,$4,$5,$6)',
    [source, pem(n), hash, thisUpdate, '2099-01-01T00:00:00Z', thisUpdate])
  it('replaces the edition bootstrap CRL with the latest snapshot, edition unchanged', async () => {
    await record(1, '2026-12-08T10:00:00Z'); await record(2, '2026-12-08T11:00:00Z')
    expect((await read())!.crls).toEqual([pem(2)])
    const crls = (await db.query<{ crls: string[] }>('select crls from gridex_certificate_trust.authority_versions')).rows[0].crls
    expect(crls).toEqual(['BOOTSTRAP-CRL'])
  })
  it('refuses an older CRL (replay) and a hash mismatch', async () => {
    await expect(record(3, '2026-12-08T09:00:00Z')).rejects.toThrow(/older_than_current/)
    await expect(record(4, '2026-12-08T12:00:00Z', 'b'.repeat(64))).rejects.toThrow(/hash_mismatch/)
  })
  it('a failed fetch writes an alarm and the previous snapshot stays current', async () => {
    await svc('select public.gridex_ediel_crl_fetch_failure_record_v1($1,$2,$3)', [source, 'crl_http_status', '2026-12-08T13:00:00Z'])
    const alarms = (await db.query<{ code: string; previous_next_update: unknown }>('select code, previous_next_update from gridex_certificate_trust.crl_fetch_alarms')).rows
    expect(alarms).toHaveLength(1); expect(alarms[0].code).toBe('crl_http_status'); expect(alarms[0].previous_next_update).not.toBeNull()
    expect((await read())!.crls).toEqual([pem(2)])
  })
  it('snapshots and alarms are immutable', async () => {
    await expect(db.query('delete from gridex_certificate_trust.crl_snapshots where source_id = $1', [source])).rejects.toThrow(/immutable/)
  })
})

describe('plaintext alarm journal and admin overview', () => {
  const message = id(50)
  const overview = (actor: string) => svc<{ o: { proposals: unknown[]; crlAlarms: unknown[]; plaintextAlarms: { messageId: string }[] } }>(
    'select public.gridex_ediel_certificate_trust_admin_overview_v1($1,$2) as o', [actor, company])
  it('records one plaintext alarm per message (idempotent) with mandatory TLS', async () => {
    const first = (await svc<{ a: string }>(`select public.gridex_ediel_plaintext_alarm_record_v1($1,'production',$2,'12345') as a`, [company, message]))[0].a
    const again = (await svc<{ a: string }>(`select public.gridex_ediel_plaintext_alarm_record_v1($1,'production',$2,'12345') as a`, [company, message]))[0].a
    expect(again).toBe(first)
    expect((await db.query('select mandatory_tls from gridex_certificate_trust.plaintext_no_certificate_alarms')).rows).toEqual([{ mandatory_tls: true }])
  })
  it('lists open proposals, CRL alarms and plaintext alarms for an authorized actor only', async () => {
    const o = (await overview(alice))[0].o
    expect(o.proposals).toHaveLength(1)
    expect(o.crlAlarms).toHaveLength(1)
    expect(o.plaintextAlarms.map(a => a.messageId)).toEqual([message])
    await expect(overview(outsider)).rejects.toThrow(/not_authorized/)
  })
  it('a proposal can be rejected by another actor but not by the proposer', async () => {
    const open = (await overview(alice))[0].o.proposals as { id: string }[]
    await expect(svc('select public.gridex_ediel_certificate_trust_reject_v2($1,$2)', [bob, open[0].id])).rejects.toThrow(/four_eyes_required/)
    await svc('select public.gridex_ediel_certificate_trust_reject_v2($1,$2)', [alice, open[0].id])
    expect((await overview(alice))[0].o.proposals).toHaveLength(0)
  })
})
