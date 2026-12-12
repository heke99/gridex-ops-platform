// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-11. Forward migration 20261213900000 (CRL-källa föreslås av systemaktören,
// beslutas av en verklig behörig användare) i PGlite med check_function_bodies = on, ovanpå
// 20260930163734 → 20261208810000 → 20261208810100 → 20261213310000.
import { existsSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261213900000_ediel_crl_source_system_proposals.sql'
const read = (f: string) => readFileSync(`supabase/migrations/${f}`, 'utf8')
const id = (n: number) => `42000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const SYSTEM = '7e5e0000-0000-4000-8000-00000000c71a'
const company = id(1), other = id(2), owner = id(3), otherOwner = id(4), viewer = id(5)
const LDAP = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
const FP = 'a'.repeat(64)
const evidence = (fp = FP) => JSON.stringify({ source: 'system', issuer: 'CN=EDIEL CA v3, O=Expisoft AB, C=SE',
  certificates: [{ table: 'ediel_certificate_directory_cache', id: id(900), fingerprintSha256: fp }] })
let db: PGlite, edition: string, otherEdition: string

const svc = async <T,>(sql: string, params: unknown[] = []) => {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
const propose = (actor: string, companyId: string, version: string, url: string, ev = evidence()) =>
  svc<{ id: string | null }>('select public.gridex_ediel_crl_source_propose_v1($1,$2,$3,$4,$5::jsonb) as id', [actor, companyId, version, url, ev])
const decide = (actor: string, companyId: string, proposal: string, decision: string) =>
  svc<{ id: string | null }>('select public.gridex_ediel_crl_source_decide_v1($1,$2,$3,$4) as id', [actor, companyId, proposal, decision])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    set check_function_bodies = on;
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(instance_id uuid, id uuid primary key, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz,
      raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_super_admin boolean, created_at timestamptz, updated_at timestamptz, banned_until timestamptz,
      is_sso_user boolean, is_anonymous boolean, confirmation_token text, recovery_token text, email_change_token_new text, email_change text,
      email_change_token_current text, phone_change text, phone_change_token text, reauthentication_token text);
    create table public.companies(id uuid primary key, status text);
    create table public.company_memberships(id uuid primary key default gen_random_uuid(), company_id uuid, user_id uuid, role text, role_key text, membership_role text,
      status text, is_active boolean, joined_at timestamptz, accepted_at timestamptz, created_by uuid, updated_by uuid, status_reason text, metadata jsonb);
    create unique index on public.company_memberships(company_id,user_id) where company_id is not null and user_id is not null;
    create table public.user_profiles(id uuid primary key, user_status text);
    create table public.audit_logs(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text, metadata jsonb);
    create function public.gridex_user_company_ids() returns setof uuid language sql as $$ select null::uuid where false $$;
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql
      as $$ select p = 'communication.write' and a in ('${owner}'::uuid,'${otherOwner}'::uuid) $$;
    insert into public.companies values ('${company}','active'),('${other}','active');
    insert into public.user_profiles values ('${owner}','active'),('${otherOwner}','active'),('${viewer}','active');
    insert into public.company_memberships(company_id,user_id,status,is_active,accepted_at) values
      ('${company}','${owner}','active',true,now()),('${other}','${otherOwner}','active',true,now()),('${company}','${viewer}','active',true,now());`)
  for (const f of ['20260930163734_ediel_versioned_certificate_trust_authority_v1.sql', '20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql',
    '20261208810100_ediel_plaintext_alarm_and_trust_admin_reads.sql', '20261213310000_ediel_crl_sources_ldap_cdp.sql']) await db.exec(read(f))
  expect(existsSync(MIGRATION)).toBe(true)
  await db.exec(readFileSync(MIGRATION, 'utf8'))
  const insertEdition = async (c: string) => (await db.query<{ id: string }>(`insert into gridex_certificate_trust.authority_versions(company_id,environment,receiver_ediel_id,register_version,
    original_reference,original_sha256,legal_authority_reference,process_authority_reference,owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
    values ($1,'production','12345','v1','r','${'b'.repeat(64)}','L','P','O','2026-01-01','2099-01-01','["${FP}"]','["ANCHOR"]','[]','["CRL"]','four_eyes:x:y') returning id`, [c])).rows[0].id
  edition = await insertEdition(company)
  otherEdition = await insertEdition(other)
})
afterAll(async () => { await db?.close() })

describe('system actor', () => {
  it('exists as a login-disabled system account with a viewer membership in every company', async () => {
    const u = (await db.query<{ m: { system_account: boolean } }>(`select raw_app_meta_data m from auth.users where id=$1`, [SYSTEM])).rows[0]
    expect(u.m.system_account).toBe(true)
    const rows = (await db.query<{ company_id: string; role: string }>(`select company_id,role from public.company_memberships where user_id=$1 order by company_id`, [SYSTEM])).rows
    expect(rows).toEqual([{ company_id: company, role: 'viewer' }, { company_id: other, role: 'viewer' }])
  })
  it('membership cannot be removed outside the maintenance path', async () => {
    await expect(db.query(`delete from public.company_memberships where user_id=$1`, [SYSTEM])).rejects.toThrow(/system_actor_membership_protected/)
  })
  it('lists current editions with CA material for the job', async () => {
    const list = (await svc<{ l: Array<{ authorityVersionId: string; companyId: string; caPems: string[]; crlUrls: string[] }> }>('select public.gridex_ediel_crl_source_candidates_v1() as l'))[0].l
    expect(list.map(e => e.authorityVersionId).sort()).toEqual([edition, otherEdition].sort())
    expect(list[0].caPems).toEqual(['ANCHOR'])
  })
})

