// r4456 TR.12. A conflict observed during directory sync may only hold plaintext.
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
import { recipientCertificateState, recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'

const db = new PGlite()
const companyId = '00000000-0000-4000-8000-000000000003'
const otherCompany = '00000000-0000-4000-8000-000000000004'
const actor = '00000000-0000-4000-8000-000000000005'
const routeId = '73737', observedId = '84848', unaffected = '95959'
const inventory = 'platform_actor_certificates'
let cert: X509Certificate
const input = (receiverEdielId: string, company = companyId) => ({
  companyId: company, receiverEdielId, receiverSubaddress: null, routeCertificateId: null,
  smtpEmail: 'new-' + receiverEdielId + '@example.invalid', now: new Date(Date.parse(cert.validTo) + 1000),
})
const decide = (receiver: string, company = companyId) => recipientPlaintextDecision(input(receiver, company))
const history = (observed = observedId, source = 'directory_cache_sync') => ({
  source, route: { actor_id: actor, ediel_id: routeId, communication_address: 'former@example.invalid' },
  cacheDiagnostics: { edifactPartyId: observed },
})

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

async function observation(edielId: string | null, metadata: unknown, status = 'expired') {
  await db.query(`INSERT INTO platform_actor_certificates
    (ediel_id,actor_id,status,raw_certificate_pem,valid_to,fingerprint_sha256,source,metadata)
    VALUES ($1,$2,$3,$4,$5,$6,'expisoft_ldap',$7)`,
    [edielId, actor, status, cert.toString(), cert.validTo, cert.fingerprint256, JSON.stringify(metadata)])
}

it.each(['Ediel','EDIEL','EdielId','ediel_id'])('holds an actor link under %s after a mailbox change', async alias => {
  await observation(null, {}, 'mismatch')
  await db.query('INSERT INTO platform_actor_identifiers(actor_id,identifier_type,identifier_value) VALUES ($1,$2,$3)',
    [actor, alias, routeId])
  expect(await decide(routeId)).toBe('held')
  expect(await decide(observedId)).toBe('plaintext')
})

it.each([observedId, routeId, null])('holds both historical ids after expiry, even with current id %s', async active => {
  await observation(active, history())
  for (const id of [routeId, observedId]) {
    expect(await recipientCertificateState(input(id))).toBe('missing')
    expect(await decide(id)).toBe('held')
    expect(await decide(id, otherCompany)).toBe('held')
    expect(io.lookup).toHaveBeenCalledWith(expect.objectContaining({ smtpEmail: input(id).smtpEmail, edielId: id }))
  }
  expect(await decide(unaffected)).toBe('plaintext')
  expect(await db.query('SELECT status,ediel_id FROM platform_actor_certificates')).toMatchObject({
    rows: [{ status: 'expired', ediel_id: active }],
  })
  expect((await db.query('SELECT id FROM ediel_certificates')).rows).toEqual([])
})

it('remains held after a detached mismatch, even with an ended registered certificate and no directory request', async () => {
  await observation(null, history(), 'mismatch')
  for (const id of [routeId, observedId]) {
    await db.query(`INSERT INTO ediel_certificates
      (company_id,scope,owner_ediel_id,certificate_fingerprint,secret_reference,usage,purpose,environment,status,valid_to)
      VALUES ($1,'tenant_owned',$2,$3,'public://synthetic','outbound_recipient','encryption','production','expired',$4)`,
      [companyId, id, 'synthetic-' + id, cert.validTo])
    expect(await recipientCertificateState(input(id))).toBe('expired')
    expect(await decide(id)).toBe('held')
  }
  expect(io.lookup).not.toHaveBeenCalled()
  io.revoked.mockResolvedValue(true)
  expect(await decide(observedId)).toBe('revoked')
})

it('preserves unrelated metadata, a clean expiry and verified absence, never an unavailable directory', async () => {
  await observation(routeId, history(routeId))
  await observation(null, history(observedId, 'unrelated'))
  expect(await decide(routeId)).toBe('plaintext')
  expect(await decide(observedId)).toBe('plaintext')
  expect(io.lookup).toHaveBeenCalledTimes(2)
  io.lookup.mockRejectedValueOnce(new Error('offline'))
  expect(await decide(routeId)).toBe('directory_unavailable')
  io.lookup.mockResolvedValueOnce({ certificatesFound: 1 })
  expect(await decide(observedId)).toBe('held')
})

it('does not treat an incomplete historical counterpart as agreement', async () => {
  await observation(null, { source: 'directory_cache_sync', route: { ediel_id: routeId } })
  expect(await decide(routeId)).toBe('held')
  expect(await decide(unaffected)).toBe('plaintext')
})

it.each(['metadata->route->>ediel_id','metadata->cacheDiagnostics->>edifactPartyId'])('holds on a failed %s read', async path => {
  const client = pgliteServiceClient(() => db)
  let failed = false
  io.from.mockImplementation((table: string) => {
    const query = client.from(table)
    if (table === inventory) {
      const match = query.eq.bind(query)
      query.eq = (key: string, value: unknown) => {
        if (key === path) { failed = true; throw Error('unavailable') }
        return match(key, value)
      }
    }
    return query
  })
  expect(await decide(routeId)).toBe('held')
  expect(failed).toBe(true)
})
