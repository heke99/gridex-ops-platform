// ediel-rule: TR-09
// Bounded TR-09 / AT-TR-09 component regressions, not whole-contract or native proof.
// Owner decision 2026-12-07 (T 24.A r7 §3.1 s. 20): receipts (CONTRL, APERAK,
// UTILTS-ERR) are sent without S/MIME but always over TLS. PRODAT stays
// encrypted and UTILTS business messages keep S/MIME.
// Real config, preflight, transport policy, route checks and SMTP consumer run.
// Registry/certification/source qualification are declared unit preconditions;
// database reads are finite IO. No exception capability or delivery is invented.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase } from './helpers/supabaseMock'
import type { EdielMessageRow, EdielRouteProfileRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({
  message: null as EdielMessageRow | null,
  route: null as EdielRouteProfileRow | null,
  from: vi.fn(), rpc: vi.fn(), admission: vi.fn(), qualification: vi.fn(),
  provider: vi.fn(), mail: vi.fn(), effects: [] as string[],
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/db')>(),
  getEdielRouteProfileByCommunicationRouteId: async (id: string, scope: { companyId: string }) => {
    expect(id).toBe(io.message?.communication_route_id)
    expect(scope).toEqual({ companyId: io.message?.company_id })
    return io.route
  },
}))
vi.mock('@/lib/ediel/rulebook/sendGuards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/rulebook/sendGuards')>(),
  assertRegistryRulebookAllowsSend: io.admission,
}))
vi.mock('@/lib/ediel/scopedCapabilityReadiness', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/ediel/scopedCapabilityReadiness')>(),
  assertScopedEdielProductionCapability: io.qualification,
}))
vi.mock('@/lib/ediel/production/sendValidationSources', () => ({
  readFreshEdielSendValidationSources: async (message: EdielMessageRow, actor: string) => {
    expect(message).toEqual(io.message)
    expect(actor).toBe('00000000-0000-4000-8000-000000000003')
    // The original passes real syntax below. Correlated ACK/source authority
    // is deliberately outside this encryption-policy component regression.
    return { deathStatusContext: undefined, customerMasterdataContext: undefined,
      ackSourceQualification: undefined, prodatCommonHeaderRejectionEvidence: undefined }
  },
}))
vi.mock('@/lib/ediel/mailReadiness', () => ({ assertEdielSmtpReadiness: io.mail }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: io.provider }))

import { evaluateProductionTransportSecurity } from '@/lib/ediel/config'
import { validateEdielSendContext, assertEdielSendContextConsistency } from '@/lib/ediel/sendContextConsistency'
import { applyMessageFamilyEncryptionPolicy } from '@/lib/ediel/transport/index.part-1'
import { edielAckPlaintextOverTlsAllowed } from '@/lib/ediel/partyRegistry'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const nonProdat = ['UTILTS', 'APERAK', 'CONTRL', 'UTILTS_ERR'] as const
const receipts = ['CONTRL', 'APERAK', 'UTILTS_ERR'] as const
type Family = 'PRODAT' | typeof nonProdat[number]
const tlsRefusal = 'ediel_ack_plaintext_verified_tls_route_required'
const plaintextModes = ['ediel-singlepart-base64', 'ediel-singlepart-lines', 'ediel-singlepart-compact',
  'ediel-multipart-validation-base64', 'nodemailer-attachment'] as const
const refusal = 'transport_exception_actual_approved_plaintext_source_required'
const snapshot = { profileKey: 'unit-declared-source-profile', profileVersionId: uid(5),
  version: 'unit-declared-source-version', checksum: 'a'.repeat(64) }

