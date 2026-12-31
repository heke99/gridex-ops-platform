// ediel-rule: TR-09
// r4456: SV.03, R26
// Fel-ID: A-CRL-HAMTNING, G2-TLS-KLARTEXT. Steg 4-tåget: en enda
// kvittensdefinition, CRL-tidsgränsen i sändvägen och klartextvägen genom
// sendEdielMessageViaSmtp. Verklig sändväg med verklig routepolicy; register,
// källkvalificering, journal och leverantör är deklarerade enhetsgränser.
// Syntetiskt material, inga nätverksanrop. SQL-spärren i stage_v1 provas inte här.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

type Call = { name: string; args: Record<string, unknown> }
const io = vi.hoisted(() => ({
  message: null as EdielMessageRow | null,
  route: null as EdielRouteProfileRow | null,
  certificates: [] as Record<string, unknown>[],
  authority: null as Record<string, unknown> | null,
  authorityReads: [] as unknown[],
  rpcCalls: [] as Call[],
  events: [] as Record<string, unknown>[],
  dispatches: [] as Array<{ input: Record<string, unknown>; mimeMode: string; transportException: unknown }>,
  order: [] as string[],
  recipients: [] as Array<ReturnType<typeof leaf>>,
  skipped: [] as Array<{ id: string; fingerprintSha256: string; reason: string }>,
  enter: null as ((input: Record<string, unknown>) => void) | null,
  onAgreementRead: null as (() => void) | null,
  onTrustRead: null as (() => void) | null,
  realRouteSecurity: false, directory: 'not_found',
  rpcError: null as string | null,
  usedCrl: true as boolean | null,
  failPreviousEvent: false,
  onPreviousEvent: null as (() => void) | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    const filters: Array<[string, unknown]> = []
    // Två separata aktörer med samma provavsändare så att bara bolagets
    // förtroendeutgåva skiljer i SV.03 och R28. Kör verklig avsändarkontroll.
    const identity = ['ediel_actor_settings', 'tenant_ediel_profiles', 'tenant_actor_identifiers',
      'tenant_actor_roles', 'tenant_counterparty_relations'].includes(table)
    let actorRoles: string[] | undefined
    const observations = ['platform_actor_identifiers', 'platform_actor_certificates', 'ediel_certificate_directory_cache'].includes(table)
    const rows = (): Record<string, unknown>[] => {
      if (observations) return []
      if (identity) {
        expect(filters).toContainEqual(['company_id', io.message!.company_id])
        expect(filters).toContainEqual(['environment', 'production'])
        const companies = [2, 12].map(n => ({
          n, base: { company_id: uid(n), environment: 'production' }, actor_id: uid(100 + n),
        }))
        if (table === 'ediel_actor_settings') {
          expect(filters).toContainEqual(['is_active', true])
          expect(actorRoles?.slice().sort()).toEqual(['electricity_supplier', 'supplier'])
          return companies.map(({ n, base }) =>
            ({ ...base, id: uid(200 + n), is_active: true, actor_role: 'supplier', ediel_id: '11111' }))
        }
        if (table === 'tenant_ediel_profiles') return companies.map(({ n, base }) =>
          ({ ...base, id: uid(300 + n), market: 'electricity', is_enabled: true }))
        if (table === 'tenant_actor_identifiers') return companies.map(({ n, base, actor_id }) =>
          ({ ...base, id: uid(400 + n), actor_id, identifier_type: 'EdielId', identifier_value: '11111' }))
        if (table === 'tenant_actor_roles') return companies.map(({ n, base, actor_id }) =>
          ({ ...base, id: uid(500 + n), actor_id, role_code: 'electricity_supplier' }))
        if (table === 'tenant_counterparty_relations') return []
      }
      if (['customers', 'customer_contracts', 'supplier_switch_requests'].includes(table)) {
        expect(filters).toContainEqual(['company_id', uid(2)])
      }
      const scope = {company_id:uid(2), customer_id:uid(41), site_id:uid(42), metering_point_id:uid(43), requested_start_date:'2027-01-15'}
      if (table === 'customers') return [{company_id:uid(2),id:uid(41),customer_type:'private'}]
      if (table === 'customer_contracts') return [{...scope,id:uid(44),signed_at:'2026-09-01T00:00:00Z',status:'signed',requested_start_mode:'specific_date'}]
      if (table === 'supplier_switch_requests') return [{...scope,id:uid(45),grid_owner_id:uid(46),customer_contract_id:uid(44),status:'queued',lifecycle_blocked:false,outbound_z03_message_id:uid(1),request_type:'switch',prodat_variant:'L',prodat_reason:'Z22'}]
      if (table === 'ediel_route_profiles') return io.route ? [io.route as unknown as Record<string, unknown>] : []
      if (table === 'ediel_certificates') return io.certificates
      if (['ediel_test_run_messages', 'ediel_counterparties', 'ediel_mailboxes'].includes(table)) return []
      if (table === 'ediel_messages') return []
      throw Error(`UNDECLARED_TABLE:${table}`)
    }
    const result = () => {
      const scoped = identity || ['customers', 'customer_contracts', 'supplier_switch_requests'].includes(table)
      const data = rows().filter(row => !scoped || filters.every(([key, value]) => row[key] === value))
      return { data, error: null, ...(identity || observations ? { count: data.length } : {}) }
    }
    const q: Record<string, unknown> = {}
    for (const method of ['select', 'or', 'in', 'not', 'is', 'order', 'limit']) q[method] = () => q
    if (table === 'ediel_actor_settings') {
      q.select = (_columns: string, options: unknown) => { expect(options).toEqual({ count: 'exact' }); return q }
      q.in = (key: string, values: string[]) => { expect(key).toBe('actor_role'); actorRoles = values; return q }
    }
    if (table === 'ediel_certificate_directory_cache') q.ilike = (key: string, value: string) => {
      expect(key).toBe('smtp_email')
      expect(value).toBeTruthy()
      return q
    }
    q.eq = (key: string, value: unknown) => { filters.push([key, value]); return q }
    q.update = () => { if (table !== 'ediel_messages') throw Error(`UNEXPECTED_DATABASE_WRITE:${table}`); io.order.push('update:ediel_messages'); return q }
    q.insert = () => { throw Error(`UNEXPECTED_DATABASE_WRITE:${table}`) }
    q.maybeSingle = async () => ({ data: result().data[0] ?? null, error: null })
    q.then = (resolve: (value: ReturnType<typeof result>) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject)
    return q
  },
  rpc: async (name: string, args: Record<string, unknown>) => {
    io.rpcCalls.push({ name, args }); io.order.push(`rpc:${name}`)
    if (io.rpcError === name) return { data: null, error: { message: 'synthetic outage' } }
    if (name === 'gridex_ediel_accepted_transport_projection_v1' || name === 'gridex_ediel_negative_fixture_read_v1'
      || name === 'ediel_reserve_wire_reference_namespace_v1') return { data: null, error: null }
    if (name === 'ediel_capture_source_rule_pack_basis_v1') return { data: { rulePackId: '00000000-0000-4000-8000-000000000009',
      messageProfileId: '00000000-0000-4000-8000-000000000005', profileKey: 'unit-declared-source-profile', version: 'unit-declared-source-version',
      sourceHash: 'a'.repeat(64), snapshot: { profileKey: 'unit-declared-source-profile', profileVersionId: '00000000-0000-4000-8000-000000000005', version: 'unit-declared-source-version', checksum: 'a'.repeat(64) } }, error: null }
    if (name === 'gridex_ediel_ops04_controlled_flow_probe_v1') return { data: { companyId: args.p_company_id, environment: args.p_environment, messageId: args.p_message_id, controlled: false }, error: null }
    if (name === 'gridex_ediel_plaintext_alarm_record_v1') return { data: '00000000-0000-4000-8000-000000000040', error: null }
    // TR.12: what the log of directory searches answers for the receiver's address.
    if (name === 'gridex_ediel_directory_search_claim_v1') return { data: { search: false, searchId: '00000000-0000-4000-8000-000000000041', searchedAt: new Date().toISOString(), result: io.directory, certificates: [] }, error: null }
    if (name === 'gridex_raise_ediel_drift_alarm_v1') return { data: 'created', error: null }
    if (name === 'gridex_take_ediel_smtp_token_v1') return { data: { allowed: true, retryAfterSeconds: 0 }, error: null }
    throw Error(`UNDECLARED_RPC:${name}`)
  },
} }))
vi.mock('@/lib/ediel/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/db')>(),
  getEdielRouteProfileByCommunicationRouteId: async () => io.route,
  createEdielMessageEvent: async (input: Record<string, unknown>) => { if (JSON.stringify(input).includes('previous_crl_used')) { io.onPreviousEvent?.(); if (io.failPreviousEvent) throw Error('synthetic outage') } io.events.push(input); io.order.push(`event:${String(input.eventType)}`); return input },
}))
vi.mock('@/lib/ediel/rulebook/sendGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/rulebook/sendGuards')>(),
  assertRegistryRulebookAllowsSend: async (message: EdielMessageRow) => ({ ok: true, issues: [], canonicalPolicy: null,
    rulePackSnapshot: { profileKey: 'unit-declared-source-profile', profileVersionId: '00000000-0000-4000-8000-000000000005', version: 'unit-declared-source-version', checksum: 'a'.repeat(64) },
    technicalSyntaxAckEvidence: message.message_family === 'CONTRL' ? { kind: 'technical_syntax_ack', version: 1 } : null }),
}))
vi.mock('@/lib/ediel/scopedCapabilityReadiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/scopedCapabilityReadiness')>(),
  assertScopedEdielProductionCapability: async () => undefined,
}))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({
  readFreshEdielSendValidationSources: async () => ({ deathStatusContext: undefined, customerMasterdataContext: undefined,
    ackSourceQualification: undefined, prodatCommonHeaderRejectionEvidence: undefined }),
}))
vi.mock('@/lib/ediel/mailReadiness', () => ({ assertEdielSmtpReadiness: () => ({ provider: 'strato', from: 'ediel@example.invalid', replyTo: 'ediel@example.invalid', appLevelDkimEnabled: false }) }))
vi.mock('@/lib/ediel/transport/index.part-1', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/ediel/transport/index.part-1')>()
  return { ...actual,
    // The route certificate checks are real for the plaintext cases and a declared
    // boundary for the CRL cases, whose subject is the gate after them.
    assertRouteTransportSecurity: async (params: Parameters<typeof actual.assertRouteTransportSecurity>[0]) => io.realRouteSecurity ? actual.assertRouteTransportSecurity(params) : undefined,
    encryptSmimeEnvelopedData: async () => Buffer.from('synthetic'),
    inspectCmsRecipientInfo: async () => ({ expectedReceiverPresent: true, serialNumbers: ['01'] }),
    storeTransportPayloadSnapshot: async () => undefined }
})
vi.mock('@/lib/ediel/security/certificateTrust', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/security/certificateTrust')>(),
  resolveEdielCertificateTrustAuthority: async (scope: unknown) => { io.authorityReads.push(scope); io.onTrustRead?.(); return io.authority },
}))
// Supply matching synthetic AV07 evidence so the CRL scenarios reach their own gate.
vi.mock('@/lib/ediel/flows/utiltsSupplierRequest', () => ({
  assertSealedE73Agreement: async () => {
    io.onAgreementRead?.()
    return {
      profileId: io.route?.id, certificateId: io.route?.receiver_certificate_id ?? null,
      authority: { test: 'AV07' },
      fingerprints: io.recipients.map(leaf => leaf.id + ':' + leaf.fingerprintSha256).sort(),
    }
  },
}))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/security/outboundRecipientCertificate')>(),
  resolveOutboundRecipientCertificate: async () => {
    io.order.push('recipient-resolution')
    if (!io.recipients.length) throw Error('UNIT_RECIPIENT_RESOLUTION_REACHED')
    const recipientCertificates = io.recipients.map(item => ({
      ...item, trustEvidence: { verified: true, leafFingerprint: item.fingerprintSha256,
        registrationId: uid(30), registerVersion: 'first', crlSha256: [createHash('sha256').update(crlPem).digest('hex')],
        ...(io.usedCrl === null ? {} : { crlTimes: [{ sha256: createHash('sha256').update(crlPem).digest('hex'), usedForRecipient: io.usedCrl }] }) },
    }))
    return { ...(recipientCertificates.find(item => item.id.endsWith('020')) ?? recipientCertificates[0]), raw: {}, recipientCertificates, skippedCertificates: io.skipped }
  },
}))
vi.mock('@/lib/ediel/transport/cmsRecipientSet', () => ({ inspectCmsRecipientCertificateSet: () => ({ expectedReceiverPresent: true }) }))
vi.mock('@/lib/ediel/sources/correctionOutboundDispatch', () => ({
  sendCorrectionFencedEmail: async (input: Record<string, unknown>, context: { mimeMode: string; transportException: unknown }) => {
    if (context.mimeMode === 'ediel-smime-enveloped') {
      io.order.push('journal-entry')
      io.enter?.(input)
      if (typeof input.finalProviderGate === 'function') await input.finalProviderGate({
        mode: 'raw', from: input.envelopeFrom, to: input.to, rawBase64: (input.raw as Buffer).toString('base64'),
      })
    }
    io.dispatches.push({ input, mimeMode: context.mimeMode, transportException: context.transportException }); io.order.push('dispatch')
    return { accepted: [input.to], rejected: [], messageId: '<unit@example.invalid>', response: '250 ok', dispatchObservedAt: new Date().toISOString() }
  },
}))
vi.mock('@/lib/ediel/transport/acceptedProjectionRepair', () => ({
  repairAcceptedEdielMessageProjection: async () => { throw Error('UNEXPECTED_REPAIR') },
  repairObservedEdielSmtpProjection: async () => ({ observedAt: new Date().toISOString(), providerReceipt: { accepted: [], messageId: null } }),
}))