describe('system proposes, owner decides', () => {
  let proposal: string
  it('only the system actor may propose', async () => {
    await expect(propose(owner, company, edition, LDAP)).rejects.toThrow(/system_actor_required/)
  })
  it('rejects a URI that fails crl_url_valid_v1, wrong company and malformed evidence', async () => {
    await expect(propose(SYSTEM, company, edition, 'ldap://sodir01.expisoft.se:389/cn=Evil CA,c=SE?certificateRevocationList;binary?')).rejects.toThrow(/crl_source_url_invalid/)
    await expect(propose(SYSTEM, company, edition, 'http://crl.example.invalid/ca.crl')).rejects.toThrow(/crl_source_url_invalid/)
    await expect(propose(SYSTEM, other, edition, LDAP)).rejects.toThrow(/edition_not_current/)
    await expect(propose(SYSTEM, company, edition, LDAP, evidence('nothex'))).rejects.toThrow(/evidence_invalid/)
  })
  it('stores evidence and an audit row naming the system and the source fingerprint; idempotent per edition and URI', async () => {
    proposal = (await propose(SYSTEM, company, edition, LDAP))[0].id!
    expect((await propose(SYSTEM, company, edition, LDAP))[0].id).toBe(proposal)
    const row = (await db.query<{ evidence: { certificates: Array<{ fingerprintSha256: string }> }; proposed_by: string }>(
      'select evidence,proposed_by from gridex_certificate_trust.crl_source_proposals')).rows
    expect(row).toHaveLength(1)
    expect(row[0].proposed_by).toBe(SYSTEM)
    expect(row[0].evidence.certificates[0].fingerprintSha256).toBe(FP)
    const audit = (await db.query<{ actor_user_id: string; metadata: { source: string; evidence: { certificates: Array<{ fingerprintSha256: string }> } } }>(
      `select actor_user_id,metadata from public.audit_logs where action='ediel.crl_source.proposed'`)).rows
    expect(audit).toHaveLength(1)
    expect(audit[0].actor_user_id).toBe(SYSTEM)
    expect(audit[0].metadata.source).toBe('system')
    expect(audit[0].metadata.evidence.certificates[0].fingerprintSha256).toBe(FP)
  })
  it('lists the pending proposal with evidence for an authorized user only', async () => {
    const list = (await svc<{ l: Array<{ id: string; url: string }> }>('select public.gridex_ediel_crl_source_proposals_v1($1,$2) as l', [owner, company]))[0].l
    expect(list.map(p => p.url)).toEqual([LDAP])
    await expect(svc('select public.gridex_ediel_crl_source_proposals_v1($1,$2)', [otherOwner, company])).rejects.toThrow(/not_authorized/)
  })
  it('the system actor, a user without communication.write and another company cannot decide', async () => {
    await expect(decide(SYSTEM, company, proposal, 'approve')).rejects.toThrow(/not_authorized|four_eyes/)
    await expect(decide(viewer, company, proposal, 'approve')).rejects.toThrow(/not_authorized/)
    await expect(decide(otherOwner, other, proposal, 'approve')).rejects.toThrow(/not_open/)
    await expect(decide(otherOwner, company, proposal, 'approve')).rejects.toThrow(/not_authorized/)
  })
  it('the table CHECK keeps proposer and decider distinct even for a direct write', async () => {
    await expect(db.query(`update gridex_certificate_trust.crl_source_proposals set status='rejected',decided_by=proposed_by,decided_at=now()`)).rejects.toThrow(/check|proposer/i)
  })
  it('the owner approves: crl_sources row is created and the decision is audited', async () => {
    const source = (await decide(owner, company, proposal, 'approve'))[0].id
    const sources = (await db.query<{ id: string; url: string }>('select id,url from gridex_certificate_trust.crl_sources')).rows
    expect(sources).toEqual([{ id: source, url: LDAP }])
    const audit = (await db.query<{ actor_user_id: string; metadata: { proposedBy: string } }>(`select actor_user_id,metadata from public.audit_logs where action='ediel.crl_source.approved'`)).rows
    expect(audit).toEqual([{ actor_user_id: owner, metadata: expect.objectContaining({ proposedBy: SYSTEM }) }])
    await expect(decide(owner, company, proposal, 'reject')).rejects.toThrow(/not_open/)
  })
  it('an already published URI is not proposed again', async () => {
    expect((await propose(SYSTEM, company, edition, LDAP))[0].id).toBe(proposal)
    expect((await db.query('select 1 from gridex_certificate_trust.crl_source_proposals')).rows).toHaveLength(1)
  })
  it('reject leaves no crl source', async () => {
    const p = (await propose(SYSTEM, other, otherEdition, LDAP))[0].id!
    expect((await decide(otherOwner, other, p, 'reject'))[0].id).toBeNull()
    expect((await db.query(`select 1 from gridex_certificate_trust.crl_sources where company_id=$1`, [other])).rows).toHaveLength(0)
  })
  it('service_role has no direct table access', async () => {
    await expect(svc('select * from gridex_certificate_trust.crl_source_proposals')).rejects.toThrow(/permission denied/)
  })
})