function original(family: Family, environment: 'production' | 'test' = 'production'): EdielMessageRow {
  const specs = {
    PRODAT: { code: 'Z03', token: 'PRODAT:D:97A:UN:E2SE6A', application: '23-DDQ-PRODAT',
      body: ['BGM+Z03+DOC+9+NA', 'DTM+137:202609301200:203', 'DTM+ZZZ:1:805', 'NAD+FR+11111:160:SVK+++++++SE', 'NAD+DO+22222:160:SVK+++++++SE', 'LIN+1', 'DTM+92:202701150000:203', 'CCI++Z13', 'CAV+Z22'] },
    UTILTS: { code: 'E66', token: 'UTILTS:D:02B:UN:E5SE5A', application: '23-DDQ-E66-S',
      body: ['BGM+E66::260+DOC+9+AB', 'DTM+137:202609301200:203', 'NAD+MS+11111:SVK:260', 'NAD+MR+22222:SVK:260', 'IDE+24+OBJECT'] },
    APERAK: { code: 'APERAK', token: 'APERAK:D:96A:UN:E2SE6A', application: '23-DDQ-PRODAT',
      body: ['BGM+++27', 'DTM+137:202609301200:203', 'RFF+ACW:SOURCE', 'NAD+FR+11111:160:SVK', 'NAD+DO+22222:160:SVK', 'ERC+42::260'] },
    CONTRL: { code: 'CONTRL', token: 'CONTRL:2:2:UN:EDIEL2', application: '23-DDQ-PRODAT',
      body: ['UCI+SOURCE+22222:14+11111:14+7'] },
    UTILTS_ERR: { code: 'ERR', token: 'UTILTS:D:02B:UN:E5SE5A', application: '23-DDQ-E66-S',
      body: ['BGM+ERR::260+DOC+9+AB', 'DTM+137:202609301200:203', 'NAD+MS+11111:SVK:260', 'NAD+MR+22222:SVK:260',
        'IDE+24+OBJECT', 'STS+E01::260+41+E51::260', 'RFF+ERR:SOURCE'] },
  } satisfies Record<Family, { code: string; token: string; application: string; body: string[] }>
  const spec = specs[family]
  const raw = EdifactEnvelopeCodec.encode({ sender: '11111', receiver: '22222', senderQualifier: '14', receiverQualifier: '14',
    interchangeReference: `TR09${family}`, applicationReference: spec.application, environment,
    acknowledgementRequest: family !== 'CONTRL', createdAt: new Date('2026-09-30T12:00:00Z'),
    messages: [{ messageReference: 'M1', messageTypeToken: spec.token, businessSegments: spec.body }] })
  const message = { id: uid(1), company_id: uid(2), direction: 'outbound',
    ...(family === 'PRODAT' ? {customer_id:uid(41),site_id:uid(42),metering_point_id:uid(43),grid_owner_id:uid(46),switch_request_id:uid(45),source_operation_id:uid(45)} : {}), environment, status: 'queued',
    communication_route_id: uid(4), message_standard: 'edifact', message_family: family, message_code: spec.code,
    message_version: family === 'UTILTS' || family === 'UTILTS_ERR' ? 'E5SE5A' : family === 'CONTRL' ? 'EDIEL2' : 'E2SE6A',
    raw_payload: raw, parsed_payload: {}, receiver_email: 'recipient@example.invalid', sender_email: 'sender@example.invalid',
    sender_ediel_id: '11111', receiver_ediel_id: '22222', application_reference: spec.application,
    interchange_reference: `TR09${family}`, test_flag: environment === 'test' ? 1 : 0,
    ack_outcome: family === 'APERAK' ? 'negative' : null } as EdielMessageRow
  expect(EdifactEnvelopeCodec.decode(raw).environment).toBe(environment)
  const syntax = validateEdifactSyntax({ ...message, status: 'received' })
  expect(syntax.ok, JSON.stringify(syntax.issues)).toBe(true)
  return message
}