import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { crlTransportDecision } from '@/lib/ediel/security/crl/crlRefresh'
import { assertCrlAllowsEncryptedSend, effectiveCrlTimeLimit, EDIEL_CRL_ENCRYPTED_SEND_STOPPED } from '@/lib/ediel/security/crl/crlSendGate'
import { parseCrl } from '@/lib/ediel/security/crl/derCrl'
import { takeEdielSmtpToken } from '@/lib/ediel/transport/smtpThrottle'
import { getEdielOutboundReadinessBlocker } from '@/lib/ediel/outbox/readinessGuard'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const leaf = (n: number, hex: string) => ({
  id: uid(n), serialNumber: '01', publicCertificatePem: 'synthetic', fingerprintSha256: hex.repeat(64),
})
const actor = uid(3)
type Family = 'PRODAT' | 'UTILTS' | 'CONTRL'
let dir: string, crlPem: string, laterPem: string, disjointPem: string, thisUpdate: Date, nextUpdate: Date

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'ediel-s4-train-crl-'))
  const p = (name: string) => join(dir, name)
  const openssl = (args: string[]) => execFileSync('openssl', args, { stdio: 'ignore' })
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', p('ca.key'), '-out', p('ca.pem'), '-days', '2', '-subj', '/CN=Synthetic train CA'])
  writeFileSync(p('index.txt'), ''); writeFileSync(p('crlnumber'), '1000')
  writeFileSync(p('ca.cnf'), `[ca]\ndefault_ca=main\n[main]\ndatabase=${p('index.txt')}\ncertificate=${p('ca.pem')}\nprivate_key=${p('ca.key')}\ncrlnumber=${p('crlnumber')}\ndefault_crl_days=1\ndefault_md=sha256\n`)
  openssl(['ca', '-config', p('ca.cnf'), '-gencrl', '-out', p('crl.pem')])
  crlPem = readFileSync(p('crl.pem'), 'utf8')
  const parsed = parseCrl(Buffer.from(crlPem))
  thisUpdate = parsed.thisUpdate; nextUpdate = parsed.nextUpdate!
  const stamp = (at: number) => new Date(at).toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
  const additional = (start: number) => {
    openssl(['ca', '-config', p('ca.cnf'), '-gencrl', '-crl_lastupdate', stamp(start),
      '-crl_nextupdate', stamp(nextUpdate.getTime() + 60_000), '-out', p('additional.pem')])
    return readFileSync(p('additional.pem'), 'utf8')
  }
  laterPem = additional(thisUpdate.getTime() + 60_000)
  disjointPem = additional(nextUpdate.getTime())
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function original(family: Family): EdielMessageRow {
  const specs = {
    PRODAT: { code: 'Z03', token: 'PRODAT:D:97A:UN:E2SE6A', application: '23-DDQ-PRODAT',
      body: ['BGM+Z03+DOC+9+NA', 'DTM+137:REDACTED_NUMBER:203', 'DTM+ZZZ:1:805', 'NAD+FR+11111:160:SVK+++++++SE', 'NAD+DO+22222:160:SVK+++++++SE', 'LIN+1', 'DTM+92:REDACTED_NUMBER:203', 'CCI++Z13', 'CAV+Z22'] },
    UTILTS: { code: 'E73', token: 'UTILTS:D:02B:UN:E5SE5A', application: '23-DDQ-E66-S',
      body: ['BGM+E73::260+DOC+9', 'DTM+137:REDACTED_NUMBER:203', 'NAD+MS+11111:SVK:260', 'NAD+MR+22222:SVK:260', 'IDE+24+OBJECT'] },
    CONTRL: { code: 'CONTRL', token: 'CONTRL:2:2:UN:EDIEL2', application: '23-DDQ-PRODAT', body: ['UCI+SOURCE+22222:14+11111:14+7'] },
  } satisfies Record<Family, { code: string; token: string; application: string; body: string[] }>
  const spec = specs[family]
  const raw = EdifactEnvelopeCodec.encode({ sender: '11111', receiver: '22222', senderQualifier: '14', receiverQualifier: '14',
    interchangeReference: `S4${family}`, applicationReference: spec.application, environment: 'production',
    acknowledgementRequest: family !== 'CONTRL', createdAt: new Date('2026-09-30T12:00:00Z'),
    messages: [{ messageReference: 'M1', messageTypeToken: spec.token, businessSegments: spec.body }] })
  return { id: uid(1), company_id: uid(2), direction: 'outbound',
    ...(family === 'PRODAT' ? {customer_id:uid(41),site_id:uid(42),metering_point_id:uid(43),grid_owner_id:uid(46),switch_request_id:uid(45),source_operation_id:uid(45)} : {}), environment: 'production', status: 'queued',
    communication_route_id: uid(4), message_standard: 'edifact', message_family: family, message_code: spec.code,
    message_version: family === 'UTILTS' ? 'E5SE5A' : family === 'CONTRL' ? 'EDIEL2' : 'E2SE6A',
    raw_payload: raw, parsed_payload: {}, receiver_email: 'recipient@example.invalid', sender_email: 'sender@example.invalid',
    sender_ediel_id: '11111', receiver_ediel_id: '22222', application_reference: spec.application,
    interchange_reference: `S4${family}`, test_flag: 0, ack_outcome: null } as EdielMessageRow
}

