// r4456: TR.12, TR.14, TR.15
// Every recipient certificate that is valid now is used. Expired, not yet valid and revoked ones are
// skipped with a reason. Real OpenSSL and own test keys; only the database reads are replaced.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, authorities: {} as Record<string, unknown>, events: [] as Row[], eventError: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, string>) => {
    if (name === 'gridex_ediel_certificate_trust_read_v1') return { data: io.authorities[args.p_company_id] ?? null, error: null }
    if (name === 'gridex_ediel_shared_recipient_certificates_v1') return { data: [], error: null }
    throw Error(`undeclared rpc ${name}`)
  },
  from: (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    const rows = () => (io.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
    const query = {
      select: () => query, order: () => query, limit: () => query,
      range: async (from: number, to: number) => ({ data: rows().slice(from, to + 1), error: null }),
      eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
      is: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
      in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
      or: (expression: string) => {
        const company = /^company_id\.eq\.([0-9a-f-]+),and\(company_id\.is\.null,scope\.eq\.platform_shared\)$/.exec(expression)
        if (company) filters.push(row => row.company_id === company[1] || (row.company_id === null && row.scope === 'platform_shared'))
        return query
      },
      maybeSingle: async () => { const found = rows(); return found.length > 1 ? { data: null, error: { code: 'PGRST116' } } : { data: found[0] ?? null, error: null } },
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(resolve, reject),
    }
    return query
  },
} }))
vi.mock('@/lib/ediel/db', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/ediel/db')>(), createEdielMessageEvent: async (input: Row) => { if (io.eventError) throw Error('event store unavailable'); io.events.push(input); return input } }))

import { createSyntheticEdielRecipientFixture } from './helpers/syntheticEdielRecipientFixture'
import { refreshExpiringRecipientCertificates, supabaseProactiveRefreshPorts } from '@/lib/ediel/certificates/proactiveRecipientRefresh'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'
import type { EdielCertificateTrustAuthority } from '@/lib/ediel/security/certificateTrust'
import { assertCrlAllowsEncryptedSend } from '@/lib/ediel/security/crl/crlSendGate'
import { resolveOutboundRecipientCertificate } from '@/lib/ediel/security/outboundRecipientCertificate'
import { inspectCmsRecipientCertificateSet } from '@/lib/ediel/transport/cmsRecipientSet'
import { assertRouteTransportSecurity, buildInnerEdifactMimeForSmime, encryptSmimeEnvelopedData } from '@/lib/ediel/transport/index.part-1'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

const HOUR = 3_600_000, DAY = 24 * HOUR, started = Math.floor(Date.now() / 1000) * 1000
const companyA = '51000000-0000-4000-8000-000000000001', companyB = '51000000-0000-4000-8000-000000000002'
const RECEIVER = '99999', EMAIL = 'receiver@example.invalid', HELD = 'EDIEL_RECIPIENT_CERTIFICATE_SET_HELD'
const fingerprint = (pem: string) => new X509Certificate(pem).fingerprint256.replaceAll(':', '').toLowerCase()
let dir: string, anchor: string, crl: string
const pems = {} as Record<'first' | 'second' | 'expired' | 'future' | 'revoked' | 'b1' | 'b2' | 'c1' | 'c2', string>

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-recipient-set-'))
  const p = (name: string) => join(dir, name), openssl = (args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' })
  const stamp = (at: number) => new Date(at).toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('ca.key'), '-out', p('ca.pem'), '-days', '30', '-subj', '/CN=Synthetic set CA', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'])
  writeFileSync(p('index.txt'), ''); writeFileSync(p('serial'), '1000'); writeFileSync(p('number'), '1000')
  writeFileSync(p('ca.cnf'), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p('index.txt')}\nnew_certs_dir=${dir}\ncertificate=${p('ca.pem')}\nprivate_key=${p('ca.key')}\nserial=${p('serial')}\ncrlnumber=${p('number')}\ndefault_days=20\ndefault_crl_days=1\ndefault_md=sha256\npolicy=policy\nunique_subject=no\nx509_extensions=recipient\n[policy]\ncommonName=supplied\n[recipient]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,keyEncipherment\nextendedKeyUsage=emailProtection\nsubjectAltName=email:${EMAIL}\n`)
  for (const [name, from, to] of [['first', -5, 200], ['second', -4, 300], ['expired', -9, -1], ['future', 1, 200], ['revoked', -5, 200],
    ['b1', -3, 60], ['b2', -2, 70], ['c1', -2, 80], ['c2', -1, 90]] as const) {
    openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', p(`${name}.key`), '-out', p(`${name}.csr`), '-subj', `/CN=${name}`])
    openssl(['ca', '-config', p('ca.cnf'), '-batch', '-startdate', stamp(started + from * DAY), '-enddate', stamp(started + to * DAY), '-in', p(`${name}.csr`), '-out', p(`${name}.pem`)])
    pems[name] = readFileSync(p(`${name}.pem`), 'utf8')
  }
  openssl(['ca', '-config', p('ca.cnf'), '-revoke', p('revoked.pem')]); openssl(['ca', '-config', p('ca.cnf'), '-gencrl', '-out', p('list.pem')])
  anchor = readFileSync(p('ca.pem'), 'utf8'); crl = readFileSync(p('list.pem'), 'utf8')
}, 60_000)
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })
beforeEach(() => { io.tables = {}; io.authorities = {}; io.events = []; io.eventError = false })

type Name = keyof typeof pems
const uuid = (n: number) => `51000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ids: Record<Name, string> = { first: uuid(11), second: uuid(12), expired: uuid(13), future: uuid(14), revoked: uuid(15),
  b1: uuid(16), b2: uuid(17), c1: uuid(18), c2: uuid(19) }
const row = (name: Name, change: Row = {}): Row => ({ id: ids[name], company_id: companyA, scope: 'tenant_owned', public_certificate_pem: pems[name], usage: 'outbound_recipient', purpose: 'encryption',
  owner_ediel_id: RECEIVER, environment: 'test', status: 'active', valid_from: new Date(new X509Certificate(pems[name]).validFrom).toISOString(), valid_to: new Date(new X509Certificate(pems[name]).validTo).toISOString(), ...change })
const edition = (names: Name[], company = companyA): EdielCertificateTrustAuthority => ({ registrationId: `synthetic-${company}`, companyId: company, environment: 'test', receiverEdielId: RECEIVER,
  registerVersion: 'v1', originalReference: 'synthetic://o', originalSha256: 'a'.repeat(64), authorizationReference: 'synthetic://a', validFrom: new Date(started - DAY).toISOString(), validTo: new Date(started + 9 * DAY).toISOString(),
  recipientFingerprints: names.map(name => fingerprint(pems[name])), anchors: [anchor], intermediates: [], crls: [crl] })
const given = (rows: Row[], names: Name[], company = companyA) => { io.tables.ediel_certificates = [...(io.tables.ediel_certificates ?? []), ...rows]; io.authorities[company] = edition(names, company) }
const resolve = (certificateId: string | null, change: Row = {}) => resolveOutboundRecipientCertificate({ companyId: companyA, environment: 'test', receiverEdielId: RECEIVER, messageFamily: 'PRODAT', businessCode: 'Z03',
  smtpTo: EMAIL, certificateId, ...change })
const outcome = async (certificateId: string | null, change: Row = {}) => {
  const result = await resolve(certificateId, change)
  return { primary: result.id, used: result.recipientCertificates.map(leaf => leaf.id), skipped: result.skippedCertificates }
}
const skipped = (name: Name, reason: string) => ({ id: ids[name], fingerprintSha256: fingerprint(pems[name]), reason })

describe.each([['the route certificate', true], ['a search', false]] as const)('TR.12, TR.14 the recipient set through %s', (_name, explicit) => {
  const start = (name: Name) => explicit ? ids[name] : null
  it('two valid certificates give two recipients', async () => {
    given([row('first'), row('second')], ['first', 'second'])
    expect(await outcome(start('first'))).toEqual({ primary: explicit ? ids.first : expect.any(String), used: [ids.first, ids.second], skipped: [] })
  })
  it.each([['expired', 'expired'], ['future', 'not_yet_valid'], ['revoked', 'revoked']] as const)('skips an %s certificate and uses the valid one', async (name, reason) => {
    given([row(name), row('first')], [name, 'first'])
    expect(await outcome(start('first'))).toEqual({ primary: ids.first, used: [ids.first], skipped: [skipped(name, reason)] })
  })
  it('a stored status that follows the time does not hide the certificate', async () => {
    given([row('first', { status: 'expiring' }), row('second', { status: 'critical' }), row('expired', { status: 'expired' }), row('revoked', { status: 'revoked' })], ['first', 'second', 'expired', 'revoked'])
    expect(await outcome(start('first'))).toMatchObject({ used: [ids.first, ids.second], skipped: [skipped('expired', 'expired'), skipped('revoked', 'revoked')] })
  })
  const before = new Date(started - 9 * DAY).toISOString(), after = new Date(started - DAY).toISOString()
  it.each<[string, Row]>([
    ['status not_yet_valid', { status: 'not_yet_valid', encryption_status: 'not_yet_valid' }],
    ['the failed check from before it started', { status: 'validation_failed', encryption_status: 'validation_failed', created_at: before }],
  ])('a valid certificate is used although its row still has %s', async (_case, change) => {
    given([row('first', change), row('second')], ['first', 'second'])
    expect(await outcome(start('first'))).toMatchObject({ used: [ids.first, ids.second], skipped: [] })
  })
  it('a check that failed after the certificate had started still holds the set, and so does an unknown time', async () => {
    for (const change of [{ created_at: after }, { created_at: before, last_validation_at: after }, {}]) {
      given([row('second'), row('first', { status: 'validation_failed', ...change })], ['first', 'second'])
      await expect(resolve(start('second'))).rejects.toMatchObject({ disposition: { code: HELD } }); io.tables = {}
    }
  })
  it.each<[string, Row]>([['an earlier end date', { valid_to: after }], ['status expired', { status: 'expired' }], ['encryption status', { encryption_status: 'suspended' }], ['a revocation note', { metadata: { crlStatus: 'revoked' } }]])('%s on the row holds the set', async (_case, change) => {
    given([row('first'), row('second', change)], ['first', 'second'])
    await expect(resolve(start('first'))).rejects.toMatchObject({ disposition: { code: HELD } })
  })
  it('holds when no certificate is valid', async () => {
    given([row('expired'), row('revoked')], ['expired', 'revoked'])
    await expect(resolve(start('revoked'))).rejects.toMatchObject({ disposition: { code: HELD } })
  })
  it.each([
    ['a valid certificate without a row', () => [row('first')], ['first', 'second']],
    ['two rows for one certificate', () => [row('first'), row('second'), row('second', { id: uuid(20) })], ['first', 'second']],
    ['a certificate for another owner', () => [row('first'), row('second', { owner_ediel_id: '88888' })], ['first', 'second']],
    ['an expired certificate for another subaddress', () => [row('first'), row('expired', { owner_subaddress: 'OTHER' })], ['first', 'expired']],
    ['a certificate switched off by hand', () => [row('first'), row('second', { status: 'inactive' })], ['first', 'second']],
    ['a certificate marked revoked that the list does not name', () => [row('first'), row('second', { status: 'revoked' })], ['first', 'second']],
    ['an unreadable certificate', () => [row('first'), row('second', { public_certificate_pem: 'not a certificate' })], ['first', 'second']],
  ] as Array<[string, () => Row[], Name[]]>)('holds the whole set for %s', async (_case, rows, names) => {
    given(rows(), names)
    await expect(resolve(start('first'))).rejects.toMatchObject({ disposition: { code: HELD } })
  })
  it('holds the whole set for a certificate that is valid in time but issued by another CA', async () => {
    const other = createSyntheticEdielRecipientFixture({ subjectEmail: EMAIL })
    try {
      given([row('first'), row('second', { public_certificate_pem: other.leafPem })], ['first'])
      io.authorities[companyA] = { ...edition(['first']), recipientFingerprints: [fingerprint(pems.first), other.fingerprint] }
      await expect(resolve(start('first'))).rejects.toMatchObject({ disposition: { code: HELD } })
    } finally { other.dispose() }
  })
  it('company A never uses company B certificates', async () => {
    given([row('first', { id: uuid(30), company_id: companyB }), row('second', { id: uuid(31), company_id: companyB })], ['first', 'second'], companyB)
    given([row('expired'), row('first')], ['expired', 'first'])
    expect(await outcome(start('first'))).toMatchObject({ used: [ids.first], skipped: [skipped('expired', 'expired')] })
    io.tables.ediel_certificates = io.tables.ediel_certificates.filter(item => item.id !== ids.first)
    await expect(resolve(explicit ? ids.expired : null)).rejects.toThrow()
  })
})

// r4456: TR.14. The same address serves three companies with separate registrations.
// Check the actual envelope against the fixture, independently of the resolved set.
const registrations = [
  { companyId: companyA, valid: ['first', 'second'] },
  { companyId: companyB, valid: ['b1', 'b2'] },
  { companyId: uuid(3), valid: ['c1', 'c2'] },
] as const
it.each(registrations)('TR.14 encrypts for both current certificates and only those in $companyId', async ({ companyId, valid }) => {
  for (const [i, registration] of registrations.entries()) {
    const names: Name[] = ['expired', registration.valid[0], 'future', registration.valid[1]]
    given(names.map(name => row(name, {
      company_id: registration.companyId,
      id: name === 'expired' ? uuid(100 + i) : name === 'future' ? uuid(110 + i) : ids[name],
    })), names, registration.companyId)
  }
  const innerMime = buildInnerEdifactMimeForSmime({
    filename: 'synthetic.edi', decodedPayload: 'Synthetic ' + companyId, encoding: 'latin1',
  })
  for (const certificateId of [ids[valid[1]], null]) {
    const selected = await resolve(certificateId, { companyId })
    expect(selected.skippedCertificates.map(item => item.reason).sort()).toEqual(['expired', 'not_yet_valid'])
    expect(selected.recipientCertificates.map(leaf => leaf.id).sort()).toEqual(valid.map(name => ids[name]).sort())
    const encryptedDer = await encryptSmimeEnvelopedData({
      innerMime, recipientCertificatePems: selected.recipientCertificates.map(leaf => leaf.publicCertificatePem),
    })
    expect(inspectCmsRecipientCertificateSet({
      encryptedDer, recipientCertificatePems: valid.map(name => pems[name]),
    })).toMatchObject({ expectedReceiverPresent: true, recipientCount: 2 })
    const envelope = join(dir, companyId + '.der')
    writeFileSync(envelope, encryptedDer)
    for (const name of valid) {
      const recovered = join(dir, name + '-' + (certificateId ?? 'auto') + '.mime')
      execFileSync('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', envelope,
        '-recip', join(dir, name + '.pem'), '-inkey', join(dir, name + '.key'), '-out', recovered], { stdio: 'ignore' })
      expect(readFileSync(recovered).equals(innerMime)).toBe(true)
    }
  }
}, 60_000)

describe('TR.14 the certificate chosen on the route has ended', () => {
  it.each(['expired', 'revoked', 'future'] as const)('%s but in the edition: the other certificates are used', async name => {
    given([row(name), row('first'), row('second')], [name, 'first', 'second'])
    expect(await outcome(ids[name])).toMatchObject({ primary: ids.first, used: [ids.first, ids.second] })
  })
  it('a chosen certificate outside the edition still holds, also when it has expired', async () => {
    given([row('second'), row('expired'), row('first')], ['first'])
    for (const name of ['second', 'expired'] as const) await expect(resolve(ids[name])).rejects.toMatchObject({ disposition: { code: HELD } })
  })
  it('a live row wins over a switched-off copy of the same certificate, as before', async () => {
    given([row('first'), row('first', { id: uuid(21), status: 'inactive' })], ['first'])
    expect(await outcome(ids.first)).toMatchObject({ used: [ids.first] })
  })
})

describe('TR.14 the checks before the recipient set', () => {
  const route = uuid(40)
  const message = { id: uuid(41), company_id: companyA, direction: 'outbound', environment: 'test', communication_route_id: route, message_family: 'UTILTS', message_code: 'E66',
    receiver_ediel_id: RECEIVER, receiver_email: EMAIL } as unknown as EdielMessageRow
  const contract = (certificateId: string) => {
    const profile = { id: uuid(42), company_id: companyA, communication_route_id: route, environment: 'test', is_active: true, is_enabled: true, message_family: null, business_code: null }
    io.tables.ediel_route_profiles = [profile]
    io.tables.ediel_route_runtime_v = [{ ...profile, route_profile_id: profile.id, communication_route_active: true, receiver_ediel_id: RECEIVER, target_email: EMAIL,
      encryption_mode: 'smime', certificate_required: true, tls_required: true, receiver_certificate_id: certificateId }]
    return evaluateEdielRouteContract(message)
  }
  it('the route contract lets an ended route certificate through only when another one is usable', async () => {
    for (const [name, blocker] of [['expired', 'receiver_certificate_expired'], ['future', 'receiver_certificate_not_yet_valid']] as const) {
      io.tables.ediel_certificates = [row(name), row('first')]
      expect(await contract(ids[name])).toMatchObject({ ok: true, blocker: null })
      io.tables.ediel_certificates = [row(name), row('first', { company_id: companyB }), row('second', { owner_ediel_id: '88888' })]
      expect(await contract(ids[name])).toMatchObject({ ok: false, blocker })
    }
    io.tables.ediel_certificates = [row('revoked', { status: 'revoked' }), row('first', { status: 'expiring' })]
    expect(await contract(ids.revoked)).toMatchObject({ ok: true })
    io.tables.ediel_certificates = [row('second', { status: 'inactive' }), row('first')]
    expect(await contract(ids.second)).toMatchObject({ ok: false, blocker: 'receiver_certificate_status_inactive' })
    io.tables.ediel_certificates = [row('expired', { owner_ediel_id: '88888' }), row('first')]
    expect(await contract(ids.expired)).toMatchObject({ ok: false, blocker: 'receiver_certificate_expired' })
    for (const change of [{ environment: 'production' }, { valid_to: new Date(started - DAY).toISOString() }, { status: 'revoked' }]) {
      io.tables.ediel_certificates = [row('expired'), row('first', change)]
      expect(await contract(ids.expired)).toMatchObject({ ok: false, blocker: 'receiver_certificate_expired' })
    }
    for (const change of [{ status: 'expiring' }, { status: 'validation_failed', created_at: new Date(started - 9 * DAY).toISOString() }]) {
      io.tables.ediel_certificates = [row('first', change)]
      expect(await contract(ids.first)).toMatchObject({ ok: true })
    }
  })
  it('the transport check leaves an ended route certificate to the recipient set', async () => {
    const check = (name: Name, change: Row = {}) => {
      io.tables.ediel_certificates = [row(name, change)]
      return assertRouteTransportSecurity({ message: { ...message, environment: 'production' } as EdielMessageRow, effectiveEncryptionMode: 'smime', effectiveCertificateId: ids[name],
        routeProfile: { tls_required: true, transport_security_mode: 'required_encrypted', encryption_mode: 'smime', receiver_certificate_id: ids[name] } as unknown as EdielRouteProfileRow })
    }
    for (const name of ['first', 'expired', 'future'] as const) await expect(check(name)).resolves.toBeUndefined()
    await expect(check('revoked', { status: 'revoked' })).resolves.toBeUndefined()
    for (const change of [{ status: 'not_yet_valid' }, { status: 'validation_failed', created_at: new Date(started - 9 * DAY).toISOString() }]) await expect(check('first', change)).resolves.toBeUndefined()
    for (const change of [{ status: 'inactive' }, { status: 'validation_failed' }, { valid_to: null }, { company_id: companyB }]) await expect(check('first', change)).rejects.toThrow('S/MIME-certifikat saknas eller är inte användbart')
  })
  it('the daily search also sees certificates that are about to end or have ended, but not ones switched off', async () => {
    io.tables.ediel_certificates = [row('first', { status: 'expiring', owner_ediel_id: 'soon', valid_to: new Date(started + 10 * DAY).toISOString() }), row('expired', { status: 'expired', owner_ediel_id: 'ended' }),
      row('second', { owner_ediel_id: 'off', valid_to: new Date(started + 10 * DAY).toISOString() }), row('revoked', { owner_ediel_id: 'off', status: 'revoked' }), row('future', { owner_ediel_id: 'gone', status: 'archived', valid_to: new Date(started + DAY).toISOString() })]
    const asked: string[] = []
    await refreshExpiringRecipientCertificates({ now: new Date(started), ports: { ...supabaseProactiveRefreshPorts(), findGridOwnerId: async (_company, edielId) => { asked.push(edielId); return null } } })
    expect(asked.slice(0, 2).sort()).toEqual(['off', 'soon']); expect(asked.slice(2)).toEqual(['ended'])
  })
})

describe('TR.15 the last check counts used and skipped certificates against the edition', () => {
  const gate = async (change: Row = {}) => {
    const result = await resolve(ids.first)
    return assertCrlAllowsEncryptedSend({ message: { id: uuid(41), company_id: companyA, environment: 'test', message_family: 'PRODAT', message_code: 'Z03' } as never, receiverEdielId: RECEIVER, actorUserId: uuid(50),
      verifiedRecipients: result.recipientCertificates.map(leaf => leaf.trustEvidence), skippedRecipients: result.skippedCertificates, ...change })
  }
  it('passes when together they are exactly the edition, and logs what was skipped', async () => {
    given([row('expired'), row('first'), row('revoked')], ['expired', 'first', 'revoked'])
    const decision = await gate()
    expect(decision?.action).toBe('encrypt')
    await decision!.assertStillCurrent!()
    expect(io.events).toEqual([expect.objectContaining({ eventStatus: 'warning', payload: { recipientCertificateResult: 'recipient_certificates_skipped', receiverEdielId: RECEIVER,
      usedFingerprints: [fingerprint(pems.first)], skipped: [skipped('expired', 'expired'), skipped('revoked', 'revoked')] } })])
  })
  it('sends with the valid ones also when the event cannot be saved', async () => {
    given([row('expired'), row('first')], ['expired', 'first']); io.eventError = true
    expect((await gate())?.action).toBe('encrypt')
  })
  it('logs nothing when all are used', async () => {
    given([row('first'), row('second')], ['first', 'second'])
    expect((await gate())?.action).toBe('encrypt'); expect(io.events).toEqual([])
  })
  it('holds when a certificate is missing, unknown or counted twice', async () => {
    given([row('expired'), row('first')], ['expired', 'first'])
    const unknown = { id: uuid(60), fingerprintSha256: createHash('sha256').update('x').digest('hex'), reason: 'expired' }
    for (const skippedRecipients of [undefined, [], [unknown], [skipped('expired', 'expired'), unknown], [skipped('expired', 'expired'), skipped('expired', 'expired')], [skipped('first', 'expired')]])
      await expect(gate({ skippedRecipients })).rejects.toMatchObject({ disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } })
    expect(io.events).toEqual([])
  })
})

