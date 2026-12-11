// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-10. Forward migration 20261213310000 widens crl_sources.url CHECK to the
// strict LDAP CDP form of EDIEL CA v2/v3 (CHECK and propose_v2), on top of 20261208810000 in PGlite.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(`supabase/migrations/${f}`, 'utf8')
const id = (n: number) => `41000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), version = id(2)
let db: PGlite, n = 0
const actorA = id(3)
const insert = (url: string) => db.query('insert into gridex_certificate_trust.crl_sources(id,authority_version_id,company_id,url) values ($1,$2,$3,$4)', [id(100 + ++n), version, company, url])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select true $$;
    insert into public.companies values ('${company}');
    insert into public.user_profiles values ('${actorA}','active');
    insert into public.company_memberships values ('${company}','${actorA}','active',true,now());`)
  await db.exec(read('20260930163734_ediel_versioned_certificate_trust_authority_v1.sql'))
  await db.exec(read('20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql'))
  await db.exec(read('20261213310000_ediel_crl_sources_ldap_cdp.sql'))
  await db.exec(`alter table gridex_certificate_trust.crl_sources drop constraint crl_sources_authority_version_id_fkey`)
})
afterAll(async () => { await db.close() })

describe('crl_sources.url CHECK after 20261213310000', () => {
  it('accepts https and the strict LDAP CDP form from the matrix', async () => {
    for (const url of ['https://crl.synthetic.example.invalid/ca.crl',
      'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v2,o=Steria AB,c=SE?certificateRevocationList;binary?',
      'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?'])
      await expect(insert(url)).resolves.toBeDefined()
  })
  it('rejects other schemes, userinfo, missing port, wrong attribute, control characters and overlong values', async () => {
    for (const url of ['http://crl.synthetic.example.invalid/ca.crl', 'ldaps://sodir01.expisoft.se:636/cn=X,c=SE?certificateRevocationList;binary?',
      'ldap://u:p@sodir01.expisoft.se:389/cn=X,c=SE?certificateRevocationList;binary?', 'ldap://sodir01.expisoft.se/cn=X,c=SE?certificateRevocationList;binary?',
      'ldap://sodir01.expisoft.se:389/cn=X,c=SE?userCertificate;binary?', 'ldap://sodir01.expisoft.se:389/cn=X,c=SE?certificateRevocationList?',
      'ldap://sodir01.expisoft.se:389/cn=X,c=SE?certificateRevocationList;binary?sub', 'ldap://sodir01.expisoft.se:389/cn=X\n,c=SE?certificateRevocationList;binary?',
      'ldap://sodir01.expisoft.se:389/cn=X%2C,c=SE?certificateRevocationList;binary?',
      'ldap://sodir01.expisoft.se:389/cn=Other CA,o=Other AB,c=SE?certificateRevocationList;binary?',
      'ldap://sodir01.expisoft.se:3389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?',
      'ldap://u@sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?',
      'ldap://sodir01.expisoft.se:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?userCertificate;binary?',
      `ldap://sodir01.expisoft.se:389/cn=${'a'.repeat(2048)}?certificateRevocationList;binary?`])
      await expect(insert(url)).rejects.toThrow(/crl_sources_url_check/)
  })
})

describe('propose_v2 after 20261213310000', () => {
  const scope = JSON.stringify({ companyId: company, environment: 'production', receiverEdielId: '12345', registerVersion: 'v1', originalReference: 'o',
    legalAuthorityReference: 'L', processAuthorityReference: 'P', ownerRegisterReference: 'O', validFrom: '2026-01-01T00:00:00Z', validTo: '2099-01-01T00:00:00Z' })
  const propose = (cdp: string) => db.query('select gridex_certificate_trust.propose_v2($1,$2::jsonb,$3::bytea,$4::jsonb) as id', [actorA, scope, new Uint8Array([1]),
    JSON.stringify({ recipientFingerprints: ['a'.repeat(64)], anchors: ['A'], intermediates: [], crls: ['C'], crlDistributionPoints: [cdp] })])
  it('accepts the Ediel CA LDAP CDP and https, refuses other LDAP DNs', async () => {
    await expect(propose('ldap://sodir01.expisoft.se:389/cn=EDIEL CA v2,o=Steria AB,c=SE?certificateRevocationList;binary?')).resolves.toBeDefined()
    await db.exec(`delete from gridex_certificate_trust.publication_proposals`)
    await expect(propose('ldap://sodir01.expisoft.se:389/cn=Other CA,o=Other AB,c=SE?certificateRevocationList;binary?')).rejects.toThrow(/public_originals_invalid/)
    await expect(propose('http://crl.synthetic.example.invalid/ca.crl')).rejects.toThrow(/public_originals_invalid/)
  })
  it('refuses a changed propose_v2 body before replacing it (prosrc pin)', async () => {
    const pinned = new PGlite()
    await pinned.exec(`create role anon; create role authenticated; create role service_role; create table public.companies(id uuid primary key);
      create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
      create table public.user_profiles(id uuid primary key, user_status text);
      create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select true $$;`)
    await pinned.exec(read('20260930163734_ediel_versioned_certificate_trust_authority_v1.sql'))
    await pinned.exec(read('20261208810000_ediel_trust_four_eyes_and_crl_snapshots.sql'))
    await pinned.exec(`create or replace function gridex_certificate_trust.propose_v2(p_actor uuid,p_scope jsonb,p_original_register bytea,p_materials jsonb) returns uuid language sql as $$ select null::uuid $$`)
    await expect(pinned.exec(read('20261213310000_ediel_crl_sources_ldap_cdp.sql'))).rejects.toThrow(/prerequisite_changed/)
    await pinned.close()
  })
})