function configure(family: Family, mode: 'none' | 'smime', routeCertificateId: string | null = null) {
  io.message = original(family)
  io.route = { id: uid(6), company_id: uid(2), communication_route_id: uid(4), environment: 'production',
    message_family: family, business_code: io.message.message_code, encryption_mode: mode,
    transport_security_mode: mode === 'smime' ? 'required_encrypted' : 'unencrypted',
    certificate_id: null, receiver_certificate_id: routeCertificateId, receiver_ediel_id: '22222', tls_required: true,
    allow_unencrypted_production: false, metadata: {} } as unknown as EdielRouteProfileRow
  return io.message
}
const authority = (crls: unknown[]) => ({
  registrationId: uid(30), registerVersion: 'first', companyId: uid(2), environment: 'production', receiverEdielId: '22222', crls,
  validFrom: thisUpdate.toISOString(), validTo: new Date(nextUpdate.getTime() + 30 * 86_400_000).toISOString(),
  recipientFingerprints: [...io.recipients, ...io.skipped].map(item => item.fingerprintSha256),
})
const rpc = (name: string) => io.rpcCalls.filter(call => call.name === name)
const crlAlarms = () => rpc('gridex_raise_ediel_drift_alarm_v1').filter(call => call.args.p_alarm_kind === 'crl_send_stopped')
const previousEvents = () => io.events.filter(event => (event.payload as Record<string, unknown> | undefined)?.crlResult === 'previous_crl_used')
const atTime = (value: Date) => vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(value)
const afterLimit = () => new Date(nextUpdate.getTime() + 1000), beforeLimit = () => new Date(thisUpdate.getTime() + 3_600_000)