function configure(family: Family, mode: 'none' | 'smime', environment: 'production' | 'test' = 'production') {
  io.message = original(family, environment)
  io.route = { id: uid(6), company_id: uid(2), communication_route_id: uid(4), environment,
    message_family: family, business_code: io.message.message_code, encryption_mode: mode,
    transport_security_mode: mode === 'smime' ? 'required_encrypted' : 'unencrypted',
    certificate_id: null, receiver_certificate_id: null, tls_required: true,
    allow_unencrypted_production: true, allow_unencrypted_production_reason: 'Synthetic operator request only',
    allow_unencrypted_production_expires_at: '2099-01-01T00:00:00Z',
    metadata: {} } as unknown as EdielRouteProfileRow
  return io.message
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date('2026-09-30T12:00:00Z'))
  io.effects = []
  io.mail.mockImplementation(() => { io.effects.push('mail'); throw Error('UNIT_MAIL_BOUNDARY_REACHED') })
  io.provider.mockImplementation(() => { io.effects.push('smtp'); throw Error('UNEXPECTED_PROVIDER_ENTRY') })
  io.qualification.mockImplementation(async (message: EdielMessageRow) => { expect(message).toEqual(io.message) })
  io.admission.mockImplementation(async (message: EdielMessageRow) => {
    expect(message).toEqual(io.message)
    return { ok: true, issues: [], rulePackSnapshot: snapshot, canonicalPolicy: null,
      technicalSyntaxAckEvidence: message.message_family === 'CONTRL' ? {
        kind: 'technical_syntax_ack', version: 1, companyId: uid(2), environment: message.environment,
        sourceMessageId: uid(7), sourceHash: 'b'.repeat(64), observedAt: '2026-09-30T11:59:00Z',
        syntaxAssessmentId: uid(8), syntaxDecision: 'accepted', transportActorId: uid(3), transportEdielId: '11111',
        originalUNB: { sender: ['22222', '14'], receiver: ['11111', '14'], interchangeReference: 'SOURCE',
          uciReference: 'SOURCE', applicationReference: '23-DDQ-PRODAT', testIndicator: message.environment === 'test' ? '1' : '' },
      } : null }
  })
  io.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'gridex_ediel_accepted_transport_projection_v1') {
      expect(args).toEqual({ p_company_id: uid(2), p_environment: io.message?.environment,
        p_actor_user_id: uid(3), p_message_id: uid(1) })
      return { data: null, error: null }
    }
    if (name === 'gridex_ediel_negative_fixture_read_v1') return { data: null, error: null }
    if (name === 'ediel_capture_source_rule_pack_basis_v1') {
      expect(args).toEqual({ p_company_id: uid(2), p_message_id: uid(1) })
      return { data: { rulePackId: uid(9), messageProfileId: uid(5), profileKey: snapshot.profileKey,
        version: snapshot.version, sourceHash: snapshot.checksum, snapshot }, error: null }
    }
    if (name === 'ediel_reserve_wire_reference_namespace_v1') {
      expect(args).toEqual({ p_company_id: uid(2), p_message_id: uid(1) })
      return { data: null, error: null }
    }
    // OPS-04 activation probe (read-only): these routes carry no controlled-live binding.
    if (name === 'gridex_ediel_ops04_controlled_flow_probe_v1') {
      expect(args).toMatchObject({ p_company_id: uid(2), p_environment: io.message?.environment, p_message_id: uid(1) })
      return { data: { companyId: uid(2), environment: io.message?.environment, messageId: uid(1), controlled: false }, error: null }
    }
    io.effects.push(`rpc:${name}`)
    throw Error(`UNDECLARED_RPC:${name}`)
  })
  // Let the real sender check resolve the production profile and legal identity.
  const scope = { company_id: uid(2), environment: 'production', valid_from: '2026-01-01', valid_to: null }
  const actorTables = {
    ediel_actor_settings: [{ ...scope, id: uid(60), is_active: true, actor_role: 'supplier', ediel_id: '11111', actor_ediel_id: '11111' }],
    tenant_ediel_profiles: [{ ...scope, id: uid(61), is_enabled: true, market: 'electricity' }],
    tenant_actor_identifiers: [{ ...scope, id: uid(62), actor_id: uid(63), identifier_type: 'EdielId', identifier_value: '11111' }],
    tenant_actor_roles: [{ ...scope, id: uid(64), actor_id: uid(63), role_code: 'electricity_supplier' }],
    tenant_counterparty_relations: [],
  }
  const registry = createFakeSupabase({ tables: actorTables })
  io.from.mockImplementation((table: string) => {
    if (Object.hasOwn(actorTables, table)) {
      const query = registry.client.from(table)
      return { select: query.select.bind(query) }
    }
    const filters: Array<[string, unknown]> = []
    const rows = () => {
      if (table === 'ediel_messages') return io.message ? [io.message] : []
      if (['customers', 'customer_contracts', 'supplier_switch_requests'].includes(table)) {
        expect(filters).toContainEqual(['company_id', uid(2)])
      }
      const scope = {company_id:uid(2), customer_id:uid(41), site_id:uid(42), metering_point_id:uid(43), requested_start_date:'2027-01-15'}
      if (table === 'customers') return [{company_id:uid(2),id:uid(41),customer_type:'private'}]
      if (table === 'customer_contracts') return [{...scope,id:uid(44),signed_at:'2026-09-01T00:00:00Z',status:'signed',requested_start_mode:'specific_date'}]
      if (table === 'supplier_switch_requests') return [{...scope,id:uid(45),grid_owner_id:uid(46),customer_contract_id:uid(44),status:'queued',lifecycle_blocked:false,outbound_z03_message_id:uid(1),request_type:'switch',prodat_variant:'L',prodat_reason:'Z22'}]
      if (table === 'ediel_route_profiles') return io.route ? [io.route] : []
      if (['ediel_test_run_messages', 'ediel_counterparties'].includes(table)) return []
      throw Error(`UNDECLARED_TABLE:${table}`)
    }
    const result = () => ({ data: rows().filter(row => filters.every(([key, value]) => Reflect.get(row, key) === value)), error: null })
    const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q },
      order: () => q, limit: () => q, or: () => q,
      maybeSingle: async () => ({ ...result(), data: result().data[0] ?? null }),
      insert: () => { io.effects.push(`insert:${table}`); throw Error('UNEXPECTED_DATABASE_WRITE') },
      update: () => { io.effects.push(`update:${table}`); throw Error('UNEXPECTED_DATABASE_WRITE') },
      then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve) }
    return q
  })
})
afterEach(() => vi.useRealTimers())