describe('gemensamt beslut för en verifierad nätägares offentliga mottagarcertifikat', () => {
  const request = { environment: 'production', messageFamily: 'PRODAT', receiverSubaddress: 'PRODAT' }
  const route = { family: 'PRODAT', subaddress: 'PRODAT', address: EMAIL, recipientCertificateIds: [ids.first, ids.second] } as const
  const stop = { disposition: { code: HELD } }
  let leaves: ReturnType<typeof createSyntheticEdielRecipientFixture>[]
  beforeAll(() => {
    leaves = [1, 2].map(n => createSyntheticEdielRecipientFixture({ subjectEmail: EMAIL, caCommonName: 'Provrot ' + n }))
    for (const leaf of leaves) leaf.dispose()
  }, 30000)
  function setup(company = companyA) {
    io.tables.ediel_certificates = leaves.map((leaf, i) => row(i === 0 ? 'first' : 'second', {
      company_id: null, scope: 'platform_shared', environment: 'production', message_family: 'PRODAT',
      public_certificate_pem: leaf.leaf.toString(), owner_subaddress: 'PRODAT', valid_from: leaf.leaf.validFrom,
      valid_to: leaf.leaf.validTo, fingerprint_sha256: leaf.fingerprint, has_private_material: false,
    }))
    const authority: EdielCertificateTrustAuthority = {
      ...edition(['first', 'second'], company), platformShared: true, environment: 'production',
      recipientCertificateIds: [...route.recipientCertificateIds], revokedRecipientFingerprints: [],
      recipientBusinessCodes: { [ids.first]: null, [ids.second]: null },
      recipientFingerprints: leaves.map(leaf => leaf.fingerprint), anchors: leaves.map(leaf => leaf.anchorPem),
      crls: leaves.map(leaf => leaf.cleanCrl), recipientRoutes: [
        { ...route, recipientCertificateIds: [...route.recipientCertificateIds] },
        { address: EMAIL, family: 'UTILTS', subaddress: null, recipientCertificateIds: [ids.second] },
      ],
    }
    io.authorities[company] = authority
    return authority
  }
  it.each([companyA, companyB])('använder båda vid byte av nyckel med bolagets eget uppslag %s', async company => {
    setup(company)
    expect(await outcome(null, { ...request, companyId: company })).toMatchObject({ used: [ids.first, ids.second], skipped: [] })
    expect(await outcome(ids.second, { ...request, companyId: company, messageFamily: 'UTILTS', receiverSubaddress: null }))
      .toEqual({ primary: ids.second, used: [ids.second], skipped: [] })
    await expect(resolve(ids.first, { ...request, companyId: company, messageFamily: 'UTILTS', receiverSubaddress: null })).rejects.toMatchObject(stop)
  })
  it('tillåter aldrig ett annat bolags svar, en annan adress, en saknad underadress eller dubbla vägar', async () => {
    const authority = setup()
    io.authorities[companyB] = authority
    // Tillåt underadressen på själva bladet så att även beslutets begränsning prövas.
    for (const leaf of io.tables.ediel_certificates) leaf.owner_subaddress = null
    for (const delta of [{ companyId: companyB }, { smtpTo: 'annan@example.invalid' }, { receiverSubaddress: null }]) {
      await expect(resolve(null, { ...request, ...delta })).rejects.toMatchObject(stop)
    }
    authority.recipientRoutes!.push({ ...authority.recipientRoutes![0] })
    await expect(resolve(null, request)).rejects.toMatchObject(stop)
  })
  it('ett gemensamt beslut kan aldrig ärvas av en annan rad med samma offentliga nyckel', async () => {
    for (const change of [{ id: uuid(331) }, { company_id: companyA }, { has_private_material: true },
      { private_key_secret_reference: 'synthetic-only' }, { is_private_material_available: true }]) {
      setup()
      Object.assign(io.tables.ediel_certificates[0], change)
      await expect(resolve(ids.second, request)).rejects.toMatchObject(stop)
    }
  })
  it('ignorerar en bolagsegen kopia men tillåter inte att den väljs som mottagare', async () => {
    setup()
    io.tables.ediel_certificates.unshift({ ...io.tables.ediel_certificates[0], id: uuid(51), company_id: companyA, scope: 'tenant_owned' })
    expect(await outcome(null, request)).toMatchObject({ used: [ids.first, ids.second] })
    await expect(resolve(uuid(51), request)).rejects.toMatchObject(stop)
  })
  it('binder ordningen till fingeravtrycken och läser inget ofullständigt beslut', async () => {
    for (const change of [{ recipientCertificateIds: [ids.second, ids.first] }, { recipientCertificateIds: [ids.first, ids.first] },
      { platformShared: false }, { revokedRecipientFingerprints: undefined }, { recipientRoutes: [] }, { environment: 'test' }]) {
      Object.assign(setup(), change)
      await expect(resolve(null, request)).rejects.toMatchObject(stop)
    }
  })
  async function check() {
    const result = await resolve(null, request)
    const verify = () => assertCrlAllowsEncryptedSend({ message: { id: uuid(41), company_id: companyA, environment: 'production',
      message_family: 'PRODAT', message_code: 'Z03' }, receiverSubaddress: 'PRODAT', smtpTo: EMAIL,
      actorUserId: uuid(17), receiverEdielId: RECEIVER,
      verifiedRecipients: result.recipientCertificates.map(leaf => leaf.trustEvidence), skippedRecipients: result.skippedCertificates })
    return { result, verify }
  }
  it.each([
    { message_type: 'Z03' }, { metadata: { messageType: 'Z03' } }, { metadata: { message_type: 'Z03' } },
    { message_type: 'PRODAT', metadata: { businessCode: 'Z03' } }, { metadata: { business_code: ' z03 ' } },
  ])('begränsar ett certifikat till Z03 men behåller alla giltiga för varje kod %j', async change => {
    const authority = setup()
    authority.recipientBusinessCodes![ids.first] = 'Z03'
    Object.assign(io.tables.ediel_certificates[0], change)
    expect(await outcome(null, request)).toMatchObject({ used: [ids.first, ids.second] })
    const other = { ...request, businessCode: 'Z01' }
    expect(await outcome(null, other)).toEqual({ primary: ids.second, used: [ids.second], skipped: [] })
    await expect(resolve(ids.first, other)).rejects.toThrow(/message_code_mismatch/)
    // Även om svaret från godkännandet avviker får inte en snävare rad användas.
    authority.recipientBusinessCodes![ids.first] = null
    await expect(resolve(null, other)).rejects.toMatchObject(stop)
  })
  it('kräver koden när den styr urvalet och stoppar om inget certifikat gäller', async () => {
    const authority = setup()
    authority.recipientBusinessCodes![ids.first] = 'Z03'
    io.tables.ediel_certificates[0].metadata = { businessCode: 'Z03' }
    await expect(resolve(null, { ...request, businessCode: null })).rejects.toMatchObject(stop)
    authority.recipientBusinessCodes![ids.second] = 'Z01'
    io.tables.ediel_certificates[1].metadata = { message_type: 'Z01' }
    expect(await outcome(null, request)).toMatchObject({ used: [ids.first], skipped: [] })
    expect(await outcome(null, { ...request, businessCode: 'Z01' })).toMatchObject({ used: [ids.second], skipped: [] })
    await expect(resolve(null, { ...request, businessCode: 'Z04' })).rejects.toThrow()
  })
  it('stoppar motstridiga koder och ofullständigt beslut innan kryptering', async () => {
    for (const change of [
      { message_type: 'Z03', metadata: { message_type: 'Z01' } },
      { metadata: { businessCode: 'Z03', business_code: 'Z01' } },
      { metadata: { messageType: 'Z03', business_code: 'Z01' } },
    ]) {
      setup()
      Object.assign(io.tables.ediel_certificates[0], change)
      await expect(resolve(null, request)).rejects.toMatchObject(stop)
    }
    const authority = setup()
    delete authority.recipientBusinessCodes![ids.second]
    await expect(resolve(null, request)).rejects.toMatchObject(stop)
  })
  it('kontrollerar koden i meddelandet vid sista spärrkontrollen', async () => {
    const authority = setup()
    authority.recipientBusinessCodes![ids.first] = 'Z03'
    io.tables.ediel_certificates[0].metadata = { business_code: 'Z03' }
    const { result, verify } = await check()
    const gate = await verify()
    expect(gate?.action).toBe('encrypt')
    const error = { disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } }
    await expect(assertCrlAllowsEncryptedSend({ message: { id: uuid(41), company_id: companyA, environment: 'production',
      message_family: 'PRODAT', message_code: 'Z01' }, receiverSubaddress: 'PRODAT', smtpTo: EMAIL,
      actorUserId: uuid(17), receiverEdielId: RECEIVER,
      verifiedRecipients: result.recipientCertificates.map(leaf => leaf.trustEvidence) })).rejects.toMatchObject(error)
    io.authorities[companyA] = { ...authority, recipientBusinessCodes: { [ids.first]: 'Z01', [ids.second]: null } }
    await expect(gate!.assertStillCurrent!()).rejects.toMatchObject(error)
  })
  it('utesluter lagrat återkallat blad och stannar om ingen nyckel återstår', async () => {
    const authority = setup()
    authority.revokedRecipientFingerprints = [leaves[0].fingerprint]
    const { result, verify } = await check()
    expect(result.recipientCertificates.map(leaf => leaf.id)).toEqual([ids.second])
    expect(result.skippedCertificates).toEqual([{ id: ids.first, reason: 'revoked', fingerprintSha256: leaves[0].fingerprint }])
    const gate = await verify()
    expect(gate?.action).toBe('encrypt')
    await gate!.assertStillCurrent!()
    authority.revokedRecipientFingerprints!.push(leaves[1].fingerprint)
    await expect(resolve(null, request)).rejects.toMatchObject(stop)
  })
  it('en återkallelse efter krypteringen stannar leveransen även vid sista kontrollen', async () => {
    const authority = setup()
    const { verify } = await check()
    const gate = await verify()
    io.authorities[companyA] = { ...authority, revokedRecipientFingerprints: [leaves[0].fingerprint] }
    const error = { disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } }
    await expect(verify()).rejects.toMatchObject(error)
    await expect(gate!.assertStillCurrent!()).rejects.toMatchObject(error)
  })
})