beforeEach(() => {
  io.onAgreementRead = null
  io.recipients = []; io.skipped = []; io.enter = null; io.onTrustRead = null
  io.message = null; io.route = null; io.certificates = []; io.authority = null; io.authorityReads = []
  io.rpcCalls = []; io.events = []; io.dispatches = []; io.order = []; io.realRouteSecurity = false; io.rpcError = null; io.usedCrl = true; io.failPreviousEvent = false; io.onPreviousEvent = null
})
afterEach(() => vi.useRealTimers())

describe('en kvittensdefinition för beredskap, strypning och CRL', () => {
  const cases: Array<[string, string, boolean]> = [['CONTRL', 'CONTRL', true], ['APERAK', 'APERAK', true], ['UTILTS_ERR', 'ERR', true], ['UTILTS', 'ERR', true],
    [' utilts ', ' err ', true], ['UTILTS', 'E66', false], ['UTILTS-ERR', 'ERR', false], ['PRODAT', 'Z03', false], ['MSCONS', 'E66', false]]
  it.each(cases)('%s/%s är kvittens: %s, lika i alla tre konsumenter', async (family, code, prescribed) => {
    const message = { id: uid(1), company_id: uid(2), environment: 'production', direction: 'outbound', message_family: family, message_code: code, receiver_ediel_id: '22222' }
    expect(isPrescribedEdielResponse(message)).toBe(prescribed)
    expect(crlTransportDecision({ snapshot: null, now: new Date(), family, messageCode: code }).action === 'tls_acknowledgement').toBe(prescribed)
    expect((await takeEdielSmtpToken(message)).reason === 'receipt_exempt').toBe(prescribed)
  }, 20_000)
  it('saknad familj eller kod är aldrig en kvittens', () => {
    expect(isPrescribedEdielResponse({})).toBe(false)
    expect(isPrescribedEdielResponse({ message_family: null, message_code: 'ERR' })).toBe(false)
    expect(isPrescribedEdielResponse({ message_family: 'UTILTS', message_code: null })).toBe(false)
  })
  it('beredskapsgrinden använder samma definition', async () => {
    await expect(getEdielOutboundReadinessBlocker({ id: uid(1), company_id: uid(2), environment: 'production', direction: 'outbound',
      message_family: 'UTILTS', message_code: 'ERR' } as unknown as EdielMessageRow)).resolves.toBeNull()
  })
})

