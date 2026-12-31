// Real certificate import, key selection, transport, company resolution and local SQL.
// Every key is generated in memory. An ability to sign does not change the Ediel wire format.
import { createHash, randomBytes, verify } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import forge from 'node-forge'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { A, ADMIN, B, C, id, seed } from './helpers/alarmMailDatabase'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { applyForwardMigration } from './helpers/forwardMigration'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, intake: [] as Record<string,unknown>[] }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(decodeURIComponent(url)) }, unstable_rethrow: vi.fn(),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: B }) }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminActionAccess: async () => ({ userId: ADMIN }),
  requirePlatformAdminAccess: async () => ({ userId: ADMIN }),
}))
vi.mock('@/lib/supabase/service', () => {
  const local = pgliteServiceClient(() => io.db)
  return { supabaseService: { ...local, rpc(name: string, args: Record<string, unknown>) {
    if (name === 'gridex_store_verified_imap_intake_v1') {
      io.intake.push(args)
      return Promise.resolve({ data: { id: 'synthetic-mail', deduped: true }, error: null })
    }
    const result = local.rpc(name, args)
    return Object.assign(result, { abortSignal: () => result })
  } } }
})

import { importEdielP12CertificateAction, validateEdielP12EnvCertificateAction } from '@/app/admin/ediel/certificates/actions'
import { clearInboundPrivateKeyCache, loadInboundPrivateCertificates } from '@/lib/ediel/security/privateCertificateStore'
import { evaluateCertificateStatus } from '@/lib/ediel/security/certificateStatus'
import { inspectCmsRecipientCertificateSet } from '@/lib/ediel/transport/cmsRecipientSet'
import { commitRetainedSmimeAck, recoverRetainedSmimeAck } from '@/lib/inbound-mail/retainedSmimeRecovery'
import { unpackInboundSmimeIfNeeded } from '@/lib/ediel/transport/smime'
import { buildInnerEdifactMimeForSmime, buildOuterSmimeMime, encryptSmimeEnvelopedData } from '@/lib/ediel/transport/index.part-1'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { verifyEmbeddedInboundSignature } from '@/lib/ediel/transport/inboundSignature'
import { inboundLegalReceiverEdielId } from '@/lib/ediel/tenant/resolveInboundTenant'
import { resolveTenantForInboundEdiel } from '@/lib/inbound-mail/inboundTenantResolver'

const endpoint = '21660', address = 'shared@example.invalid', environment = 'production'
const actors = [[A, endpoint], [B, '99901'], [C, '99902']] as const
const setup = actors.map(([company, legal], i) => `
  insert into companies(id,name,status,is_active,lifecycle_status) values ('${company}','Synthetic ${i}','active',true,'active');
  insert into tenant_ediel_profiles(company_id,environment,is_enabled) values ('${company}','production',true);
  insert into tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value)
    values ('${company}','production','${id(20+i)}','EdielId','${legal}');
  insert into tenant_actor_roles(company_id,environment,actor_id,role_code)
    values ('${company}','production','${id(20+i)}','electricity_supplier');
  ${i === 0 ? '' : `insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,
      is_enabled,edi_agreement_reference,edi_agreement_signed_on,svk_approved_on,mandate_roles)
    values ('${company}','production','${id(20)}','ediel_transport_agent',true,'Synthetic','2020-01-01','2020-01-01','{electricity_supplier}');`}`).join('')
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

