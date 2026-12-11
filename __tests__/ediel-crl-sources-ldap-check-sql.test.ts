// masterplan: TR-09, AT-TR-09
// Fel-ID: A-CRL-HAMTNING, M-10. Forward migration 20261213310000 widens crl_sources.url CHECK to the
// strict LDAP CDP form of EDIEL CA v2/v3, on top of 20261208810000 in PGlite.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const read = (f: string) => readFileSync(`supabase/migrations/${f}`, 'utf8')
const id = (n: number) => `41000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const company = id(1), version = id(2)
let db: PGlite, n = 0
const insert = (url: string) => db.query('insert into gridex_certificate_trust.crl_sources(id,authority_version_id,company_id,url) values ($1,$2,$3,$4)', [id(100 + ++n), version, company, url])

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.companies(id uuid primary key);
    create table public.company_memberships(company_id uuid, user_id uuid, status text, is_active boolean, accepted_at timestamptz);
    create table public.user_profiles(id uuid primary key, user_status text);
    create function public.gridex_actor_has_company_permission(a uuid, c uuid, p text) returns boolean language sql as $$ select true $$;
    insert into public.companies values ('${company}');`)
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
      `ldap://sodir01.expisoft.se:389/cn=${'a'.repeat(2048)}?certificateRevocationList;binary?`])
      await expect(insert(url)).rejects.toThrow(/crl_sources_url_check/)
  })
})
