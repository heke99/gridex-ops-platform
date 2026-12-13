// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-11. Forward migration 20261214600000: CRL-källbeslut och förslagslistan kräver
// plattformssuperadmin (canonical_actor_is_platform_admin). En bolagsadministratör med communication.write
// nekas; en plattformsadmin utan bolagsmedlemskap får besluta; systemaktören kan aldrig besluta men kan
// fortfarande föreslå. PGlite med check_function_bodies = on, ovanpå 20260930163734 → 20261208810000 →
// 20261208810100 → 20261213310000 → 20261213900000. canonical_actor_is_platform_admin skapas med den exakta
// kroppen ur 20260802203000 så att migrationens sha256-pinning provas mot den verkliga källan.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const MIGRATION = 'supabase/migrations/20261214600000_ediel_crl_source_platform_admin_only.sql'
const read = (f: string) => readFileSync(`supabase/migrations/${f}`, 'utf8')
const id = (n: number) => `43000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const SYSTEM = '7e5e0000-0000-4000-8000-00000000c71a'
const company = id(1), other = id(2), companyAdmin = id(3), platformAdmin = id(4), platformRoleAdmin = id(5),
  inactivePlatformAdmin = id(6), companyScopedSuperAdmin = id(7)
const LDAP = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'
const LDAP_V2 = 'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v2,o=Steria AB,c=SE?certificateRevocationList;binary?'
const FP = 'a'.repeat(64)
const evidence = JSON.stringify({ source: 'system', issuer: 'CN=EDIEL CA v3, O=Expisoft AB, C=SE',
  certificates: [{ table: 'ediel_certificate_directory_cache', id: id(900), fingerprintSha256: FP }] })
let db: PGlite, edition: string, otherEdition: string

// Exakt funktionsdefinition ur den senaste migrationen som definierar hjälparen.
const platformAdminFunction = () => {
  const src = read('20260802203000_canonical_runtime_consistency_hardening.sql')
  const m = src.match(/create or replace function public\.canonical_actor_is_platform_admin\(p_user_id uuid\)[\s\S]*?\$function\$;/)
  if (!m) throw new Error('canonical_actor_is_platform_admin definition not found')
  return m[0]
}

const svc = async <T,>(sql: string, params: unknown[] = []) => {
  await db.exec('set role service_role')
  try { return (await db.query<T>(sql, params)).rows } finally { await db.exec('reset role') }
}
const propose = (actor: string, companyId: string, version: string, url: string) =>
  svc<{ id: string | null }>('select public.gridex_ediel_crl_source_propose_v1($1,$2,$3,$4,$5::jsonb) as id', [actor, companyId, version, url, evidence])
const decide = (actor: string, companyId: string, proposal: string, decision: string) =>
  svc<{ id: string | null }>('select public.gridex_ediel_crl_source_decide_v1($1,$2,$3,$4) as id', [actor, companyId, proposal, decision])
const list = (actor: string, companyId: string) =>
  svc<{ l: Array<{ id: string; url: string }> }>('select public.gridex_ediel_crl_source_proposals_v1($1,$2) as l', [actor, companyId])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    set check_function_bodies = on;
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(instance_id uuid, id uuid primary key, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz,
      raw_app_meta_data jsonb, raw_user_meta_data jsonb, is_super_admin boolean, created_at timestamptz, updated_at timestamptz, banned_until timestamptz,
      is_sso_user boolean, is_anonymous boolean, confirmation_token text, recovery_token text, email_change_token_new text, email_change text,
      email_change_token_current text, phone_change text, phone_change_token text, reauthentication_token text, deleted_at timestamptz);
    create table public.companies(id uuid primary key, status text);
    create table public.company_memberships(id uuid primary key default gen_random_uuid(), company_id uuid, user_id uuid, role text, role_key text, membership_role text,
      status text, is_active boolean, joined_at timestamptz, accepted_at timestamptz, created_by uuid, updated_by uuid, status_reason text, metadata jsonb);
    create unique index on public.company_memberships(company_id,user_id) where company_id is not null and user_id is not null;
    create table public.user_profiles(id uuid primary key, user_status text);
    create table public.audit_logs(id uuid primary key default gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text, metadata jsonb);
    create table public.admin_users(user_id uuid, role text, is_active boolean);
    create table public.roles(id uuid primary key, key text, name text);
    create table public.user_roles(user_id uuid, company_id uuid, role text, role_id uuid, is_active boolean, status text);
    create function public.gridex_normalize_platform_role(p text) returns text language sql immutable as $$ select lower(trim(p)) $$;
    create function public.gridex_user_company_ids() returns setof uuid language sql as $$ select null::uuid where false $$;
    -- Bolagsadministratören har communication.write i sitt bolag; plattformsadmins har det inte.
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql
      as $$ select p = 'communication.write' and a = '${companyAdmin}'::uuid and c = '${company}'::uuid $$;
    insert into public.companies values ('${company}','active'),('${other}','active');
    insert into auth.users(id, raw_app_meta_data) values ('${companyAdmin}','{}'),('${platformAdmin}','{}'),('${platformRoleAdmin}','{}'),
      ('${inactivePlatformAdmin}','{}'),('${companyScopedSuperAdmin}','{}');
    insert into public.user_profiles values ('${companyAdmin}','active'),('${platformAdmin}','active'),('${platformRoleAdmin}','active'),
      ('${inactivePlatformAdmin}','active'),('${companyScopedSuperAdmin}','active'),('${SYSTEM}','active');
    insert into public.company_memberships(company_id,user_id,status,is_active,accepted_at) values
      ('${company}','${companyAdmin}','active',true,now()),('${company}','${companyScopedSuperAdmin}','active',true,now());
    insert into public.admin_users values ('${platformAdmin}','super_admin',true),('${inactivePlatformAdmin}','super_admin',false);
    insert into public.user_roles values ('${platformRoleAdmin}',null,'Platform_Admin',null,true,'active'),
      ('${companyScopedSuperAdmin}','${company}','super_admin',null,true,'active');`)
  await db.exec(platformAdminFunction())
  for (const f of ['20260930163734_ediel_versioned_certificate_trust_authority_v1.sql', '20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql',
    '20261208810100_ediel_plaintext_alarm_and_trust_admin_reads.sql', '20261213310000_ediel_crl_sources_ldap_cdp.sql',
    '20261213900000_ediel_crl_source_system_proposals.sql']) await db.exec(read(f))
  await db.exec(readFileSync(MIGRATION, 'utf8'))
  const insertEdition = async (c: string) => (await db.query<{ id: string }>(`insert into gridex_certificate_trust.authority_versions(company_id,environment,receiver_ediel_id,register_version,
    original_reference,original_sha256,legal_authority_reference,process_authority_reference,owner_register_reference,valid_from,valid_to,recipient_fingerprints,anchors,intermediates,crls,publisher_role)
    values ($1,'production','12345','v1','r','${'b'.repeat(64)}','L','P','O','2026-01-01','2099-01-01','["${FP}"]','["ANCHOR"]','[]','["CRL"]','four_eyes:x:y') returning id`, [c])).rows[0].id
  edition = await insertEdition(company)
  otherEdition = await insertEdition(other)
})
afterAll(async () => { await db?.close() })

