// r4456: TR.12, TR.15. A public observation may stop a downgrade. It grants no trust.
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { tableDdl } from './helpers/canonicalPgliteSchema'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ from: vi.fn(), lookup: vi.fn(), revoked: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: io.lookup }))
vi.mock('@/lib/ediel/security/recipientRevocations', () => ({ recipientRevocationRemembered: io.revoked }))
import { recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'

const db = new PGlite()
const a = '00000000-0000-4000-8000-000000000003'
const b = '00000000-0000-4000-8000-000000000004'
const actor = '00000000-0000-4000-8000-000000000005'
const receiver = '73737', email = 'pro_v@example.invalid'
const decide = (companyId = a, now = new Date()) => recipientPlaintextDecision({
  companyId, receiverEdielId: receiver, receiverSubaddress: null, routeCertificateId: null, smtpEmail: email, now,
})
let cert: X509Certificate
beforeAll(async () => {
  cert = new X509Certificate(execFileSync('openssl', ['req','-new','-x509','-newkey','rsa:2048','-nodes',
    '-keyout','/dev/null','-days','4','-subj','/CN=Synthetic'], { stdio: ['ignore','pipe','ignore'] }))
  await db.exec(`CREATE ROLE service_role;
    ${tableDdl('public.ediel_certificates')}
    ${tableDdl('public.platform_actor_identifiers')}
    ${tableDdl('public.platform_actor_certificates')}
    ${tableDdl('public.ediel_certificate_directory_cache')}
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO service_role;`)
}, 60000)
beforeEach(async () => {
  await db.exec('TRUNCATE ediel_certificates,platform_actor_identifiers,platform_actor_certificates,ediel_certificate_directory_cache')
  io.from.mockImplementation(pgliteServiceClient(() => db).from)
  io.lookup.mockReset().mockResolvedValue({ certificatesFound: 0 })
  io.revoked.mockReset().mockResolvedValue(false)
})
afterAll(() => db.close())

async function platform(id: string | null, status = 'valid', raw: string | null = cert.toString()) {
  await db.query(`INSERT INTO platform_actor_certificates
    (ediel_id,actor_id,status,raw_certificate_pem,valid_to,fingerprint_sha256) VALUES ($1,$2,$3,$4,$5,$6)`,
    [id,actor,status,raw,raw ? cert.validTo : null,raw ? cert.fingerprint256 : null])
}
async function cache(company: string | null, id: string | null, smtp: string, status = 'valid') {
  await db.query(`INSERT INTO ediel_certificate_directory_cache
    (company_id,ediel_id,smtp_email,status,public_certificate_pem,not_after,sha256_fingerprint,purpose,environment)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'encryption','production')`,
    [company,id,smtp,status,cert.toString(),cert.validTo,cert.fingerprint256])
}

it('holds a missing receiver and an ended receiver while another public certificate exists', async () => {
  await platform(receiver)
  expect(await decide()).toBe('held')
  await db.query(`INSERT INTO ediel_certificates
    (company_id,scope,owner_ediel_id,certificate_fingerprint,secret_reference,usage,purpose,environment,status,valid_to)
    VALUES ($1,'tenant_owned',$2,'synthetic','public://synthetic','outbound_recipient','encryption','production','expired',now()-interval '1 day')`, [a,receiver])
  expect(await decide()).toBe('held')
  expect(io.lookup).toHaveBeenCalledTimes(1)
  io.revoked.mockResolvedValue(true)
  expect(await decide()).toBe('revoked')
})

it('binds an actor-only observation by Ediel identifier, never by another identifier type', async () => {
  await platform(null)
  await db.query("INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES ($1,'OrgNo',$2)",[actor,receiver])
  expect(await decide()).toBe('plaintext')
  await db.exec("UPDATE platform_actor_identifiers SET identifier_type='EdielId'")
  expect(await decide()).toBe('held')
})

it('preserves the empty search result when the only observation is an empty missing marker', async () => {
  await platform(receiver,'missing',null)
  expect(await decide()).toBe('plaintext')
  await db.exec("UPDATE platform_actor_certificates SET fingerprint_sha256='partial'")
  expect(await decide()).toBe('held')
})

it('does not trust an expired label, stale dates or damaged evidence', async () => {
  await platform(receiver,'expired')
  await db.exec("UPDATE platform_actor_certificates SET valid_to=now()-interval '1 day'")
  expect(await decide()).toBe('held')
  await db.exec("UPDATE platform_actor_certificates SET raw_certificate_pem='unreadable'")
  expect(await decide()).toBe('held')
})

it('retains the exception after all corroborating X.509 expiry times have passed', async () => {
  await platform(receiver,'expired')
  await cache(null, receiver, email, 'expired')
  const after = new Date(Date.parse(cert.validTo) + 1000)
  expect(await decide(a,after)).toBe('plaintext')
  await db.exec("UPDATE ediel_certificate_directory_cache SET status='revoked'")
  expect(await decide(a,after)).toBe('held')
})

it('checks shared and own cache rows by id and exact mailbox, without crossing companies', async () => {
  await cache(b, '84848', email.toUpperCase())
  expect(await decide(a)).toBe('plaintext')
  expect(await decide(b)).toBe('held')
  await cache(null, '95959', email.replace('_','X'))
  expect(await decide(a)).toBe('plaintext')
  await cache(null, receiver, 'different@example.invalid')
  expect(await decide(a)).toBe('held')
})

it('holds a shared cache entry on the same mailbox even if its owner is another actor', async () => {
  await cache(null, '84848', email.toUpperCase())
  expect(await decide()).toBe('held')
})

it('links cached certificates to the actor even after a mailbox change', async () => {
  await cache(null, null, 'former@example.invalid')
  await db.query('UPDATE ediel_certificate_directory_cache SET platform_market_actor_id=$1',[actor])
  await db.query("INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES ($1,'ediel_id',$2)",[actor,receiver])
  expect(await decide()).toBe('held')
})

it('does not discard a bundle or unreadable data after the first certificate expired', async () => {
  const after = new Date(Date.parse(cert.validTo) + 1000)
  await platform(receiver,'expired',cert.toString() + cert.toString())
  expect(await decide(a,after)).toBe('held')
  await db.exec('TRUNCATE platform_actor_certificates')
  await cache(null, receiver, email, 'expired')
  await db.query('UPDATE ediel_certificate_directory_cache SET raw_der_base64=$1', [cert.raw.toString('base64') + '!'])
  expect(await decide(a,after)).toBe('held')
})

it('preserves directory errors and stops on a failed secondary read', async () => {
  io.lookup.mockRejectedValueOnce(new Error('offline'))
  expect(await decide()).toBe('directory_unavailable')
  await db.exec('REVOKE SELECT ON platform_actor_certificates FROM service_role')
  try { expect(await decide()).toBe('held') }
  finally { await db.exec('GRANT SELECT ON platform_actor_certificates TO service_role') }
})

it.each(['EdIeL', 'EdIeL_Id', 'EDIELID'])('holds actor-only certificates for %s without granting trust', async type => {
  await platform(null)
  await db.query('INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES ($1,$2,$3)', [actor, type, receiver])
  expect(await decide()).toBe('held')
  expect(io.lookup).toHaveBeenCalledTimes(1)
})

it.each([a, null])('holds a certificate linked by Ediel at an earlier address for cache scope %s', async company => {
  await cache(company, null, 'earlier@example.invalid')
  await db.query('UPDATE ediel_certificate_directory_cache SET platform_market_actor_id=$1', [actor])
  await db.query("INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES ($1,'eDiEL',$2)", [actor, receiver])
  expect(await decide()).toBe('held')
  expect(await decide(b)).toBe(company ? 'plaintext' : 'held')
  expect(io.lookup).toHaveBeenCalledTimes(2)
})