describe('CRL-tidsgränsen i sändvägen (A-CRL-HAMTNING, TR-09)', () => {
  it('tidsgränsen är tidigaste nextUpdate; tomt eller oläsbart underlag ger ingen tidsgräns', () => {
    expect(effectiveCrlTimeLimit([crlPem])).toEqual({ thisUpdate, nextUpdate })
    expect(effectiveCrlTimeLimit([crlPem, crlPem])).toEqual({ thisUpdate, nextUpdate })
    for (const bad of [[], null, undefined, 'crl', [crlPem, 'not a crl'], [42]]) expect(effectiveCrlTimeLimit(bad)).toBeNull()
  })

  // SV.03, R26: en utgången lista stoppade tidigare sändningen. Nu används den vidare.
  it.each([['UTILTS', 2], ['PRODAT', 2], ['UTILTS', 25], ['PRODAT', 25]] as const)('%s sänds krypterat en gång med föregående lista %i timmar efter tidsgränsen', async (family, hours) => {
    const message = configure(family, 'smime', uid(20)), before = structuredClone(message)
    io.recipients = [leaf(20, 'a')]; io.authority = authority([crlPem])
    const at = new Date(nextUpdate.getTime() + hours * 3_600_000); atTime(at)
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(io.dispatches.map(sent => sent.mimeMode)).toEqual(['ediel-smime-enveloped'])
    expect(crlAlarms()).toEqual([]); expect(rpc('gridex_ediel_plaintext_alarm_record_v1')).toEqual([])
    expect(previousEvents()).toEqual([expect.objectContaining({ actorUserId: actor, edielMessageId: uid(1), eventType: 'manual_note', eventStatus: 'warning', payload: {
      crlResult: 'previous_crl_used', receiverEdielId: '22222', certificateFingerprints: ['a'.repeat(64)], checkedAt: at.toISOString(),
      previousCrls: [{ sha256: createHash('sha256').update(crlPem).digest('hex'), thisUpdate: thisUpdate.toISOString(), nextUpdate: nextUpdate.toISOString() }] } })])
    expect(message).toEqual(before)
  })

  it('SV.03 stoppar när certifikatkontrollen säger spärrat, också med föregående lista', async () => {
    configure('UTILTS', 'smime', uid(20)); io.authority = authority([crlPem]); atTime(afterLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('UNIT_RECIPIENT_RESOLUTION_REACHED')
    expect(io.dispatches).toEqual([]); expect(previousEvents()).toEqual([])
  })

  it('SV.03 en utgången lista från en CA som mottagaren inte hör till ger ingen händelse', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.usedCrl = false; io.recipients = [leaf(20, 'a')]; io.authority = authority([crlPem]); atTime(afterLimit())
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(previousEvents()).toEqual([])
  })

  it('SV.03 utan uppgift om vilken lista som användes loggas alla utgångna', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.usedCrl = null; io.recipients = [leaf(20, 'a')]; io.authority = authority([crlPem]); atTime(afterLimit())
    await sendEdielMessageViaSmtp(message, { actorUserId: actor })
    expect(previousEvents()).toHaveLength(1)
  })

  it('SV.03 sänder också när händelsen inte kan sparas', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]; io.authority = authority([crlPem]); atTime(afterLimit()); io.failPreviousEvent = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(warn).toHaveBeenCalled(); warn.mockRestore()
  })

  it('SV.03 en händelse som inte gick att spara försöks igen vid sista kontrollen', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]; io.authority = authority([crlPem]); atTime(afterLimit())
    let attempts = 0
    io.onPreviousEvent = () => { io.failPreviousEvent = ++attempts === 1 }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(warn).toHaveBeenCalledTimes(1); warn.mockRestore()
    expect(attempts).toBe(2); expect(previousEvents()).toHaveLength(1)
  })

  it('SV.03 en utgåva som går ut medan händelsen sparas vid sista kontrollen stoppar sändningen', async () => {
    const message = configure('UTILTS', 'smime', uid(20)), validTo = new Date(nextUpdate.getTime() + 60_000)
    io.recipients = [leaf(20, 'a')]; io.authority = { ...authority([crlPem]), validTo: validTo.toISOString() }; atTime(beforeLimit())
    const result = await assertCrlAllowsEncryptedSend({ message, actorUserId: actor, receiverEdielId: '22222', verifiedRecipients: [{
      verified: true, registrationId: uid(30), registerVersion: 'first', leafFingerprint: 'a'.repeat(64),
      crlSha256: [createHash('sha256').update(crlPem).digest('hex')], chainFingerprints: [], verifiedAt: new Date().toISOString() }] })
    vi.setSystemTime(afterLimit()); io.onPreviousEvent = () => { vi.setSystemTime(validTo) }
    await expect(result!.assertStillCurrent!()).rejects.toMatchObject({ disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } })
    expect(previousEvents()).toHaveLength(1)
  })

  it('SV.03 bolag A sänder med sin föregående lista, bolag B utan lista stoppas', async () => {
    const a = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]; io.authority = authority([crlPem]); atTime(afterLimit())
    await expect(sendEdielMessageViaSmtp(a, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    const b = configure('UTILTS', 'smime', uid(20))
    b.company_id = uid(12); io.route!.company_id = uid(12); io.authority = { ...authority([]), companyId: uid(12) }
    const failure = await sendEdielMessageViaSmtp(b, { actorUserId: actor }).catch(error => error)
    expect(failure).toBeInstanceOf(EdielExecutionFailure)
    expect(failure.disposition).toEqual({ kind: 'security_quarantine', code: EDIEL_CRL_ENCRYPTED_SEND_STOPPED })
    expect(failure.message).toContain('crl_missing_encrypted_send_stopped')
    expect(io.dispatches).toHaveLength(1)
    expect(crlAlarms().map(call => call.args)).toEqual([expect.objectContaining({ p_company_id: uid(12), p_environment: 'production', p_alarm_key: 'receiver:22222', p_severity: 'critical',
      p_details: { messageId: uid(1), receiverEdielId: '22222', code: 'crl_missing_encrypted_send_stopped', crlNextUpdate: null } })])
    expect(io.events).toContainEqual(expect.objectContaining({ eventStatus: 'error', payload: expect.objectContaining({ block_reason: 'crl_missing_encrypted_send_stopped' }) }))
    // En utgåva som hör till bolag A godtas aldrig för bolag B.
    io.authority = authority([crlPem])
    await expect(sendEdielMessageViaSmtp(b, { actorUserId: actor })).rejects.toMatchObject({ disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } })
    expect(io.dispatches).toHaveLength(1)
  })

  // SV.03: listorna bedöms var för sig. Den nyaste från samma CA gäller, oberoende av ordning.
  it('den nyaste listan från samma CA avgör tidsgränsen', () => {
    const later = { thisUpdate: new Date(thisUpdate.getTime() + 60_000), nextUpdate: new Date(nextUpdate.getTime() + 60_000) }
    expect(effectiveCrlTimeLimit([crlPem, laterPem])).toEqual(later)
    expect(effectiveCrlTimeLimit([laterPem, crlPem])).toEqual(later)
    expect(effectiveCrlTimeLimit([crlPem, disjointPem])).toEqual({ thisUpdate: nextUpdate, nextUpdate: later.nextUpdate })
  })

  it('C06 skiljer larmets tid från en okänd kontrolltid och håller fortfarande affären', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    await expect(assertCrlAllowsEncryptedSend({
      message, receiverEdielId: '22222', actorUserId: actor, now: new Date(NaN),
    })).rejects.toThrow('crl_missing_encrypted_send_stopped')
    expect(crlAlarms()).toHaveLength(1)
    expect(crlAlarms()[0].args).toMatchObject({
      p_raised_at: beforeLimit().toISOString(), p_details: { checkedAt: null },
    })
    expect(io.events).toContainEqual(expect.objectContaining({ payload: expect.objectContaining({ checkedAt: null }) }))
    expect(io.dispatches).toEqual([])
  })

  it('C05 håller affären före thisUpdate och går vidare exakt vid start', async () => {
    configure('UTILTS', 'smime', uid(20))
    io.authority = authority([crlPem])
    atTime(new Date(thisUpdate.getTime() - 1))
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('crl_missing_encrypted_send_stopped')
    expect(crlAlarms()).toHaveLength(1)
    expect(io.dispatches).toEqual([])
    expect(io.order).not.toContain('recipient-resolution')
    atTime(thisUpdate)
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('UNIT_RECIPIENT_RESOLUTION_REACHED')
  })

  it.each(['PRODAT', 'UTILTS'] as const)('R26 sänder %s när listan går ut under journalföringen, och loggar det', async family => {
    const message = configure(family, 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(new Date(nextUpdate.getTime() - 1000))
    io.enter = () => { vi.setSystemTime(nextUpdate) }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(io.dispatches).toHaveLength(1)
    expect(crlAlarms()).toEqual([])
    expect(previousEvents()).toHaveLength(1)
    expect(previousEvents()[0].payload).toMatchObject({ checkedAt: nextUpdate.toISOString() })
  })

  it('R26 läser kontrolltiden efter avslutad hämtning av spärrlistan', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.authority = authority([crlPem])
    atTime(new Date(nextUpdate.getTime() - 1000))
    io.onTrustRead = () => { vi.setSystemTime(nextUpdate) }
    await expect(assertCrlAllowsEncryptedSend({ message, receiverEdielId: '22222', actorUserId: actor })).resolves.toEqual({ action: 'encrypt', previousCrl: true })
  })

  it('R28 håller endast berört bolag när förtroendeutgåvan försvinner före leverantörsanropet', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    io.enter = () => { io.authority = null }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toThrow('crl_missing_encrypted_send_stopped')
    expect(io.dispatches).toHaveLength(0)
    const other = configure('UTILTS', 'smime', uid(20))
    other.company_id = uid(12)
    io.route!.company_id = other.company_id
    io.authority = { ...authority([crlPem]), companyId: other.company_id }
    io.enter = null
    await expect(sendEdielMessageViaSmtp(other, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(io.dispatches).toHaveLength(1)
    expect(crlAlarms().map(alarm => alarm.args.p_company_id)).toEqual([message.company_id])
    expect(io.authorityReads).toContainEqual({ companyId: other.company_id, receiverEdielId: '22222', environment: 'production' })
  })

  it.each(['omvalt', 'borttaget', 'nytt', 'rutt'] as const)('C01 håller krypterad affär vid ändrat mottagarset (%s)', async change => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a'), leaf(21, 'b')]
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    io.enter = () => {
      if (change === 'rutt') io.route = { ...io.route!, receiver_certificate_id: uid(99) }
      if (change === 'omvalt') io.recipients = [leaf(20, 'a'), leaf(21, 'c')]
      if (change === 'borttaget') io.recipients.pop()
      if (change === 'nytt') io.recipients.push(leaf(22, 'c'))
    }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toMatchObject({
      disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_SET_HELD' },
    })
    expect(io.dispatches).toHaveLength(0)
    expect(crlAlarms()).toHaveLength(0)
  })

  it.each(['to', 'envelopeFrom', 'raw'])('C01 stoppar ändrad %s vid överlämning av krypterad affär', async key => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    io.enter = input => { input[key] = key === 'raw' ? Buffer.from('changed') : 'other@example.invalid' }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toMatchObject({
      disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_SET_HELD' },
    })
    expect(io.dispatches).toHaveLength(0)
  })

  it.each(['id', 'receiver', 'family'] as const)('R28 håller ändrad meddelandeidentitet under journalföringen (%s)', async change => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    io.enter = () => {
      if (change === 'id') message.id = uid(99)
      if (change === 'receiver') message.receiver_ediel_id = '33333'
      if (change === 'family') message.message_family = 'CONTRL'
    }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toMatchObject({
      disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_SET_HELD' },
    })
    expect(io.dispatches).toHaveLength(0)
  })

  it.each(['crl', 'version', 'registration', 'recipient', 'company', 'expired'] as const)(
    'C05 håller affären om den sista källan avviker från certifikatverifieringen (%s)', async change => {
      const message = configure('UTILTS', 'smime', uid(20))
      io.recipients = [leaf(20, 'a')]
      io.authority = authority([crlPem])
      atTime(beforeLimit())
      io.enter = () => {
        io.onTrustRead = () => {
          if (change === 'crl') io.authority!.crls = [laterPem]
          if (change === 'version') io.authority!.registerVersion = 'revised'
          if (change === 'registration') io.authority!.registrationId = uid(99)
          if (change === 'recipient') io.authority!.recipientFingerprints = ['c'.repeat(64)]
          if (change === 'company') io.authority!.companyId = uid(99)
          if (change === 'expired') io.authority!.validTo = beforeLimit().toISOString()
        }
      }
      await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toMatchObject({
        disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' },
      })
      expect(io.dispatches).toHaveLength(0)
    },
  )

  it('sänder krypterad E73 när spärrlistan löper ut under sista AV07-kontrollen, och loggar det en gång', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(new Date(nextUpdate.getTime() - 1000))
    const expire = vi.fn(() => { vi.setSystemTime(nextUpdate) })
    io.enter = () => { io.onAgreementRead = expire }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(expire).toHaveBeenCalledOnce()
    expect(io.dispatches).toHaveLength(1)
    expect(previousEvents()).toHaveLength(1)
    expect(crlAlarms()).toEqual([])
  })

  it.each(['PRODAT', 'UTILTS'] as const)('TR.14 %s sänds till de giltiga certifikaten när ruttens eget har gått ut, och det loggas', async family => {
    configure(family, 'smime', uid(20))
    io.recipients = [leaf(21, 'b'), leaf(22, 'c')]; io.skipped = [{ id: uid(20), fingerprintSha256: 'a'.repeat(64), reason: 'expired' }]
    io.authority = authority([crlPem]); atTime(beforeLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(io.dispatches).toHaveLength(1)
    expect(io.events.filter(event => (event.payload as Record<string, unknown> | undefined)?.recipientCertificateResult === 'recipient_certificates_skipped')).toHaveLength(1)
  })

  it('TR.14 ett certifikat i utgåvan som varken används eller är överhoppat stoppar sändningen', async () => {
    configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]; io.skipped = [{ id: uid(21), fingerprintSha256: 'b'.repeat(64), reason: 'expired' }]
    io.authority = { ...authority([crlPem]), recipientFingerprints: ['a', 'b', 'c'].map(hex => hex.repeat(64)) }; atTime(beforeLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toMatchObject({ disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } })
    expect(io.dispatches).toEqual([])
  })

  it('R26 prövar listan och utgåvans tid igen efter sista asynkrona kontrollen utan en ny källäsning', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = { ...authority([crlPem]), validTo: new Date(nextUpdate.getTime() + 5000).toISOString() }
    atTime(new Date(nextUpdate.getTime() - 1))
    const result = await assertCrlAllowsEncryptedSend({
      message, actorUserId: actor, receiverEdielId: '22222',
      verifiedRecipients: [{
        verified: true, registrationId: uid(30), registerVersion: 'first', leafFingerprint: 'a'.repeat(64),
        crlSha256: [createHash('sha256').update(crlPem).digest('hex')], chainFingerprints: [], verifiedAt: new Date().toISOString(),
      }],
    })
    expect(result?.assertStillCurrent).toBeTypeOf('function')
    vi.setSystemTime(nextUpdate)
    await result!.assertStillCurrent!(); await result!.assertStillCurrent!()
    expect(previousEvents()).toHaveLength(1)
    // En klocka som har gått tillbaka före listans början styrker ingenting.
    vi.setSystemTime(new Date(thisUpdate.getTime() - 1))
    await expect(result!.assertStillCurrent!()).rejects.toThrow('crl_missing_encrypted_send_stopped')
    vi.setSystemTime(new Date(nextUpdate.getTime() + 5000))
    await expect(result!.assertStillCurrent!()).rejects.toMatchObject({ disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_TRUST_HELD' } })
    expect(io.authorityReads).toHaveLength(1)
    expect(crlAlarms()).toHaveLength(1)
  })

  it('bevarar certifikatkontrollens stopporsak när spärrlistan fortfarande är aktuell', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    io.enter = () => { io.recipients = [] }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toThrow('UNIT_RECIPIENT_RESOLUTION_REACHED')
    expect(crlAlarms()).toHaveLength(0)
    expect(io.dispatches).toHaveLength(0)
  })

  it('C01 tillåter oförändrat mottagarset i annan ordning och en enda sändning', async () => {
    const message = configure('UTILTS', 'smime', uid(20))
    io.recipients = [leaf(20, 'a'), leaf(21, 'b')]
    io.authority = authority([crlPem])
    atTime(beforeLimit())
    io.enter = () => { io.recipients.reverse() }
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).resolves.toMatchObject({ delivery: 'new_acceptance' })
    expect(io.order.filter(x => x === 'recipient-resolution')).toHaveLength(2)
    expect(io.dispatches).toHaveLength(1)
    expect(crlAlarms()).toHaveLength(0)
  })

  it('exakt på tidsgränsen räknas listan som föregående; en sekund före är den aktuell', async () => {
    const message = configure('UTILTS', 'smime', uid(20)); io.authority = authority([crlPem])
    const gate = () => assertCrlAllowsEncryptedSend({ message, receiverEdielId: '22222', actorUserId: actor })
    atTime(nextUpdate)
    expect(await gate()).toEqual({ action: 'encrypt', previousCrl: true })
    atTime(new Date(nextUpdate.getTime() - 1000))
    expect(await gate()).toEqual({ action: 'encrypt' })
  })

  it('en utgåva utan läsbar CRL stoppar krypterad sändning som saknad CRL', async () => {
    configure('UTILTS', 'smime', uid(20)); io.authority = authority([]); atTime(beforeLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('crl_missing_encrypted_send_stopped')
    expect(crlAlarms()[0].args.p_details).toMatchObject({ code: 'crl_missing_encrypted_send_stopped', crlNextUpdate: null })
    expect(io.dispatches).toEqual([])
  })

  it('stoppet gäller även när larmet inte kan sparas', async () => {
    configure('UTILTS', 'smime', uid(20)); io.authority = authority([]); atTime(afterLimit())
    io.rpcError = 'gridex_raise_ediel_drift_alarm_v1'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('crl_missing_encrypted_send_stopped')
    expect(io.dispatches).toEqual([]); warn.mockRestore()
  })

  it('aktuell CRL släpper affärsmeddelandet vidare till mottagarcertifikatets kontroll utan larm', async () => {
    configure('PRODAT', 'smime', uid(20)); io.authority = authority([crlPem]); atTime(beforeLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('UNIT_RECIPIENT_RESOLUTION_REACHED')
    expect(crlAlarms()).toEqual([])
  })

  it('utan förtroendeutgåva avgör den befintliga förtroendespärren, inte CRL-grinden', async () => {
    configure('UTILTS', 'smime', uid(20)); io.authority = null; atTime(afterLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('UNIT_RECIPIENT_RESOLUTION_REACHED')
    expect(io.authorityReads).toHaveLength(1)
    expect(crlAlarms()).toEqual([])
  })

  it('en kvittens på avtalad TLS-route sänds utan S/MIME efter tidsgränsen och läser aldrig CRL', async () => {
    const message = configure('CONTRL', 'none'); io.authority = authority([crlPem]); atTime(afterLimit())
    const delivered = await sendEdielMessageViaSmtp(message, { actorUserId: actor })
    expect(delivered).toMatchObject({ accepted: ['recipient@example.invalid'], rejected: [], delivery: 'new_acceptance' })
    expect(io.dispatches).toHaveLength(1)
    expect(io.dispatches[0]).toMatchObject({ mimeMode: 'ediel-singlepart-base64', transportException: null })
    expect(io.authorityReads).toEqual([])
    expect(crlAlarms()).toEqual([])
  })

  it.each(['oförändrat','omvalt','rutt'] as const)('CONTRL kontrollerar mottagare efter paketering (%s)', async change => {
    const message = configure('CONTRL', 'smime', uid(20))
    io.recipients = [leaf(20, 'a')]
    io.authority = authority([crlPem])
    atTime(afterLimit())
    io.enter = () => {
      if (change === 'rutt') io.route = { ...io.route!, receiver_certificate_id: uid(99) }
      if (change === 'omvalt') io.recipients = [leaf(20, 'b')]
    }
    const result = sendEdielMessageViaSmtp(message, { actorUserId: actor })
    if (change === 'oförändrat') await result
    else await expect(result).rejects.toMatchObject({ disposition: { code: 'EDIEL_RECIPIENT_CERTIFICATE_SET_HELD' } })
    expect(io.dispatches).toHaveLength(change === 'oförändrat' ? 1 : 0)
    expect(io.authorityReads).toEqual([])
  })

  it('en kvittens stoppas inte av CRL-grinden på en S/MIME-route och nedgraderas inte till klartext', async () => {
    configure('CONTRL', 'smime', uid(20)); io.authority = authority([crlPem]); atTime(afterLimit())
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('UNIT_RECIPIENT_RESOLUTION_REACHED')
    expect(io.authorityReads).toEqual([]); expect(io.dispatches).toEqual([])
  })

  it('grinden själv: kvittens ger tls_acknowledgement utan läsning, okänd mottagare lämnas till befintliga spärrar', async () => {
    const base = { id: uid(1), company_id: uid(2), environment: 'production' }
    io.authority = authority([crlPem])
    expect(await assertCrlAllowsEncryptedSend({ message: { ...base, message_family: 'UTILTS', message_code: 'ERR' }, receiverEdielId: '22222', actorUserId: actor, now: afterLimit() })).toEqual({ action: 'tls_acknowledgement' })
    expect(await assertCrlAllowsEncryptedSend({ message: { ...base, message_family: 'PRODAT', message_code: 'Z03' }, receiverEdielId: null, actorUserId: actor, now: afterLimit() })).toBeNull()
    expect(io.authorityReads).toEqual([])
    expect(await assertCrlAllowsEncryptedSend({ message: { ...base, message_family: 'PRODAT', message_code: 'Z03' }, receiverEdielId: '22222', actorUserId: actor, now: beforeLimit() })).toEqual({ action: 'encrypt' })
  })
})

describe('klartextvägen genom sendEdielMessageViaSmtp (G2-TLS-KLARTEXT)', () => {
  beforeEach(() => { io.realRouteSecurity = true; io.directory = 'not_found' })

  // r4456: TR.12. Transporten frågar katalogen själv, också när meddelandet inte kom genom utkorgen.
  it.each([
    ['katalogen svarar inte', 'failed', [], 'receiver_certificate_directory_unavailable'],
    ['mottagarens enda certifikat är spärrat', 'not_found', [{ id: uid(21), status: 'revoked' }], 'receiver_certificate_status_revoked'],
  ] as const)('%s: sändningen hålls med egen orsak, utan klartextlarm', async (_name, directory, certificates, reason) => {
    configure('PRODAT', 'smime'); io.directory = directory; io.certificates = [...certificates]
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow(reason)
    expect(rpc('gridex_ediel_plaintext_alarm_record_v1')).toEqual([]); expect(io.dispatches).toEqual([])
  })
  it('katalogen frågas före larmet, och aldrig när rutten saknar verifierad TLS', async () => {
    configure('PRODAT', 'smime'); await sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })
    const asked = io.order.indexOf('rpc:gridex_ediel_directory_search_claim_v1')
    expect(asked).toBeGreaterThan(-1); expect(asked).toBeLessThan(io.order.indexOf('rpc:gridex_ediel_plaintext_alarm_record_v1'))
    io.rpcCalls.length = 0; configure('PRODAT', 'smime'); io.route!.tls_required = false as never
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('transport_exception_current_verified_tls_route_required')
    expect(rpc('gridex_ediel_directory_search_claim_v1')).toEqual([])
  })

  it('saknat mottagarcertifikat: PRODAT sänds i klartext över verifierad TLS-route, med larm före sändningen', async () => {
    const message = configure('PRODAT', 'smime'), before = structuredClone(message)
    const delivered = await sendEdielMessageViaSmtp(message, { actorUserId: actor })
    expect(delivered).toMatchObject({ accepted: ['recipient@example.invalid'], rejected: [], delivery: 'new_acceptance' })
    expect(rpc('gridex_ediel_plaintext_alarm_record_v1').map(call => call.args)).toEqual([
      { p_company_id: uid(2), p_environment: 'production', p_message_id: uid(1), p_receiver_ediel_id: '22222' }])
    expect(io.order.indexOf('rpc:gridex_ediel_plaintext_alarm_record_v1')).toBeLessThan(io.order.indexOf('dispatch'))
    expect(io.dispatches).toHaveLength(1)
    const { input, mimeMode, transportException } = io.dispatches[0]
    expect(mimeMode).toBe('ediel-singlepart-base64'); expect(transportException).toBeNull()
    const mime = (input.raw as Buffer).toString('latin1')
    expect(mime).not.toMatch(/pkcs7|smime/i)
    expect(mime.replace(/\r?\n/g, '')).toContain(Buffer.from(message.raw_payload!, 'latin1').toString('base64'))
    expect(io.events.at(-1)).toMatchObject({ eventType: 'sent', payload: { wasSmimeEncrypted: false, mimeMode: 'ediel-singlepart-base64' } })
    // Ingen krypterad sändning: CRL-grinden och mottagarcertifikatet berörs inte.
    expect(io.authorityReads).toEqual([]); expect(io.order).not.toContain('recipient-resolution')
    expect(message).toEqual(before)
  })

  it.each([[false, 'required_encrypted'], [null, 'required_encrypted'], [true, 'needs_verification']] as const)(
    'utan verifierad TLS-route (tls_required=%s, %s) sänds aldrig klartext och inget larm påstår det', async (tls, mode) => {
      configure('PRODAT', 'smime'); io.route!.tls_required = tls as never; io.route!.transport_security_mode = mode as never
      if (mode === 'needs_verification') io.route!.encryption_mode = 'smime' as never
      await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow('transport_exception_current_verified_tls_route_required')
      expect(rpc('gridex_ediel_plaintext_alarm_record_v1')).toEqual([]); expect(io.dispatches).toEqual([])
    })

  it('kan larmet inte sparas sänds ingenting', async () => {
    configure('PRODAT', 'smime'); io.rpcError = 'gridex_ediel_plaintext_alarm_record_v1'
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toBeTruthy()
    expect(io.dispatches).toEqual([])
  })

  it('okänd mottagare: aldrig klartext', async () => {
    const message = configure('PRODAT', 'smime')
    message.receiver_ediel_id = null; (io.route as unknown as Record<string, unknown>).receiver_ediel_id = null
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: actor })).rejects.toThrow()
    expect(rpc('gridex_ediel_plaintext_alarm_record_v1')).toEqual([]); expect(io.dispatches).toEqual([])
  })

  it('ett registrerat men inte routebundet mottagarcertifikat ger stopp, inte klartext', async () => {
    configure('PRODAT', 'smime'); io.certificates = [{ id: uid(21) }]
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow()
    expect(rpc('gridex_ediel_plaintext_alarm_record_v1')).toEqual([]); expect(io.dispatches).toEqual([])
  })

  it.each(['UTILTS', 'CONTRL'] as const)('%s utan mottagarcertifikat på en S/MIME-route går aldrig i klartext', async family => {
    configure(family, 'smime')
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: actor })).rejects.toThrow()
    expect(rpc('gridex_ediel_plaintext_alarm_record_v1')).toEqual([]); expect(io.dispatches).toEqual([])
  })
})