describe('prerequisite pin', () => {
  it('refuses to apply when canonical_actor_is_platform_admin has a different body', async () => {
    const pin = readFileSync(MIGRATION, 'utf8').match(/DO \$pin\$[\s\S]*?END \$pin\$;/)![0]
    await db.exec('begin')
    try {
      await db.exec(`create or replace function public.canonical_actor_is_platform_admin(p_user_id uuid) returns boolean language sql stable as $$ select true $$`)
      await expect(db.exec(pin)).rejects.toThrow(/platform_admin_prerequisite_changed/)
    } finally { await db.exec('rollback') }
  })
})

describe('CRL source decisions are platform-admin only', () => {
  let proposal: string
  it('the system actor can still propose', async () => {
    proposal = (await propose(SYSTEM, company, edition, LDAP))[0].id!
    expect(proposal).toMatch(/^[0-9a-f-]{36}$/)
  })
  it('a company admin with communication.write cannot list or decide', async () => {
    await expect(list(companyAdmin, company)).rejects.toThrow(/ediel_certificate_trust_config_actor_not_authorized/)
    await expect(decide(companyAdmin, company, proposal, 'approve')).rejects.toThrow(/ediel_crl_source_decider_not_authorized/)
    await expect(decide(companyAdmin, company, proposal, 'reject')).rejects.toThrow(/ediel_crl_source_decider_not_authorized/)
  })
  it('refusals carry SQLSTATE 42501', async () => {
    await expect(decide(companyAdmin, company, proposal, 'approve')).rejects.toMatchObject({ code: '42501' })
    await expect(list(companyAdmin, company)).rejects.toMatchObject({ code: '42501' })
  })
  it('an inactive platform admin row and a company-scoped super_admin role do not qualify', async () => {
    await expect(decide(inactivePlatformAdmin, company, proposal, 'approve')).rejects.toThrow(/decider_not_authorized/)
    await expect(decide(companyScopedSuperAdmin, company, proposal, 'approve')).rejects.toThrow(/decider_not_authorized/)
    await expect(list(companyScopedSuperAdmin, company)).rejects.toThrow(/not_authorized/)
  })
  it('the system actor can neither list nor decide', async () => {
    await expect(decide(SYSTEM, company, proposal, 'approve')).rejects.toThrow(/decider_not_authorized/)
    await expect(list(SYSTEM, company)).rejects.toThrow(/not_authorized/)
  })
  it('the system actor cannot decide even if it were given a platform role', async () => {
    const banned = (await db.query<{ b: string }>(`select banned_until b from auth.users where id=$1`, [SYSTEM])).rows[0].b
    await db.query(`insert into public.admin_users values ($1,'super_admin',true)`, [SYSTEM])
    await db.query(`update auth.users set banned_until=null where id=$1`, [SYSTEM])
    try {
      expect((await db.query<{ a: boolean }>('select public.canonical_actor_is_platform_admin($1) a', [SYSTEM])).rows[0].a).toBe(true)
      await expect(decide(SYSTEM, company, proposal, 'approve')).rejects.toThrow(/decider_not_authorized/)
    } finally {
      await db.query(`delete from public.admin_users where user_id=$1`, [SYSTEM])
      await db.query(`update auth.users set banned_until=$2 where id=$1`, [SYSTEM, banned])
    }
  })
  it('a platform admin without company membership lists the pending proposal for that company only', async () => {
    expect((await list(platformAdmin, company))[0].l.map(p => p.url)).toEqual([LDAP])
    expect((await list(platformAdmin, other))[0].l).toEqual([])
  })
  it('tenant scoping holds: a proposal cannot be decided under another company', async () => {
    await expect(decide(platformAdmin, other, proposal, 'approve')).rejects.toThrow(/not_open/)
  })
  it('a platform admin approves: crl source created and decision audited', async () => {
    const source = (await decide(platformAdmin, company, proposal, 'approve'))[0].id
    const sources = (await db.query<{ id: string; url: string; company_id: string }>('select id,url,company_id from gridex_certificate_trust.crl_sources')).rows
    expect(sources).toEqual([{ id: source, url: LDAP, company_id: company }])
    const audit = (await db.query<{ company_id: string; actor_user_id: string; metadata: { proposedBy: string } }>(
      `select company_id,actor_user_id,metadata from public.audit_logs where action='ediel.crl_source.approved'`)).rows
    expect(audit).toEqual([{ company_id: company, actor_user_id: platformAdmin, metadata: expect.objectContaining({ proposedBy: SYSTEM }) }])
    await expect(decide(platformAdmin, company, proposal, 'reject')).rejects.toThrow(/not_open/)
  })
  it('a platform admin via a company-less user_roles role may reject', async () => {
    const p = (await propose(SYSTEM, other, otherEdition, LDAP_V2))[0].id!
    expect((await decide(platformRoleAdmin, other, p, 'reject'))[0].id).toBeNull()
    expect((await db.query(`select 1 from gridex_certificate_trust.crl_sources where company_id=$1`, [other])).rows).toHaveLength(0)
  })
  it('grants are unchanged: only service_role may execute the inner functions', async () => {
    const rows = (await db.query<{ f: string; anon: boolean; auth: boolean; svc: boolean }>(`
      select f, has_function_privilege('anon',f,'execute') anon, has_function_privilege('authenticated',f,'execute') auth,
        has_function_privilege('service_role',f,'execute') svc
      from unnest(array['gridex_certificate_trust.crl_source_decide_v1(uuid,uuid,uuid,text)','gridex_certificate_trust.crl_source_proposals_v1(uuid,uuid)']) f`)).rows
    expect(rows.every(r => !r.anon && !r.auth && r.svc)).toBe(true)
  })
})