function pair(serial: string, issue?: 'usage' | 'critical' | 'expired' | 'not-critical' | 'short' | 'old-version') {
  const keys = forge.pki.rsa.generateKeyPair(issue === 'short' ? 1024 : 2048), cert = forge.pki.createCertificate()
  if (issue === 'old-version') cert.version = 1
  cert.publicKey = keys.publicKey
  cert.serialNumber = serial
  cert.validity.notBefore = new Date(Date.now() - (serial === '2001' ? 3 : 1) * 86400000)
  cert.validity.notAfter = new Date(Date.now() + (issue === 'expired' ? -60000 : 90 * 86400000))
  cert.setSubject([{ name: 'commonName', value: 'Simulated transport' }])
  cert.setIssuer(cert.subject.attributes)
  cert.setExtensions([{ name: 'keyUsage', critical: issue !== 'not-critical', digitalSignature: issue !== 'usage', keyEncipherment: true },
    ...(issue === 'critical' ? [{ id: '1.2.3.4.5.6', critical: true, value: '\x05\x00' }] : []),
    { name: 'subjectAltName', altNames: [
      { type: 1, value: 'primary@example.invalid' }, { type: 1, value: serial === '2003' ? address.toUpperCase() : address },
    ] }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes()
  const ref = 'SYNTHETIC_OWN_' + serial, pass = ref + '_PIN'
  const pin = randomBytes(18).toString('hex')
  const bundle = (chain: forge.pki.Certificate[]) => forge.util.encode64(forge.asn1.toDer(
    forge.pkcs12.toPkcs12Asn1(keys.privateKey, chain, pin)).getBytes())
  vi.stubEnv(ref, bundle([cert]))
  vi.stubEnv(pass, pin)
  function signedMime(content: string, opaque: boolean) {
    const signed = forge.pkcs7.createSignedData()
    signed.content = forge.util.createBuffer(content)
    signed.addCertificate(cert)
    signed.addSigner({ key: keys.privateKey, certificate: cert, digestAlgorithm: forge.pki.oids.sha256 })
    signed.sign({ detached: !opaque })
    const body = forge.util.encode64(forge.asn1.toDer(signed.toAsn1()).getBytes(), 64)
    if (opaque) return [
      'Content-Type: application/pkcs7-mime; smime-type=signed-data; name="smime.p7m"',
      'Content-Transfer-Encoding: base64', '', body, '',
    ].join('\r\n')
    return [
      'MIME-Version: 1.0',
      'Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg="sha-256"; boundary="SyntheticBoundary"',
      '', '--SyntheticBoundary', content, '--SyntheticBoundary',
      'Content-Type: application/pkcs7-signature; name="smime.p7s"', 'Content-Transfer-Encoding: base64', '', body,
      '--SyntheticBoundary--', '',
    ].join('\r\n')
  }
  return { serial, ref, pass, cert, bundle, signedMime, pem: forge.pki.certificateToPem(cert), fingerprint: sha(Buffer.from(der, 'binary')).toUpperCase() }
}
type Fixture = ReturnType<typeof pair>
let older: Fixture, newer: Fixture
async function register(key: Fixture, options: Record<string, string> = {}) {
  const form = new FormData()
  for (const [k,v] of Object.entries({
    scope: 'platform_shared', environment, mailboxEmail: address, certificateUsage: 'inbound_private',
    certificatePurpose: 'both', ownerEdielId: endpoint, messageType: '', displayName: 'Synthetic ' + key.serial,
    p12SecretReference: 'env:' + key.ref, passwordSecretReference: 'env:' + key.pass, ...options,
  })) form.set(k, v)
  return importEdielP12CertificateAction(form)
}
async function validate(key: Fixture) {
  const form = new FormData()
  form.set('certificateId', (await record(key)).id)
  form.set('expectedFingerprint', key.fingerprint)
  return validateEdielP12EnvCertificateAction(form)
}
async function record(key: Fixture) {
  const result = await io.db.query<{id:string; status:string; valid_to:string; fingerprint_sha256:string; encryption_status:string; message_type:string|null; serial_number:string}>(
    'select id,status,valid_to::text,fingerprint_sha256,serial_number,encryption_status,message_type from ediel_certificates where p12_secret_reference=$1', ['env:' + key.ref])
  if (result.rows.length !== 1) throw Error('Expected exactly one certificate')
  return result.rows[0]
}
const load = (companyId: string | null, env = environment) => loadInboundPrivateCertificates({ companyId, environment: env })
const available = async (companyId: string | null, env = environment) =>
  (await load(companyId, env)).profiles.map(p => p.fingerprintSha256).sort()

function letter(legal: string, receiver = endpoint) {
  return EdifactEnvelopeCodec.encode({ sender: '99903', receiver, environment, acknowledgementRequest: true,
    interchangeReference: 'REF1', applicationReference: '23-DDQ-PRODAT',
    messages: [{ messageReference: '1', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: ['BGM+Z04+R1+9', 'NAD+FR+99903:160:SVK', `NAD+DO+${legal}:160:SVK`] }] })
}
function mail(key: Fixture, text: string) {
  const data = forge.pkcs7.createEnvelopedData()
  data.addRecipient(key.cert)
  data.content = forge.util.createBuffer(text)
  data.encrypt(undefined, forge.pki.oids['des-EDE3-CBC'])
  return 'Content-Type: application/pkcs7-mime; smime-type=enveloped-data\r\nContent-Transfer-Encoding: base64\r\n\r\n'
    + forge.util.encode64(forge.asn1.toDer(data.toAsn1()).getBytes())
}
const open = (companyId: string | null, rawEmail: string) => unpackInboundSmimeIfNeeded({ rawEmail, companyId, environment })

beforeAll(async () => {
  vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_BASE64', '')
  vi.stubEnv('EDIEL_TEST_SMIME_P12_BASE64', '')
  older = pair('2001'); newer = pair('2002')
  io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(io.db)
  await applyForwardMigration(io.db, '20270120679083_shared_smime_recovery')
  await applyForwardMigration(io.db, '20270120679143_shared_ack_mandate_recheck')
  await seed(io.db, `insert into auth.users(id) values ('${ADMIN}');
    insert into user_profiles(id,email,user_status) values ('${ADMIN}','operator@example.invalid','active');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified)
      values ('${id(20)}','EdielId','${endpoint}',true);
    ${setup}`)
  for (const [index, key] of [older, newer].entries()) {
    await expect(register(key)).rejects.toThrow('certStatus=success')
    await expect(validate(key)).rejects.toThrow('certStatus=success')
    const row = await record(key)
    // Force lookup order to be the opposite of credential priority.
    await seed(io.db, `update ediel_certificates set id='${id(900+index)}' where id='${row.id}';
      update ediel_certificate_events set certificate_id='${id(900+index)}' where certificate_id='${row.id}'`)
  }
}, 240_000)
afterAll(async () => { clearInboundPrivateKeyCache(); vi.unstubAllEnvs(); await io.db?.close() })

it('loads the matched leaf when the P12 contains an extra certificate first', async () => {
  const key = pair('2003')
  vi.stubEnv(key.ref, key.bundle([older.cert, key.cert]))
  await expect(register(key)).rejects.toThrow('certStatus=success')
  const pending = await record(key)
  const { default: Certificates } = await import('@/app/admin/ediel/certificates/page')
  const html = renderToStaticMarkup(await Certificates({}))
  expect(html).toContain(`SHA-256 ${key.fingerprint}`)
  expect(html).toContain('name="expectedFingerprint"')
  expect(html).toContain('Jag har jämfört SHA-256 med originalet')
  expect(html.includes(process.env[key.ref]!) || html.includes(process.env[key.pass]!)).toBe(false)
  expect(evaluateCertificateStatus(pending)).toMatchObject({ status: 'runtime_validation_required', isUsableForSmime: false })
  expect.soft(pending.fingerprint_sha256).toBe(key.fingerprint)
  expect.soft(pending.message_type).toBeNull()
  expect.soft(await available(A)).not.toContain(key.fingerprint)
  await expect(validate(key)).rejects.toThrow('certStatus=success')
  expect(evaluateCertificateStatus(await record(key)).isUsableForSmime).toBe(true)
  expect.soft((await record(key)).fingerprint_sha256).toBe(key.fingerprint)
  expect.soft(await available(A)).toContain(key.fingerprint)
  await seed(io.db, `update ediel_certificates set status='archived' where id='${pending.id}'`)
})

it.each(actors)('proves both keys sign an independent challenge for %s and decrypts only its messages', async (companyId, legal) => {
  const { profiles } = await load(companyId)
  expect(profiles.map(p => p.fingerprintSha256).sort()).toEqual([older.fingerprint, newer.fingerprint].sort())
  for (const key of [older, newer]) {
    const profile = profiles.find(p => p.fingerprintSha256 === key.fingerprint)!
    expect(profile.companyId).toBeNull()
    if (!('sign' in profile.privateKey)) throw Error('No RSA key')
    const challenge = 'Local key check ' + companyId + randomBytes(24).toString('hex')
    const signature = Buffer.from(profile.privateKey.sign(forge.md.sha256.create().update(challenge)), 'binary')
    expect(verify('sha256', Buffer.from(challenge), key.pem, signature)).toBe(true)
    expect(verify('sha256', Buffer.from(challenge), key === older ? newer.pem : older.pem, signature)).toBe(false)
    const raw = letter(legal), encrypted = mail(key, raw)
    expect(await open(companyId, encrypted)).toMatchObject({ securityStatus: 'decrypted', decryptedText: raw,
      recipientFingerprint: key.fingerprint, matchedCompanyId: companyId, matchedCertificateId: (await record(key)).id })
    const shared = await open(null, encrypted)
    expect(shared).toMatchObject({ securityStatus: 'decrypted', matchedCompanyId: null, decryptedText: raw })
    expect(await resolveTenantForInboundEdiel({ environment, parsed: parseEdifactPayload(shared.decryptedText!) }))
      .toMatchObject({ status: 'resolved', companyId })
    for (const [other] of actors) if (companyId !== other) {
      expect(await open(other, encrypted)).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
    }
  }
}, 30_000)

it('keeps the transport enveloped only, with the original EDIFACT as the sole inner MIME part', async () => {
  const raw = letter('99902')
  const innerMime = buildInnerEdifactMimeForSmime({ filename: 'synthetic.edi', decodedPayload: raw, encoding: 'latin1' })
  const recipientCertificatePems = [older.pem, newer.pem]
  const encryptedDer = await encryptSmimeEnvelopedData({ innerMime, recipientCertificatePems })
  expect(inspectCmsRecipientCertificateSet({ encryptedDer, recipientCertificatePems }))
    .toMatchObject({ recipientCount: 2, expectedReceiverPresent: true })
  const outer = buildOuterSmimeMime({ from: 'sender@example.invalid', to: address, subject: 'Test', encryptedDer })
  const result = await open(C, outer.toString('ascii'))
  expect(result).toMatchObject({ securityStatus: 'decrypted', decryptedText: innerMime.toString('ascii'), matchedCompanyId: C,
    recipientFingerprint: newer.fingerprint, matchedCertificateId: (await record(newer)).id })
  expect(await open(C, mail(older, raw))).toMatchObject({ securityStatus: 'decrypted', recipientFingerprint: older.fingerprint })
  expect(innerMime.toString('ascii')).toMatch(/^Content-Type: application\/EDIFACT/)
  expect(outer.toString('ascii')).toContain('smime-type=enveloped-data')
  expect(await open(B, outer.toString('ascii'))).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
})

it('rejects a foreign company, environment, disabled mandate or unverified technical actor even after a cache hit', async () => {
  expect(await available(id(777))).toEqual([])
  expect(await available(A, 'test')).toEqual([])
  for (const [table, changed, normal, where] of [
    ['tenant_counterparty_relations', 'is_enabled=false', 'is_enabled=true', `company_id='${B}'`],
    ['tenant_counterparty_relations', 'mandate_roles=array[]::text[]', `mandate_roles='{electricity_supplier}'`, `company_id='${B}'`],
    ['platform_actor_identifiers', 'is_verified=false', 'is_verified=true', `actor_id='${id(20)}'`],
    ['companies', 'is_active=false', 'is_active=true', `id='${B}'`],
    ['companies', 'archived_at=now()', 'archived_at=null', `id='${B}'`],
  ]) {
    expect(await available(B)).toHaveLength(2)
    await seed(io.db, `update ${table} set ${changed} where ${where}`)
    try { expect(await available(B)).toEqual([]) } finally { await seed(io.db, `update ${table} set ${normal} where ${where}`) }
  }
})

it('refuses unrelated private material, other owners, credentials awaiting validation and suspended rows', async () => {
  const row = await record(newer)
  const variants = [`company_id='${C}',scope='tenant_owned'`, "scope='route_specific'", "owner_ediel_id='99903'",
    "status='revoked'", "status='archived'", "encryption_status='validation_failed'", "encryption_status='configured'",
    "needs_verification=true", "certificate_type='different'", "usage='sender_signing'",
    "usage='outbound_recipient'", "purpose='signing'", `fingerprint_sha256=repeat('a',64)`]
  for (const changed of variants) {
    await seed(io.db, `update ediel_certificates set ${changed} where id='${row.id}'`)
    try {
      expect.soft(await available(B), changed).toEqual([older.fingerprint])
    } finally {
      await seed(io.db, `update ediel_certificates set company_id=null,scope='platform_shared',owner_ediel_id='${endpoint}',status='active',
        needs_verification=false,certificate_type='smime',encryption_status='valid',usage='inbound_private',purpose='both',fingerprint_sha256='${newer.fingerprint}' where id='${row.id}'`)
    }
  }
})

it('cannot bring an archived key back via legacy direct environment settings', async () => {
  const key = await record(older)
  vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_BASE64', process.env[older.ref]!)
  vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_PASSWORD', process.env[older.pass]!)
  vi.stubEnv('EDIEL_SMIME_CERT_COMPANY_ID', B)
  await seed(io.db, `update ediel_certificates set status='archived' where id='${key.id}'`)
  try {
    expect(await available(B)).toEqual([newer.fingerprint])
    expect(await open(null, mail(older, letter('99901')))).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
    await expect(validate(older)).rejects.toThrow('certStatus=error')
  } finally {
    await seed(io.db, `update ediel_certificates set status='active' where id='${key.id}'`)
    vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_BASE64', '')
    vi.stubEnv('EDIEL_SMIME_CERT_COMPANY_ID', '')
  }
})

it('one bad P12 and a broken fallback leave the previous working key usable', async () => {
  vi.stubEnv('EDIEL_SMIME_CERT_COMPANY_ID', A)
  vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_BASE64', 'unreadable')
  vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_PASSWORD', 'unreadable')
  const original = process.env[newer.pass]!
  vi.stubEnv(newer.pass, 'wrong')
  try {
    expect(await available(A)).toEqual([older.fingerprint])
    expect(await open(A, mail(older, letter(endpoint)))).toMatchObject({ securityStatus: 'decrypted' })
  } finally { vi.stubEnv(newer.pass, original); vi.stubEnv('EDIEL_PRODUCTION_SMIME_P12_BASE64', ''); vi.stubEnv('EDIEL_SMIME_CERT_COMPANY_ID', '') }
})

it('keeps the right serial beyond the first page without decoding unrelated rows', async () => {
  await seed(io.db, `insert into ediel_certificates (id,certificate_fingerprint,secret_reference,usage,scope,owner_ediel_id,environment,serial_number)
    select ('00000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,'x' || i,'env:SYNTHETIC_UNRELATED','inbound_private',
      'platform_shared','${endpoint}','production',(3000+i)::text from generate_series(400,601) i`)
  const opened = await open(B, mail(newer, letter('99901')))
  expect(opened.securityStatus).toBe('decrypted')
  expect(opened.evidence?.loadWarnings).toEqual([])
})


it('preserves a tenant-owned credential in the neutral mailbox, never in another tenant', async () => {
  const key = await record(older)
  const encrypted = mail(older, letter('99902'))
  await seed(io.db, `update ediel_certificates set scope='tenant_owned',company_id='${C}' where id='${key.id}'`)
  try {
    expect(await open(null, encrypted)).toMatchObject({ securityStatus: 'decrypted', matchedCompanyId: C })
    expect(await open(C, encrypted)).toMatchObject({ securityStatus: 'decrypted', matchedCompanyId: C })
    expect(await open(B, encrypted)).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
  } finally { await seed(io.db, `update ediel_certificates set scope='platform_shared',company_id=null where id='${key.id}'`) }
})

it('requires a new confirmation after swap and never writes a PIN, file or mixed reference', async () => {
  const key = pair('2004')
  for (const options of [{ password: 'synthetic-only' }, { passwordSecretReference: 'env:123456' },
    { passwordSecretReference: 'env:NEXT_PUBLIC_SYNTHETIC' }, { privateKeySecretReference: 'env:INVALID_PIN' },
    { mailboxEmail: 'someoneelse@example.invalid' }, { ownerEdielId: '' }] as Record<string,string>[]) {
    await expect(register(key, options)).rejects.toThrow('certStatus=error')
  }
  for (const [serial, issue] of [['2005', 'usage'], ['2006', 'critical'], ['2007', 'expired']] as const) {
    await expect(register(pair(serial, issue))).rejects.toThrow('certStatus=error')
  }
  await expect(register(key)).rejects.toThrow('certStatus=success')
  const row = await record(key)
  const form = new FormData()
  form.set('certificateId', row.id)
  await expect(validateEdielP12EnvCertificateAction(form)).rejects.toThrow('certStatus=error')
  const saved = await io.db.query('select to_jsonb(c) from ediel_certificates c where id=$1 union all select to_jsonb(e) from ediel_certificate_events e where certificate_id=$1', [row.id])
  for (const secret of [process.env[key.ref]!, process.env[key.pass]!, 'synthetic-only']) {
    expect(JSON.stringify(saved.rows).includes(secret)).toBe(false)
  }
  vi.stubEnv(key.ref, process.env[newer.ref]!)
  vi.stubEnv(key.pass, process.env[newer.pass]!)
  await expect(validate(key)).rejects.toThrow('certStatus=error')
  expect((await record(key)).encryption_status).toBe('configured')
  expect(await available(B)).toHaveLength(2)
}, 30_000)

it('rejects unknown and mixed legal destinations within the same transport', async () => {
  const first = letter('99901'), other = letter('99902')
  const second = other.slice(other.indexOf('UNH+'),other.indexOf('UNZ+')).replace('UNH+1', 'UNH+2').replace("+1'", "+2'")
  const mixed = first.replace(/UNZ\+1/, second + 'UNZ+2')
  const sharedTransport = mail(newer, letter('99901', '88888'))
  expect.soft(await open(null, sharedTransport)).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
  expect(await open(B, mail(newer, mixed.replaceAll('99902','99901')))).toMatchObject({ securityStatus: 'decrypted' })
  for (const raw of [letter('99904'), letter('99901', '88888'), first + other, mixed]) {
    expect(await open(B, mail(newer, raw))).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
  }
})

it.each(['\r\n\r\n','\n\n'])('never treats an interchange before %j as a MIME header', async separator => {
  const own = letter('99901'), foreign = letter('99902')
  for (const raw of [foreign + separator + own, own + separator + foreign,
    'Content-Type: application/EDIFACT\r\n' + foreign + separator + own,
    'Content-Type: application/EDIFACT\r\nX-Other: ' + foreign + separator + own,
    'Content-Type: text/plain\r\n\t' + foreign + separator + own]) {
    const encrypted = mail(newer, raw)
    for (const companyId of [B, null]) {
      expect.soft(await open(companyId, encrypted)).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
    }
  }
  expect(await open(B, mail(newer, own + separator))).toMatchObject({
    securityStatus: 'decrypted', decryptedText: own + separator, matchedCompanyId: B,
  })
})

it('never selects a shared credential without a known environment', async () => {
  const rawEmail = mail(newer, letter('99901'))
  for (const companyId of [B, null]) {
    for (const env of [undefined, null, '', 'not-live']) {
      const result = await unpackInboundSmimeIfNeeded({ rawEmail, companyId, environment: env })
      expect(result).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
    }
  }
})

it.each([['2010','not-critical'],['2011','short'],['2012','old-version']] as const)(
  'refuses a new shared system certificate %s failing TR-17 (%s)', async (serial, issue) => {
    const key = pair(serial, issue)
    await expect(register(key)).rejects.toThrow('certStatus=error')
    expect((await io.db.query('select id from ediel_certificates where p12_secret_reference=$1', ['env:' + key.ref])).rows).toEqual([])
  })

it.each(['PRODAT','UTILTS'])('never promotes the transport recipient for a malformed %s or ambiguous party', async family => {
  const prodat = letter('99901')
  const qualifier = family === 'PRODAT' ? 'DO' : 'MR'
  const own = family === 'PRODAT' ? prodat : prodat.replaceAll('PRODAT',family).replace('NAD+DO','NAD+MR')
    .replace('NAD+FR','NAD+MS').replace('D:97A:UN:E2SE6A','D:02B:UN:E5SE5A').replace('BGM+Z04','BGM+E31::260')
  expect.soft(await open(B, mail(newer, own))).toMatchObject({ securityStatus: 'decrypted', decryptedText: own })
  const rawFamily = 'UNH+1+' + family
  const destination = `NAD+${qualifier}+99901:160:SVK'`
  for (const raw of [
    ...[family.toLowerCase(), '', 'OTHER', ' ' + family].map(value => own.replace(rawFamily,'UNH+1+' + value)),
    own.replace(destination,''), own.replace(destination,destination + destination.replace('99901','99902')),
    own.replace(destination,destination + destination.replace('99901','')),
  ]) {
    expect.soft(inboundLegalReceiverEdielId(raw, endpoint)).toBeNull()
    const encrypted = mail(newer, raw)
    for (const [companyId] of actors) {
      expect.soft(await open(companyId, encrypted)).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
    }
    const neutral = await open(null, encrypted)
    expect(neutral.matchedCompanyId).toBeNull()
    const resolved = await resolveTenantForInboundEdiel({ environment, parsed: parseEdifactPayload(neutral.decryptedText!) })
    expect.soft(resolved.companyId).toBeNull()
  }
}, 30_000)

it.each([false,true])('checks sign-then-encrypt in the company mailbox, opaque %s', async opaque => {
  const { storeMailboxFetchMessage } = await import('@/lib/inbound-mail/edielMailboxPoller.part-2')
  const receivedAt = new Date()
  const sender = pair(opaque ? '2030' : '2031')
  const own = letter('99901')
  const payload = (raw: string) => 'Content-Type: application/edifact\r\n\r\n' + raw + '\r\n'
  const signed = sender.signedMime(payload(own), opaque)
  const expected = sender.fingerprint.toLowerCase()
  expect(await verifyEmbeddedInboundSignature({ raw: signed, receivedAt: receivedAt.toISOString() }))
    .toMatchObject({ status: 'verified', fingerprintSha256: expected, content: Buffer.from(payload(own)) })
  async function receive(companyId: string, content: string, internalDate = receivedAt) {
    const source = Buffer.from(mail(newer, content), 'ascii')
    await storeMailboxFetchMessage({
      mailbox: { id: id(780), company_id: companyId, environment, metadata: {} } as never,
      message: { uid: io.intake.length + 1, source, internalDate },
      transport: { accountScope: 'b'.repeat(64), folder: 'INBOX', uidValidity: 1 },
    })
    return io.intake.at(-1)!
  }
  const stored = await receive(B, signed)
  expect(stored.p_message).toMatchObject({ company_id: B, raw_edifact_payload: own,
    sender_checks: { smime: 'verified', signer: expected, signedPayload: sha(own) } })
  expect(JSON.stringify(stored.p_attachments)).not.toContain('application/pkcs7-signature')
  const badTime = await receive(B, signed, new Date('2000-01-01'))
  const broken = await receive(B, opaque ? signed.slice(0, -180) : signed.replace('99901','99904'))
  for (const failed of [badTime, broken]) {
    expect.soft(failed.p_message).toMatchObject({ sender_checks: { smime: 'failed', signer: null, signedPayload: null } })
  }
  const adjacent = opaque ? [] : [
    await receive(B, signed + letter('99902')),
    await receive(B, signed.replace('\r\n\r\n--SyntheticBoundary', '\r\n\r\n' + letter('99902') + '\r\n--SyntheticBoundary')),
    await receive(B, signed.replace('Content-Type: application/pkcs7-signature;', "X-Other: " + letter('99902') + '\r\nContent-Type: application/pkcs7-signature;')),
  ]
  for (const held of [
    ...adjacent, badTime, broken,
    await receive(A, signed),
    await receive(C, signed),
    await receive(B, sender.signedMime(payload(letter('99902') + '\r\n\r\n' + own), opaque)),
  ]) {
    expect.soft(held.p_message).toMatchObject({ raw_edifact_payload: null })
    expect(JSON.stringify(held)).not.toContain('NAD+DO+')
  }
}, 30_000)

function ackFixture(companyId: string, legal: string, index: number) {
  const app = '23-DDQ-PRODAT'
  const sent = EdifactEnvelopeCodec.encode({ sender: endpoint, receiver: '99903', environment, applicationReference: app,
    acknowledgementRequest: true, interchangeReference: 'FROM' + index, messages: [{ messageReference: '1',
      messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: [`BGM+Z03+DOC${index}+9+AB`,
        `NAD+FR+${legal}:160:SVK`, 'NAD+DO+99903:160:SVK', 'LIN+1', 'RFF+LI:LINE1'] }] })
  const common = { sender: '99903', receiver: endpoint, environment, applicationReference: app, acknowledgementRequest: false } as const
  const contrl = EdifactEnvelopeCodec.encode({ ...common, interchangeReference: 'ACK' + index,
    messages: [{ messageReference: '1', messageTypeToken: 'CONTRL:2:2:UN',
      businessSegments: [`UCI+FROM${index}+${endpoint}:ZZ+99903:ZZ+1`] }] })
  const aperak = EdifactEnvelopeCodec.encode({ ...common, interchangeReference: 'APR' + index,
    messages: [{ messageReference: '1', messageTypeToken: 'APERAK:D:96A:UN:E2SE6A',
      businessSegments: ['BGM+++34', `RFF+ACW:DOC${index}`, 'NAD+FR+99903:160:SVK', `NAD+DO+${legal}:160:SVK`, 'ERC+100', 'RFF+LI:LINE1'] }] })
  const context = { basisKind: 'observed_source_persistence', companyId, environment, direction: 'outbound', actorRole: 'electricity_supplier',
    legalActorId: id(20 + index), legalEdielId: legal, transportActorId: id(20), transportEdielId: endpoint,
    family: 'PRODAT', code: 'Z03', applicationReference: app, observedAt: new Date().toISOString(), sourceReceivedAt: null }
  const message = id(200 + index), hash = sha(sent)
  return { contrl, aperak, seed: `
    insert into ediel_messages(id,company_id,direction,environment,message_family,message_code,raw_payload,
      message_sent_at,immutable_rendered_at,immutable_payload_hash,sender_ediel_id,receiver_ediel_id,interchange_reference,bgm_reference)
      values ('${message}','${companyId}','outbound','${environment}','PRODAT','Z03',$edi$${sent}$edi$,now(),now(),'${hash}',
      '${endpoint}','99903','FROM${index}','DOC${index}');
    insert into gridex_ediel_wire_namespace.reservations(environment,sender_namespace,application_namespace,reference_kind,
      wire_reference,source_message_id,company_id,first_payload_sha256) values
      ('${environment}','${endpoint}','','UNB','FROM${index}','${message}','${companyId}','${hash}'),
      ('${environment}','${legal}','${app}','BGM','DOC${index}','${message}','${companyId}','${hash}');
    insert into gridex_ediel_inbound_context.receipts(source_message_id,company_id,environment,direction,payload_sha256,
      observed_at,status,context) values ('${message}','${companyId}','${environment}','outbound','${hash}',
      now(),'ready','${JSON.stringify(context)}');` }
}

it('rechecks retained ACK authority under SQL row locks on first open, replay and commit after mandate expiry', async () => {
  const messages = actors.map(([company, legal], i) => ackFixture(company, legal, i))
  await seed(io.db, messages.map(m => m.seed).join(''))
  const check = (companyId: string, certificate: string, raw: string, env = environment) => io.db.query(
    'select gridex_unattributed_intake.require_shared_smime_ack_v1($1,$2,clock_timestamp(),$3,$4)',
    [companyId, env, certificate, raw])
  const keys = [(await record(older)).id, (await record(newer)).id]
  for (const [i, { contrl, aperak }] of messages.entries()) {
    const [companyId] = actors[i]
    for (const key of keys) for (const raw of [contrl, aperak]) {
      await expect(check(companyId, key, raw)).resolves.toBeDefined()
      const encrypted = mail(key === keys[0] ? older : newer, raw)
      const release = await resolveTenantForInboundEdiel({ environment, parsed: parseEdifactPayload(raw) })
      expect(release).toMatchObject({ status: 'resolved', companyId })
      expect(await open(companyId, encrypted)).toMatchObject({ securityStatus: 'decrypted', decryptedText: raw, matchedCompanyId: companyId })
      expect(await open(actors[(i+1)%3][0], encrypted)).toMatchObject({ securityStatus: 'decrypt_failed', decryptedText: null })
      await expect(check(actors[(i+1)%3][0], key, raw)).rejects.toThrow('retained_smime_current_certificate_required')
    }
  }
  const { contrl } = messages[1]
  await checkRetainedReplay(contrl, keys)
  await expect(check(B, keys[0], contrl, 'test')).rejects.toThrow('retained_smime_current_certificate_required')
  await expect(check(B, id(998), contrl)).rejects.toThrow('retained_smime_current_certificate_required')
  await expect(check(B, keys[0], contrl.replaceAll('99903', '99904'))).rejects.toThrow('retained_smime_current_certificate_required')
  await seed(io.db, `update tenant_counterparty_relations set mandate_roles='{}' where company_id='${B}'`)
  try {
    await expect(check(B, keys[0], contrl)).rejects.toThrow('retained_smime_current_certificate_required')
  } finally { await seed(io.db, `update tenant_counterparty_relations set mandate_roles='{electricity_supplier}' where company_id='${B}'`) }
  const acl = await io.db.query<{ allowed: boolean }>(`select has_function_privilege(
     role,'gridex_unattributed_intake.require_shared_smime_ack_v1(uuid,text,timestamptz,uuid,text)','execute') allowed
     from unnest(array['anon','authenticated','service_role']) role`)
  expect(acl.rows.map(r => r.allowed)).toEqual([false,false,false])
}, 30_000)


// The real recovery RPC validates the operator, physical source, failure receipt,
// shared credential and clear projection. One replay must reuse the attachment.
async function recoverViaService(contrl: string, local = false) {
  const box = id(800), messageId = id(local ? 803 : 801), failedPayload = id(local ? 804 : 802)
  const encrypted = mail(local ? newer : older, contrl), hash = sha(encrypted)
  if (!local) await seed(io.db, `
    update auth.users set email_confirmed_at=now() where id='${ADMIN}';
    insert into admin_users(user_id,role,is_active) values ('${ADMIN}','super_admin',true);
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key)
      values('${B}','${ADMIN}','active',true,now(),'operations');
    insert into permissions(key,name) values('communication.send','Synthetic') on conflict(key) do nothing;
    insert into ediel_mailboxes(id,company_id,mailbox_name,email_address,environment,is_active,is_shared_platform_mailbox)
      values('${box}','${B}','Synthetic','inbound@example.invalid','production',true,false);
  `)
  await seed(io.db, `
    insert into inbound_email_messages(id,company_id,mailbox_id,environment,raw_email,received_at,received_at_source,
      imap_account_scope,imap_folder,imap_uid_validity,imap_uid,raw_message_sha256,raw_mailbox_bytes_sha256,
      processing_status,match_status) values
      ('${messageId}','${B}','${box}','production',$mail$${encrypted}$mail$,now(),'imap_internal_date',
      repeat('a',64),'INBOX',1,${local ? 13 : 12},'${hash}','${hash}','manual_review','missing_payload');
    insert into gridex_unattributed_intake.raw_births(inbound_email_message_id,snapshot_hash)
      select m.id,gridex_unattributed_intake.raw_hash_v1(m) from inbound_email_messages m where m.id='${messageId}';
    insert into ediel_message_payloads(id,company_id,inbound_email_message_id,payload_kind,encryption_mode,security_status,
      encrypted_payload_ref,metadata) values ('${failedPayload}','${B}','${messageId}','inbound_smime','smime','decrypt_failed',
      'inbound-smime://${hash.slice(0,32)}','{"mailboxId":"${box}","environment":"production"}');`)
  const { rows } = await io.db.query<Record<string,unknown>>('select * from inbound_email_messages where id=$1', [messageId])
  for (const hasProtectedProjection of [false,true]) {
    const recovered = await recoverRetainedSmimeAck({ row: rows[0], actorUserId: ADMIN, hasProtectedProjection })
    expect(recovered).toMatchObject({ actorUserId: ADMIN, clearHash: sha(contrl), parsed: { messageFamily: 'CONTRL' } })
  }
  expect((await io.db.query('select company_id from inbound_email_attachments where inbound_email_message_id=$1', [messageId])).rows)
    .toEqual([{ company_id: B }])
  return rows[0]
}

async function checkRetainedReplay(contrl: string, keys: string[]) {
  const shared = await recoverViaService(contrl)
  const read = (row: Record<string, unknown>) => recoverRetainedSmimeAck({ row, actorUserId: ADMIN, hasProtectedProjection: true })
  const recovered = await read(shared)
  if (!recovered) throw new Error('Missing active recovery')
  const projection = {
    company_id: B, environment, direction: 'inbound', message_standard: 'edifact', message_family: 'CONTRL',
    message_code: 'CONTRL', status: 'received', processing_status: 'received', raw_payload: contrl,
    parsed_payload: recovered.parsed, validation_report: {}, inbound_email_message_id: shared.id,
    message_received_at: shared.received_at, parsed_at: new Date().toISOString(),
    sender_ediel_id: recovered.parsed.senderEdielId, receiver_ediel_id: recovered.parsed.receiverEdielId,
    resolved_company_id: B, interchange_reference: recovered.parsed.interchangeReference,
  }
  await expect(read({ ...shared, company_id: C })).rejects.toThrow('retained_smime_failed_intake_receipt_required')
  const member = id(811)
  await seed(io.db, `insert into auth.users(id,email_confirmed_at) values('${member}',now());
    insert into user_profiles(id,email,user_status) values('${member}','member@example.invalid','active');
    insert into company_memberships(company_id,user_id,status,is_active,accepted_at,role_key)
      values('${C}','${member}','active',true,now(),'operations')`)
  await expect(recoverRetainedSmimeAck({ row: shared, actorUserId: member, hasProtectedProjection: true }))
    .rejects.toThrow('retained_smime_projection_required')
  await seed(io.db, `update ediel_certificates set scope='tenant_owned',company_id='${B}' where id='${keys[1]}'`)
  try {
    const local = await recoverViaService(contrl, true)
    const { default: Detail } = await import('@/app/admin/inbound-mail/[id]/page')
    const html = renderToStaticMarkup(await Detail({ params: Promise.resolve({ id: String(shared.id) }) }))
    expect(html.includes('E-postmeddelandet som det togs emot')).toBe(true)
    expect(html.includes('retained-smime-recovery.edi') || html.includes('UCI+FROM1')).toBe(false)
    await seed(io.db, `update ediel_certificates set status='revoked' where id='${keys[0]}'`)
    await expect(read(shared)).rejects.toThrow('retained_smime_projection_required')
    await seed(io.db, `update ediel_certificates set status='active' where id='${keys[0]}'`)
    expect((await read(shared))?.clearHash).toBe(sha(contrl))
    await seed(io.db, `update tenant_counterparty_relations set valid_to=clock_timestamp() where company_id='${B}'`)
    await expect(read(shared)).rejects.toThrow('retained_smime_projection_required')
    const refused = await commitRetainedSmimeAck(recovered, null, projection)
    expect(refused.error?.message).toBe('ediel_technical_endpoint_unqualified')
    expect((await io.db.query('select id from ediel_messages where inbound_email_message_id=$1', [shared.id])).rows).toEqual([])
    expect((await read(local))?.clearHash).toBe(sha(contrl))
    await seed(io.db, `update ediel_certificates set scope='tenant_owned',company_id='${B}' where id='${keys[0]}'`)
    await expect(read(shared)).rejects.toThrow('retained_smime_projection_required')
  } finally {
    await seed(io.db, `update tenant_counterparty_relations set valid_to=null where company_id='${B}';
      update ediel_certificates set status='active',scope='platform_shared',company_id=null where id in ('${keys[0]}','${keys[1]}')`)
  }
  expect((await read(shared))?.clearHash).toBe(sha(contrl))
  const allowed = await commitRetainedSmimeAck(recovered, null, projection)
  expect(allowed.error).toBeNull()
  expect(allowed.data?.id).toBeTruthy()
}
