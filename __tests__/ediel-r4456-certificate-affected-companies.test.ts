// r4456: NY.55, C07
// Sidan och läsningen körs mot hela databasschemat i PGlite. Certifikaten skapas i provet.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, guard: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: pgliteServiceClient(() => io.db) }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminAccess: io.guard }))
vi.mock('@/lib/ediel/security/crlSourceProposals', () => ({ readPendingCrlSourceProposals: async () => [] }))
vi.mock('@/app/admin/ediel/certificate-trust/certificates/actions', () => ({ decideCrlSourceAction: vi.fn(), runCrlSourceProposalsNowAction: vi.fn(), saveCertificateRenewalAction: vi.fn() }))

import CertificateInventoryPage from '@/app/admin/ediel/certificate-trust/certificates/page'
import { readCertificateImpact } from '@/lib/ediel/certificates/affectedCompanies'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), C = id(3), PERSON = id(11), SHARED = 'gemensam@example.invalid', OWN = 'egen@example.invalid'
let dir: string
const pem: Record<string, string> = {}
const seed = (sql: string) => io.db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)
const affected = async (certificate: string) => (await io.db.query<{ company_name: string; responsible_name: string | null }>(
  'select company_name,responsible_name from public.gridex_certificate_affected_companies_v1($1)', [certificate])).rows
const names = async (certificate: string) => (await affected(certificate)).map(row => row.company_name)
const certificate = async (n: number, values: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = { id: id(n), company_id: null, scope: 'platform_shared', environment: 'production', usage: 'inbound_private', purpose: 'encryption', status: 'active', display_name: `cert-${n}`,
    certificate_fingerprint: `f${n}`, secret_reference: 'hemlig-referens', p12_secret_ref: 'hemlig-p12', public_certificate_pem: pem.shared, valid_to: new Date(Date.now() + 40 * 86_400_000).toISOString(), ...values }
  await io.db.exec('set session_replication_role = replica')
  await io.db.query(`insert into ediel_certificates(${Object.keys(row)}) values(${Object.keys(row).map((_, i) => `$${i + 1}`)})`, Object.values(row))
  await io.db.exec('set session_replication_role = origin')
  return id(n)
}
const mailbox = (n: number, company: string | null, email: string | null, extra = "'production',true") => seed(`insert into ediel_mailboxes(id,company_id,mailbox_name,email_address,is_shared_platform_mailbox,environment,is_active)
  values('${id(n)}',${company ? `'${company}'` : 'null'},'m',${email ? `'${email}'` : 'null'},${company === null},${extra})`)
const page = async () => renderToStaticMarkup(await CertificateInventoryPage())

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-affected-'))
  for (const [name, email] of [['shared', SHARED], ['own', OWN], ['capital', 'Egen@Example.invalid'], ['longer', `x${OWN}`]]) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, name), '-days', '40', '-subj', `/CN=${name}`, '-addext', `subjectAltName=email:${email}`], { stdio: 'ignore' })
    pem[name] = readFileSync(join(dir, name), 'utf8')
  }
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20270102202000_ediel_certificate_affected_companies')
}, 180_000)
afterAll(async () => { await io.db?.close(); if (dir) rmSync(dir, { recursive: true, force: true }) })
beforeEach(async () => {
  io.guard.mockReset().mockResolvedValue({ companyId: A, isPlatformAdmin: true, userId: PERSON, email: null })
  await seed(`delete from ediel_certificates; delete from ediel_mailboxes; delete from tenant_actor_identifiers; delete from company_memberships; delete from user_profiles; delete from auth.users; delete from companies;
    insert into companies(id,name,status,operations_contact) values('${A}','Bolag A','active','{"email":"drift@example.invalid"}'),('${B}','Bolag B','active','{}'),('${C}','Bolag C','active','{}');
    insert into auth.users(id,email) values('${PERSON}','drift@example.invalid'); insert into user_profiles(id,email,full_name,user_status) values('${PERSON}','drift@example.invalid','Drift Ansvarig','active');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key) values('${A}','${PERSON}','active',true,now(),'operations');
    insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value) select c,'production',gen_random_uuid(),'EdielId',v from (values('${A}'::uuid,'11111'),('${B}'::uuid,'22222'),('${C}'::uuid,'33333')) t(c,v)`)
  await mailbox(50, null, SHARED); await mailbox(51, C, OWN)
})

