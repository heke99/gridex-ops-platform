// r4456: TR.11, TR.12, TR.15
import { execFileSync } from 'node:child_process'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pgliteServiceClient } from './helpers/pgliteServiceClient'

const io = vi.hoisted(() => ({ from: vi.fn(), resolve: vi.fn(), search: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from } }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async original => ({ ...await original<object>(), resolveOutboundRecipientCertificate: io.resolve }))
vi.mock('@/lib/ediel/security/expisoftCertificateDirectory', () => ({ fetchReceiverCertificatesFromExpisoft: io.search }))

import { findRecipientCertificate } from '@/lib/ediel/routeProfileProductionReadiness'
import { recipientPlaintextDecision } from '@/lib/ediel/security/recipientCertificatePlaintext'

const db = new PGlite()
const companies = [1, 2, 3].map(n => `45100000-0000-4000-8000-00000000000${n}`)
const receiverEdielId = '24242'
const addresses = { PRODAT: 'prodat@network.invalid', UTILTS: 'utilts@network.invalid' }
type Family = keyof typeof addresses
const certificates = new Map<string, string>()
function leaf(email: string) {
  if (!certificates.has(email)) certificates.set(email, execFileSync('openssl', [
    'req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', '/dev/null',
    '-days', '180', '-subj', '/CN=Test', '-addext', `subjectAltName=email:${email}`,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  return certificates.get(email)!
}
async function register(company: string | null, pem: string, status = 'active') {
  // The directory records both as PRODAT, regardless of which route was opened first.
  await db.query(`insert into ediel_certificates (company_id,scope,owner_ediel_id,public_certificate_pem,status)
    values ($1,$2,$3,$4,$5)`, [company, company ? 'tenant_owned' : 'platform_shared', receiverEdielId, pem, status])
}
function lookup(company_id: string, messageFamily: Family, search = true) {
  return findRecipientCertificate({ profile: { company_id } as never, receiverEdielId,
    receiverEmail: addresses[messageFamily], messageFamily, environment: 'production', search })
}

beforeAll(async () => {
  await db.exec(`create role service_role;
    create table ediel_certificates(id serial, company_id uuid, scope text, owner_ediel_id text, public_certificate_pem text,
      usage text default 'outbound_recipient', purpose text default 'encryption', status text, encryption_status text default 'valid',
      message_family text default 'PRODAT', message_type text default 'PRODAT', metadata jsonb, certificate_valid_to timestamptz,
      valid_to timestamptz default now()+interval '180 days');
    grant select on ediel_certificates to service_role;`)
  io.from.mockImplementation(pgliteServiceClient(() => db).from)
})
beforeEach(async () => {
  await db.exec('truncate ediel_certificates')
  io.resolve.mockReset().mockRejectedValue(new Error('receiver_certificate_smtp_identity_unqualified'))
  io.search.mockReset().mockResolvedValue({ certificatesFound: 0 })
})
afterAll(() => db.close())

describe.each(companies)('directory address for %s', companyId => {
  it.each([['PRODAT', 'UTILTS'], ['UTILTS', 'PRODAT']] as const)('searches %s then %s independently', async (first, second) => {
    io.search.mockImplementation(async ({ smtpEmail }) => {
      await register(companyId, leaf(smtpEmail))
      return { certificatesFound: 1 }
    })
    expect(await lookup(companyId, first)).toMatchObject({ problem: 'not_approved' })
    await register(companies.find(c => c !== companyId)!, leaf(addresses[second]))
    expect(await lookup(companyId, second)).toMatchObject({ problem: 'not_approved' })
    expect(io.search.mock.calls.map(([args]) => args)).toEqual([first, second].map(family => expect.objectContaining({
      smtpEmail: addresses[family], companyId, edielId: receiverEdielId,
    })))
    expect(io.resolve).toHaveBeenCalledTimes(4)
    await lookup(companyId, second)
    expect(io.search).toHaveBeenCalledTimes(2)
  })
  it('keeps plaintext held if only the other address exists, even after an empty search', async () => {
    await register(null, leaf(addresses.UTILTS))
    expect(await lookup(companyId, 'PRODAT')).toMatchObject({ problem: 'not_approved' })
    expect(await recipientPlaintextDecision({ companyId, receiverEdielId, receiverSubaddress: null,
      routeCertificateId: null, smtpEmail: addresses.PRODAT })).toBe('held')
    expect(io.search).toHaveBeenCalledTimes(1)
  })
  it('keeps read-only checks local and rechecks approval after lookup', async () => {
    await register(companyId, leaf(addresses.PRODAT))
    await lookup(companyId, 'UTILTS', false)
    expect(io.search).not.toHaveBeenCalled()
    io.search.mockImplementation(async () => {
      io.resolve.mockResolvedValue({ raw: { id: 'approved' }, fingerprintSha256: 'abc' })
      return { certificatesFound: 1 }
    })
    expect(await lookup(companyId, 'UTILTS')).toMatchObject({ certificate: { id: 'approved' }, problem: null })
  })
  it('does not bypass a revocation or unreadable evidence', async () => {
    await register(companyId, leaf(addresses.PRODAT), 'revoked')
    expect(await lookup(companyId, 'UTILTS')).toMatchObject({ problem: 'revoked' })
    await register(companyId, 'not a certificate')
    expect(await lookup(companyId, 'UTILTS')).toMatchObject({ problem: 'not_approved' })
    expect(io.search).not.toHaveBeenCalled()
  })
  it('keeps a failed search held', async () => {
    await register(companyId, leaf(addresses.PRODAT))
    io.search.mockRejectedValue(new Error('timeout'))
    expect(await lookup(companyId, 'UTILTS')).toMatchObject({ problem: 'directory_unavailable' })
  })
  it('does not replace a matching, unapproved certificate based on mutable labels', async () => {
    await register(null, leaf(addresses.UTILTS))
    await db.query("update ediel_certificates set metadata=jsonb_build_object('lookupMail',$1::text)", [addresses.PRODAT])
    expect(await lookup(companyId, 'UTILTS')).toMatchObject({ problem: 'not_approved' })
    expect(io.search).not.toHaveBeenCalled()
  })
})

describe('läsfel är inte samma sak som saknat certifikat', () => {
  it.each([[{ code: '57014', message: 'canceling statement', details: null, hint: null }], [new TypeError('fetch failed')]])('avbryter utan att döma ut certifikatet: %o', async failure => {
    io.resolve.mockRejectedValue(failure)
    await expect(lookup(companies[0], 'PRODAT')).rejects.toThrow('kunde inte läsas just nu')
    expect(io.search).not.toHaveBeenCalled()
  })
  it('ett läsfel i registret ger inte heller ett underkännande', async () => {
    const original = io.from.getMockImplementation()!
    io.from.mockImplementation(() => { throw new TypeError('fetch failed') })
    try { await expect(lookup(companies[0], 'PRODAT')).rejects.toThrow('kunde inte läsas just nu') } finally { io.from.mockImplementation(original) }
  })
  it('ett verkligt fel på certifikatet redovisas som förut', async () => {
    expect(await lookup(companies[0], 'PRODAT')).toMatchObject({ certificate: null, reason: 'receiver_certificate_smtp_identity_unqualified' })
  })
})