function runtimeFor(family: Family, tlsRequired: boolean | null) {
  return { environment: 'production' as const, message_standard: 'edifact' as const, message_family: family, encryption_mode: 'none' as const,
    transport_security_mode: 'unencrypted' as const, certificate_id: null, tls_required: tlsRequired, allow_unencrypted_production: true,
    allow_unencrypted_production_reason: 'Synthetic operator request only', allow_unencrypted_production_expires_at: '2099-01-01T00:00:00Z' }
}
const withoutTls = receipts.flatMap(family => [false, null].map(tls => ({ family, tls })))

describe('production family policy through real public consumers', () => {
  it('UTILTS business plaintext stays rejected by config without activating legacy reason/expiry flags', () => {
    const result = evaluateProductionTransportSecurity({ runtime: runtimeFor('UTILTS', true) })
    expect(result.overrideActive).toBe(false)
    expect(result.ok).toBe(false)
    expect(result.issues.map(issue => issue.key)).toContain('production_smime_required')
  })

  it.each(receipts)('config admits production %s plaintext over a TLS route (TR-09)', family => {
    const result = evaluateProductionTransportSecurity({ runtime: runtimeFor(family, true) })
    expect(result.overrideActive).toBe(false)
    expect(result.ok).toBe(true)
    expect(result.issues).toEqual([])
  })

  it.each(withoutTls)('config rejects production $family plaintext when TLS is $tls', ({ family, tls }) => {
    const result = evaluateProductionTransportSecurity({ runtime: runtimeFor(family, tls) })
    expect(result.ok).toBe(false)
    expect(result.issues.map(issue => issue.key)).toEqual(['production_ack_tls_required'])
  })

  it('retains the PRODAT config refusal diagnostic and rejects its legacy plaintext request over TLS', () => {
    const result = evaluateProductionTransportSecurity({ runtime: runtimeFor('PRODAT', true) })
    expect(result.ok).toBe(false)
    expect(result.overrideActive).toBe(false)
    expect(result.issues.map(issue => issue.key)).toContain('production_prodat_smime_required')
  })

  it('preflight refuses production UTILTS business default plaintext despite the legacy flag', async () => {
    const message = configure('UTILTS', 'none')
    const before = structuredClone(message)
    const result = await validateEdielSendContext({ message })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toContain('production_requires_smime')
    expect(message).toEqual(before)
    expect(io.effects).toEqual([])
  })

  it.each(receipts)('preflight admits production %s plaintext over a TLS route (TR-09)', async family => {
    const message = configure(family, 'none')
    const before = structuredClone(message)
    const result = await validateEdielSendContext({ message })
    expect(result.blockingIssues).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.resolvedEncryptionMode).toBe('none')
    expect(result.resolvedSmtpMimeMode).toBe('ediel-singlepart-base64')
    expect(message).toEqual(before)
    expect(io.effects).toEqual([])
  })

  it.each(withoutTls)('preflight refuses production $family plaintext on a route whose TLS is $tls', async ({ family, tls }) => {
    const message = configure(family, 'none')
    io.route!.tls_required = tls
    const result = await validateEdielSendContext({ message })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toEqual(['production_ack_plaintext_requires_tls'])
    expect(io.effects).toEqual([])
  })

  it('retains the existing PRODAT preflight refusal diagnostic', async () => {
    const message = configure('PRODAT', 'none')
    io.route!.allow_unencrypted_production = false
    const result = await validateEdielSendContext({ message })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toContain('production_prodat_requires_smime')
    expect(io.effects).toEqual([])
  })

  it('PRODAT preflight cannot use the legacy route flag or TLS as production plaintext authority', async () => {
    const message = configure('PRODAT', 'none')
    expect((await validateEdielSendContext({ message })).ok).toBe(false)
    expect(io.effects).toEqual([])
  })

  it.each(nonProdat)('preflight preserves production %s S/MIME without a bilateral opt-in', async family => {
    const message = configure(family, 'smime')
    const result = await validateEdielSendContext({ message })
    expect(result.ok).toBe(true)
    expect(result.resolvedEncryptionMode).toBe('smime')
    expect(result.resolvedSmtpMimeMode).toBe('ediel-smime-enveloped')
    expect(io.effects).toEqual([])
  })

  it('preflight rejects a production UTILTS business plaintext MIME override on an S/MIME route', async () => {
    const message = configure('UTILTS', 'smime')
    // The supported materialized 'encrypted' policy keeps the old exact
    // 'required_encrypted' mismatch check from masking this independent gap.
    io.route!.transport_security_mode = 'encrypted'
    io.route!.metadata = { bilateralSmimeException: true }
    const result = await validateEdielSendContext({ message, smtpMimeModeOverride: 'ediel-singlepart-base64' })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toContain('production_requires_smime')
    expect(io.effects).toEqual([])
  })

  it.each(receipts)('preflight keeps the agreed optional S/MIME profile for a production %s plaintext MIME override', async family => {
    const message = configure(family, 'smime')
    io.route!.transport_security_mode = 'encrypted'
    const result = await validateEdielSendContext({ message, smtpMimeModeOverride: 'ediel-singlepart-base64' })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toEqual(['production_ack_plaintext_requires_tls'])
    expect(io.effects).toEqual([])
  })

  it.each(receipts)('preflight refuses production %s plaintext on a TLS route that still needs verification', async family => {
    const message = configure(family, 'none')
    io.route!.transport_security_mode = 'needs_verification'
    const result = await validateEdielSendContext({ message })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toEqual(['transport_security_needs_verification', 'production_ack_plaintext_requires_tls'])
    expect(io.effects).toEqual([])
  })

  it.each(receipts)('preflight still honours a route that requires S/MIME for production %s', async family => {
    const message = configure(family, 'smime')
    const result = await validateEdielSendContext({ message, smtpMimeModeOverride: 'ediel-singlepart-base64' })
    expect(result.ok).toBe(false)
    expect(result.blockingIssues.map(issue => issue.code)).toEqual(['required_encrypted_route_mismatch', 'production_ack_plaintext_requires_tls'])
    expect(io.effects).toEqual([])
  })

  it('the public enforcing preflight throws and records its refusal before any provider entry', async () => {
    const message = configure('UTILTS', 'none')
    await expect(assertEdielSendContextConsistency({ message, actorUserId: uid(3) })).rejects.toThrow(/production.*S\/MIME|S\/MIME.*production/i)
    // The audit sink is intentionally unavailable. Its attempted write cannot
    // erase the real preflight refusal or authorize SMTP.
    expect(io.effects).toEqual(['insert:ediel_message_events'])
    expect(io.provider).not.toHaveBeenCalled()
  })

  it('the actual production UTILTS business sender holds default plaintext before mail, writes, attempt or SMTP', async () => {
    const message = configure('UTILTS', 'none'), before = structuredClone(message)
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3) })).rejects.toThrow(refusal)
    expect(io.effects).toEqual([])
    expect(message).toEqual(before)
  })

  it('blocks an E73 request without agreement evidence before mail or provider effects', async () => {
    const message = configure('UTILTS', 'none')
    message.message_code = 'E73'
    message.raw_payload = message.raw_payload!.replace('BGM+E66::260+DOC+9+AB', 'BGM+E73::260+DOC+9')
    expect(message.raw_payload).toContain('BGM+E73::260')
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3) })).rejects.toThrow('utilts_e73_agreement_required')
    expect(io.effects).toEqual([])
    expect(io.provider).not.toHaveBeenCalled()
  })

  it.each(receipts)('the actual production %s sender passes every encryption hold over TLS and reaches the mail boundary', async family => {
    const message = configure(family, 'none'), before = structuredClone(message)
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3) })).rejects.toThrow('UNIT_MAIL_BOUNDARY_REACHED')
    expect(io.effects).toEqual(['mail'])
    expect(io.provider).not.toHaveBeenCalled()
    expect(message).toEqual(before)
  })

  it.each(withoutTls)('the actual production $family sender never sends plaintext when TLS is $tls', async ({ family, tls }) => {
    const message = configure(family, 'none'), before = structuredClone(message)
    io.route!.tls_required = tls
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3) })).rejects.toThrow(tlsRefusal)
    expect(io.effects).toEqual([])
    expect(message).toEqual(before)
  })

  it.each(receipts)('the actual production %s sender keeps an agreed optional S/MIME profile for a plaintext override', async family => {
    const message = configure(family, 'smime')
    io.route!.transport_security_mode = 'encrypted'
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3), smtpMimeMode: 'ediel-singlepart-base64' })).rejects.toThrow(tlsRefusal)
    expect(io.effects).toEqual([])
  })

  it('the TS receipt predicate resolves route profiles exactly like the SQL stage', () => {
    // Same tuples as __tests__/ediel-tr09-current-stage-production.test.ts.
    const refused = [['required_encrypted', 'none'], ['required-encrypted', 'none'], ['encrypted', 'none'], ['smime', 'none'],
      ['needs_verification', 'none'], ['unknown', 'none'], [null, 'smime'], [null, 'encrypted'], [null, null], [null, 'pgp'], ['  ', 'smime']]
    const admitted = [['unencrypted', 'smime'], [' UNENCRYPTED ', null], ['none', null], ['plain', null], [null, 'none'],
      [null, 'unencrypted'], ['', 'plain']]
    for (const family of [...receipts, 'contrl', ' Aperak ', 'utilts_err']) {
      for (const [mode, encryption] of refused) {
        expect(edielAckPlaintextOverTlsAllowed({ messageFamily: family, tlsRequired: true, transportSecurityMode: mode, encryptionMode: encryption })).toBe(false)
      }
      for (const [mode, encryption] of admitted) {
        expect(edielAckPlaintextOverTlsAllowed({ messageFamily: family, tlsRequired: true, transportSecurityMode: mode, encryptionMode: encryption })).toBe(true)
        expect(edielAckPlaintextOverTlsAllowed({ messageFamily: family, tlsRequired: false, transportSecurityMode: mode, encryptionMode: encryption })).toBe(false)
      }
    }
    for (const family of ['PRODAT', 'UTILTS', 'MSCONS']) {
      expect(edielAckPlaintextOverTlsAllowed({ messageFamily: family, tlsRequired: true, transportSecurityMode: 'unencrypted', encryptionMode: 'none' })).toBe(false)
    }
  })

  it.each(receipts)('the actual production %s sender without a route profile cannot claim TLS', async family => {
    configure(family, 'none')
    io.route = null
    await expect(sendEdielMessageViaSmtp(io.message!, { actorUserId: uid(3) })).rejects.toThrow(tlsRefusal)
    expect(io.effects).toEqual([])
  })

  for (const mode of plaintextModes) {
    it(`the actual production UTILTS business sender refuses ${mode} on an S/MIME route`, async () => {
      const message = configure('UTILTS', 'smime'), before = structuredClone(message)
      await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3), smtpMimeMode: mode })).rejects.toThrow(refusal)
      expect(io.effects).toEqual([])
      expect(message).toEqual(before)
    })

    it.each(receipts)(`the actual production %s sender still honours a required S/MIME route for ${mode}`, async family => {
      const message = configure(family, 'smime'), before = structuredClone(message)
      await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3), smtpMimeMode: mode })).rejects.toThrow(tlsRefusal)
      expect(io.effects).toEqual([])
      expect(message).toEqual(before)
    })
  }

  it.each(nonProdat)('the actual production %s sender retains S/MIME and requires its receiver certificate', async family => {
    const message = configure(family, 'smime'), before = structuredClone(message)
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3) })).rejects.toThrow('certificate_missing')
    expect(io.effects).toEqual([])
    expect(message).toEqual(before)
  })

  it('the PRODAT production sender still refuses its legacy route plaintext switch over TLS', async () => {
    const message = configure('PRODAT', 'none')
    await expect(sendEdielMessageViaSmtp(message, { actorUserId: uid(3) })).rejects.toThrow(refusal)
    expect(io.effects).toEqual([])
  })

  it.each(nonProdat)('retains %s test-environment bilateral opt-in behavior and permits ordinary plaintext preflight', async family => {
    configure(family, 'smime', 'test')
    const args = { messageFamily: family, environment: 'test', requestedEncryptionMode: 'smime', routeProfile: io.route }
    expect(applyMessageFamilyEncryptionPolicy(args)).toBe('none')
    io.route!.metadata = { bilateralSmimeException: true }
    expect(applyMessageFamilyEncryptionPolicy(args)).toBe('smime')
    configure(family, 'none', 'test')
    expect((await validateEdielSendContext({ message: io.message! })).ok).toBe(true)
    expect(io.effects).toEqual([])
  })
})