describe('NY.55 vilka bolag ett eget certifikat berör', () => {
  it('ett gemensamt certifikat berör bolagen utan egen brevlåda, med ansvarig eller tomt', async () => {
    expect(await affected(await certificate(60))).toEqual([{ company_name: 'Bolag A', responsible_name: 'Drift Ansvarig' }, { company_name: 'Bolag B', responsible_name: null }])
  })
  it('ett bolagseget certifikat berör bara det bolaget', async () => {
    expect(await names(await certificate(61, { company_id: A, scope: 'tenant_owned' }))).toEqual(['Bolag A'])
  })
  it.each([
    ['avstängd', OWN, "'production',false"], ['i en annan miljö', OWN, "'test',true"], ['utan adress', null, "'production',true"],
  ])('en egen brevlåda som är %s räknas inte: bolaget använder den gemensamma', async (_name, email, extra) => {
    await seed('delete from ediel_mailboxes where company_id is not null'); await mailbox(52, C, email, extra)
    expect(await names(await certificate(60))).toEqual(['Bolag A', 'Bolag B', 'Bolag C'])
  })
  it.each([
    ['bolaget är pausat', `update companies set status='paused' where id='${B}'`],
    ['bolaget är avstängt', `update companies set is_active=false where id='${B}'`],
    ['Ediel-id saknas', `delete from tenant_actor_identifiers where company_id='${B}'`],
    ['Ediel-id har upphört', `update tenant_actor_identifiers set valid_from=now()-interval '2 days',valid_to=now()-interval '1 day' where company_id='${B}'`],
    ['Ediel-id börjar gälla senare', `update tenant_actor_identifiers set valid_from=now()+interval '1 day' where company_id='${B}'`],
    ['Ediel-id gäller testmiljön', `update tenant_actor_identifiers set environment='test' where company_id='${B}'`],
    ['raden är ett annat id', `update tenant_actor_identifiers set identifier_type='GLN' where company_id='${B}'`],
  ])('bolaget berörs inte när %s', async (_name, sql) => {
    await seed(sql)
    expect(await names(await certificate(60))).toEqual(['Bolag A'])
  })
  it('en mottagares certifikat och ett okänt certifikat berör inget bolag', async () => {
    expect(await names(await certificate(62, { usage: 'outbound_recipient' }))).toEqual([])
    expect(await names(id(99))).toEqual([])
  })
  it('bara servern får köra funktionen, och svaret har varken nyckel eller hemlig referens', async () => {
    const f = 'public.gridex_certificate_affected_companies_v1(uuid)'
    expect((await io.db.query(`select r from unnest(array['anon','authenticated','service_role']) r where has_function_privilege(r,'${f}','execute')`)).rows).toEqual([{ r: 'service_role' }])
    const [row] = (await io.db.query<Record<string, unknown>>('select * from public.gridex_certificate_affected_companies_v1($1)', [await certificate(60)])).rows
    expect(Object.keys(row)).toEqual(['company_id', 'company_name', 'environment', 'responsible_user_id', 'responsible_name'])
  })
})

describe('NY.55 certifikatsidan', () => {
  it('visar berörda bolag, ansvarig och när ansvarig saknas', async () => {
    await certificate(60)
    const html = await page()
    expect(html).toContain('Berörda bolag (2):')
    expect(html).toContain('<li>Bolag A · ansvarig: Drift Ansvarig</li>')
    expect(html).toContain('<li>Bolag B · <strong>ansvarig saknas</strong></li>')
    expect(html).not.toMatch(/Bolag C|hemlig|inte utfärdat till adressen/)
  })
  it('säger till när brevlådans adress har bytts och certifikatet gäller den gamla', async () => {
    await certificate(60); await seed(`update ediel_mailboxes set email_address='Ny@example.invalid' where id='${id(50)}'`)
    expect(await page()).toContain('Certifikatet är inte utfärdat till adressen som används: ny@example.invalid.')
  })
  it('prövar bolagets egen adress före den gemensamma', async () => {
    const own = await certificate(61, { company_id: C, scope: 'tenant_owned', public_certificate_pem: pem.own })
    expect((await readCertificateImpact(C)).get(own)).toMatchObject({ addressMismatch: [], companies: [{ name: 'Bolag C' }] })
    await seed('delete from ediel_mailboxes where company_id is not null')
    expect((await readCertificateImpact(C)).get(own)).toMatchObject({ addressMismatch: [SHARED] })
  })
  it('skiljer inte på stora och små bokstäver i adressen, men på olika adresser', async () => {
    const [capital, longer] = [await certificate(63, { company_id: C, scope: 'tenant_owned', public_certificate_pem: pem.capital }), await certificate(64, { company_id: C, scope: 'tenant_owned', public_certificate_pem: pem.longer })]
    const impact = await readCertificateImpact(C)
    expect([impact.get(capital)?.addressMismatch, impact.get(longer)?.addressMismatch]).toEqual([[], [OWN]])
  })
  it('bolag A ser aldrig certifikat eller adress som tillhör bolag C', async () => {
    await certificate(61, { company_id: C, scope: 'tenant_owned', public_certificate_pem: pem.own })
    expect([...(await readCertificateImpact(A)).keys()]).toEqual([])
    expect(await page()).not.toMatch(/Bolag C|egen@example/)
  })
  it('ett avslutat certifikat visas utan berörda bolag', async () => {
    await certificate(60, { status: 'archived' })
    expect(await page()).not.toContain('Berörda bolag')
  })
  it('en användare i bolaget som inte är plattformens superadmin får inga uppgifter', async () => {
    await certificate(60); io.guard.mockResolvedValue({ companyId: A, isPlatformAdmin: false, userId: PERSON })
    expect(await page()).not.toMatch(/Bolag|cert-60/)
  })
  it('säger till när uppgiften inte kan läsas i stället för att visa att inga berörs', async () => {
    await certificate(60); await io.db.exec('alter function public.gridex_certificate_affected_companies_v1(uuid) rename to undan')
    try { expect(await page()).toContain('Berörda bolag kunde inte läsas.') } finally { await io.db.exec('alter function public.undan(uuid) rename to gridex_certificate_affected_companies_v1') }
  })
})
