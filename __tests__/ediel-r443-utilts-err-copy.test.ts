import { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernelLegacy'
import { expect, it, vi } from 'vitest'
import { buildAperakDraft, buildContrlDraft, buildUtiltsErrDraft } from '@/lib/ediel/ack'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalAckGuide } from '@/lib/ediel/rulebook/ackGuidePolicy'
import { utiltsErrSourceCopyViolations } from '@/lib/ediel/utilts/errSourceCopy'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { edielDraftWire } from './helpers/edielDraftWire'
import { createHash } from 'node:crypto'
import { utiltsErrGatewayFixture } from './helpers/utiltsErrGatewayFixture'
import { utiltsNamedOwnerWitness } from './helpers/utiltsCanonicalOwnerIo'
import { OWNER, ownerId, ownerRows } from './helpers/sourceOwnerFixtures'
import { createFakeSupabase, type Row } from './helpers/supabaseMock'
import { resolveCanonicalActorContext } from '@/lib/ediel/core/actorRegistry'
import { getActiveEdielActorSettings } from '@/lib/ediel/config'
import { ACTOR_PROFILE_LIMIT } from '@/lib/ediel/core/marketRole'
import { readPeriodicReasonAuthority } from '@/lib/ediel/utilts/periodicReasonAuthority'
import { runUtiltsRuntimeForMessage } from '@/lib/ediel/utiltsEngine'
import { createAckIfMissing, createUtiltsRuntimeAcks } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import { createOutboxItem } from '@/lib/ediel/outbox/createOutboxItem'
import { evaluateEdielRouteContract } from '@/lib/ediel/outbox/routeContract'

vi.mock('@/lib/ediel/mailReadiness',()=>({assertEdielSmtpReadiness:()=>({from:'gridex@example.invalid',host:'smtp.example.invalid',port:587})}))

const ports = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: ports }))

// U pp66–68. Isolated copy probes, not a claim that every source segment
// is permitted for E66. The source and response have different IDE scopes.
const application = '23-DDQ-E66-T'
const policy = resolveCanonicalEdielPolicy({
  family: 'UTILTS_ERR',
  messageCode: 'ERR',
  direction: 'outbound',
  referenceDate: '2026-10-01',
  associationAssignedCode: 'E5SE5A',
  applicationReference: application,
})
function reply(own: string[], other: string[] = [], ref = 'OWN') {
  const raw = EdifactEnvelopeCodec.encode({
    sender: '91100',
    receiver: '21660',
    interchangeReference: 'I1',
    environment: 'test',
    applicationReference: application,
    acknowledgementRequest: true,
    messages: [
      {
        messageReference: 'M1',
        messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
        businessSegments: [
          'BGM+E66::260+DOC+9+AB',
          'DTM+137:202609301000:203',
          'DTM+735:?+0100:406',
          'MKS+23+E02::260',
          'NAD+MS+91100:SVK:260',
          'NAD+MR+21660:SVK:260',
          'NAD+DDQ',
          'IDE+24+OTHER',
          ...other,
          'IDE+24+' + ref,
          ...own,
          'SEQ++1',
          'QTY+136:500',
          ...other,
        ],
      },
    ],
  })
  const sourceMessage = {
    id: '20000000-0000-4000-8000-000000000001',
    company_id: '10000000-0000-4000-8000-000000000001',
    environment: 'test',
    direction: 'inbound',
    message_standard: 'edifact',
    message_family: 'UTILTS',
    message_code: 'E66',
    application_reference: application,
    raw_payload: raw,
    message_received_at: '2026-09-30T10:00:00Z',
    created_at: '2026-09-30T10:00:00Z',
  } as unknown as EdielMessageRow
  const response = edielDraftWire(
    buildUtiltsErrDraft({ sourceMessage, messageText: 'E51', relatedTransactionReference: ref }),
  )
  function check(rawPayload: string) {
    const wire = tokenizeEdifact(rawPayload)
    return validateCanonicalAckGuide({
      policy,
      rawPayload,
      rawSegments: wire.segments.map((s) => s.raw),
      una: wire.una,
      sourceRawPayload: raw,
    }).map((i) => ({ code: i.code, path: i.fieldPath }))
  }
  expect(check(response)).toEqual([])
  const segments = tokenizeEdifact(response).segments.map((s) => s.raw)
  return { raw, response, check, segments, sourceMessage }
}
const copies = [
  ['066-1-19', '209', 'LOC+172+POINT::9', 'LOC+172+OTHER::9'],
  ['066-1-20', '533', 'LOC+175+GROUP::9', 'LOC+175+OTHER::9'],
  ['066-1-21', '260a', 'LOC+239+AAA:SVK:260', 'LOC+239+BBB:SVK:260'],
  ['066-1-22', '260b', 'LOC+232+AAA:SVK:260', 'LOC+232+BBB:SVK:260'],
  ['067-1-03', '260c', 'LOC+233+AAA:SVK:260', 'LOC+233+BBB:SVK:260'],
  ['067-1-04', '262', 'NAD+DDK+21111:SVK:260', 'NAD+DDK+21112:SVK:260'],
  ['067-1-05', '510', 'NAD+DDQ+21111:SVK:260', 'NAD+DDQ+21112:SVK:260'],
  ['067-1-06', '524', 'NAD+BY+21111:SVK:260', 'NAD+BY+21112:SVK:260'],
  ['067-1-07', '525', 'NAD+SE+21111:SVK:260', 'NAD+SE+21112:SVK:260'],
  ['067-1-08', '526', 'NAD+EZ+21111:SVK:260', 'NAD+EZ+21112:SVK:260'],
  ['067-1-09', '511', 'PIA+1+Z04:PC:SVK:260', 'PIA+1+Z01:PC:SVK:260'],
  ['067-1-10', '245', 'DTM+324:202609290000202609300000:719', 'DTM+324:202609280000202609290000:719'],
  ['067-1-11', '223', 'STS+7++E88::260', 'STS+7++E23::260'],
]
it.for(copies.map(([key, field, own, other]) => ({ id: 'FK-U-F-' + key + '/ERR', field, own, other })))(
  '$id',
  ({ field, own, other }, { task }) => {
    const { response, raw, check, segments } = reply([own], [other])
    expect(segments.filter((s) => s === own || s === other)).toEqual([own])
    const changed = response.replace(own, other)
    expect(utiltsErrSourceCopyViolations(raw, changed)).toEqual([field])
    const errors = check(changed)
    expect(errors).toContainEqual({ code: 'ACK_UTILTS_ERR_ORIGINAL_COPY_MISMATCH', path: 'UTILTS/' + field })
    const off = reply([], [other])
    expect(off.segments).not.toContain(other)
    const inserted = off.response.replace('RFF+TN:OWN', other + "'RFF+TN:OWN")
    expect(utiltsErrSourceCopyViolations(off.raw, inserted)).toEqual([field])
    Object.assign(task.meta, { field, own, other, errors, off: true })
  },
)
const required = [
  ['066-1-18', '505', 'IDE+24+', 'IDE+24+', 'ACK_UTILTS_ERR_OWN_TRANSACTION_INVALID'],
  ['067-1-12', '528', 'STS+E01::260+41+E51::260', 'STS+E01::260++E51::260', 'ACK_UTILTS_ERR_NATIONAL_REASON_INVALID'],
  ['067-1-13', '531', 'STS+E01::260+41+E51::260', 'STS+E01::260+41+::260', 'ACK_UTILTS_ERR_NATIONAL_REASON_INVALID'],
  ['067-1-14', '503', 'RFF+E66:DOC', 'RFF+E31:DOC', 'ACK_UTILTS_ERR_ORIGINAL_DOCUMENT_MISMATCH'],
  ['068-1-03', '504', 'RFF+E66:DOC', 'RFF+E66:OTHER', 'ACK_UTILTS_ERR_ORIGINAL_DOCUMENT_MISMATCH'],
  ['068-1-04', '529', 'RFF+TN:OWN', 'RFF+TN:', 'ACK_UTILTS_ERR_ORIGINAL_TRANSACTION_INVALID'],
]
it.for(
  required.map(([key, field, expected, replacement, error]) => ({
    id: 'FK-U-F-' + key + '/ERR',
    field,
    expected,
    replacement,
    error,
  })),
)('$id', ({ field, expected, replacement, error }, { task }) => {
  const { response, segments, check } = reply(['LOC+172+POINT::9'])
  const matches = segments.filter((s) => (field === '505' ? s.startsWith(expected) : s === expected))
  expect(matches).toHaveLength(1)
  if (field === '505') {
    expect(matches[0]).toMatch(/^IDE\+24\+.+$/)
    expect(['IDE+24+OWN', 'IDE+24+OTHER']).not.toContain(matches[0])
  }
  const errors = check(response.replace(matches[0], replacement))
  expect(errors.map((i) => i.code)).toContain(error)
  Object.assign(task.meta, { field, expected, errors })
})
it('holds a repeated original IDE instead of selecting the first copy', () => {
  expect(() => reply(['LOC+172+POINT::9'], ['LOC+172+OTHER::9'], 'OTHER')).toThrow(/tvetydig|ambiguous/)
})

// U 25-A-5. One physical E66 transaction goes through the real ERR
// preparation, tenant lookup, kernel, queue and route recheck. The modeled
// storage ports prove neither native receipts nor external transmission.
const digest = (raw: string) => createHash('sha256').update(raw).digest('hex')
const errActor = ownerId(50)
const errReference = 'OWN-PERIOD'

type DgiScope = 'object_not_assigned' | 'object_period_not_assigned' | 'assignment_pending_approval' | 'unavailable' | 'otherTenant'

async function errGateway(agent: boolean, dgi?: DgiScope, originalMail = 'network@example.invalid', mode: 'ERR' | 'CONTRL' | 'APERAK' = 'ERR', scenario?: 'rejected' | 'subaddress' | 'guide_rejected') {
  const syntax = mode === 'CONTRL'
  const positive = mode === 'APERAK'
  const tenant = { company_id: OWNER.company, environment: 'test' as const }
  const mailbox = 'gridex@example.invalid', destination = 'network@example.invalid'
  const technical = agent ? '82150' : '54321'
  const app = dgi ? '23-DGI-E66-T' : application
  const original = utiltsErrGatewayFixture({
    company: OWNER.company, receiver: '54321', transactions: [{ reference: errReference, outcome: scenario === 'guide_rejected' ? scenario : dgi || positive ? 'accepted' : 'processability_rejected' }],
  })
  // Only interchange transport changes under delegation. NAD+MR remains legal.
  const source = {
    ...original, id: OWNER.source, receiver_ediel_id: technical, receiver_email: mailbox, mailbox,
    sender_email: originalMail, application_reference: app,
    raw_payload: original.raw_payload!.replace('+54321:ZZ+', '+' + technical + ':ZZ+')
      .replace(application, app).replace('NAD+DDQ', dgi ? 'NAD+DGI' : 'NAD+DDQ')
      .replace('STS+7++E88::260', dgi ? 'STS+7++E23::260' : 'STS+7++E88::260'),
  }
  if (scenario === 'rejected') source.raw_payload = source.raw_payload.replace(/UNT\+\d+\+1'/,"UNT+999+1'")
  if (scenario === 'subaddress') {
    source.raw_payload = source.raw_payload.replace('+91100:ZZ+' + technical + ':ZZ+', '+91100:ZZ:NET+' + technical + ':ZZ:OPS+')
    Object.assign(source,{sender_sub_address:'NET', receiver_sub_address:'OPS'})
  }
  const canonicalPolicy = resolveCanonicalEdielPolicy({
    family: 'UTILTS', messageCode: 'E66', direction: 'inbound', referenceDate: '2026-10-01',
    selectedGuideRevision: '25-A-5', applicationReference: app, mode: 'parse',
  })
  const witness = utiltsNamedOwnerWitness({ canonicalPolicy })
  const { rulePackId, messageProfileId, sourceHash, originalVersion: version, databaseProfileKey: profileKey } = witness
  Object.assign(source, {
    canonical_rule_pack_id: rulePackId, rule_profile_version_id: messageProfileId,
    rule_profile_key: profileKey, rule_profile_version: version, rule_pack_checksum: sourceHash,
  })
  const sourceRulePackEvidence = {
    rulePackId, messageProfileId, sourceHash, version, profileKey,
    snapshot: { ...witness.originalSnapshot, profileKey, profileVersionId: messageProfileId, version, checksum: sourceHash,
      rulePack: { ...witness.originalSnapshot.rulePack, family: 'UTILTS' } },
  }
  const routeId = ownerId(210), profileId = ownerId(211)
  const rows = ownerRows()
  rows.ediel_actor_settings = [{
    ...tenant, id: ownerId(212), actor_role: 'supplier', is_active: true, ediel_id: '54321', mailbox,
  }]
  if (agent || dgi) {
    // A second profile must not make either process ambiguous.
    rows.ediel_actor_settings.push({ ...rows.ediel_actor_settings[0], id: ownerId(220), actor_role: 'energy_service_company' })
    rows.tenant_actor_roles.push({ ...rows.tenant_actor_roles[0], id: ownerId(213), role_code: 'energy_service_company' })
  }
  if (agent) {
    rows.tenant_counterparty_relations = [{
      ...tenant, id: ownerId(214), relation_type: 'ediel_transport_agent', counterparty_actor_id: ownerId(215),
      valid_from: '2026-01-01', valid_to: null, edi_agreement_reference: 'SYNTHETIC',
      edi_agreement_signed_on: '2025-11-01', svk_approved_on: '2025-12-01',
      is_enabled: true, mandate_roles: [dgi ? 'energy_service_company' : 'electricity_supplier'],
    }]
    rows.platform_actor_identifiers = [{
      id: ownerId(216), actor_id: ownerId(215), identifier_type: 'EdielId', identifier_value: technical, is_verified: true,
    }]
  }
  rows.communication_routes = [{
    id: routeId, company_id: OWNER.company, route_scope: 'ediel_ack', environment_type: 'bilateral_test',
    target_email: destination, grid_owner_id: null, is_active: true, route_name: 'Synthetic network',
  }]
  const profile = {
    ...tenant, id: profileId, communication_route_id: routeId, is_active: true, is_enabled: true,
    message_family: 'UTILTS_ERR', business_code: 'ERR', application_reference: app,
    sender_ediel_id: technical, receiver_ediel_id: '91100', message_standard: 'edifact', payload_format: 'edifact',
    smtp_from: mailbox, smtp_to: destination, smtp_host:'smtp.example.invalid', smtp_port:587, mailbox,
  }
  rows.ediel_route_profiles = [profile]
  rows.ediel_route_runtime_v = [{ ...profile, route_profile_id: profileId, target_email: destination, communication_route_active: true }]
  // Resume after the separate technical ACK. Use the actual sender's
  // physical CONTRL bytes for protected replay, never a caller approval flag.
  const contrl = {
    ...tenant, id: ownerId(218), direction: 'outbound', message_standard: 'edifact', message_family: 'CONTRL',
    status: 'sent', related_message_id: source.id, raw_payload: edielDraftWire(buildContrlDraft({ sourceMessage: source })),
  }
  rows.ediel_messages = syntax ? [source] : [source, contrl]
  rows.ediel_outbox = []
  rows.ediel_message_events = []
  const db = createFakeSupabase({ tables: rows })
  ports.from.mockImplementation((table: string) => {
    if (!Object.hasOwn(rows, table)) throw Error('undeclared table ' + table)
    // The exported fake does not implement these PostgREST predicates.
    // Model only the filters used by this single-route, single-profile fixture.
    const query = db.client.from(table)
    return Object.assign(query, {
      single: () => query.maybeSingle(),
      not: (field: string, op: string, value: unknown) => {
        expect([field, op, value]).toEqual(['accepted_at', 'is', null])
        return query.in(field, rows[table].map(row => row[field]).filter(Boolean))
      },
      or: (expr: string) => {
        const clauses = expr.split(',').map(part => part.split('.'))
        const field = clauses[0][0]
        const values = clauses.map(([key, op, value]) => {
          if (key !== field || !['eq', 'is'].includes(op)) throw Error('unexpected filter ' + expr)
          return value === 'null' ? null : value === 'true' ? true : value
        })
        return query.in(field, values)
      },
    })
  })

  const result = (data: unknown) => ({ data: structuredClone(data), error: null })
  const sourcePayloadHash = digest(source.raw_payload)
  const stored: EdielMessageRow[] = []
  const finalizations: string[] = []
  ports.rpc.mockClear()
  ports.rpc.mockImplementation(async (name: string, args: Row) => {
    if (name === 'gridex_read_periodic_dgi_e66_reason_v1' && dgi) {
      expect(args).toEqual({ p_message_id: source.id, p_company_id: OWNER.company })
      if (dgi === 'unavailable') return result(null)
      // Only a scoped negative projection. Never grant a test assignment.
      return result({ version: 1, sourceMessageId: source.id, sourcePayloadHash, environment: tenant.environment,
        companyId: dgi === 'otherTenant' ? ownerId(999) : OWNER.company, status: 'held', expectedReasons: [],
        holdReason: 'ediel_periodic_reason_' + (dgi === 'otherTenant' ? 'object_not_assigned' : dgi) })
    }
    if (name === 'gridex_actor_has_company_permission') return result(
      args.p_actor_user_id === errActor && args.p_company_id === OWNER.company && args.p_permission === 'communication.write',
    )
    if (name === 'gridex_read_outbound_acks_for_source_v2') {
      expect([positive ? 'APERAK' : 'UTILTS_ERR', 'CONTRL']).toContain(args.p_ack_family)
      const originals = args.p_ack_family === 'CONTRL' && !syntax ? [contrl] : stored
      expect(args).toMatchObject({ p_source_message_id: source.id, p_actor_user_id: errActor, p_phase: 'prepare' })
      return result({ version: 2, executionActorUserId: errActor, executionPhase: 'prepare', sourceMessageId: source.id,
        sourcePayloadHash, companyId: OWNER.company, environment: 'test',
        originals: originals.map(message => ({ message, status: 'qualified', payloadHash: digest(String(message.raw_payload)) })) })
    }
    expect(args.p_company_id).toBe(OWNER.company)
    if (syntax && (name === 'ediel_require_technical_syntax_ack_basis_v2' || name === 'ediel_read_technical_syntax_ack_route_v1')) {
      expect(args.p_message_id ?? args.p_source_message_id).toBe(source.id)
      const parsed = tokenizeEdifact(source.raw_payload)
      const unb = parsed.segments.find(row => row.tag === 'UNB')!
      const sender = segmentComposite(unb,2,parsed.una), receiver = segmentComposite(unb,3,parsed.una)
      const base = {companyId:OWNER.company, environment:'test', sourceMessageId:source.id, sourceHash:sourcePayloadHash}
      if (name === 'ediel_require_technical_syntax_ack_basis_v2') {
        return result({...base, kind:'technical_syntax_ack', version:1, observedAt:source.message_received_at,
          syntaxAssessmentId:ownerId(225), syntaxDecision:scenario === 'rejected' ? 'rejected' : 'accepted', transportActorId:agent ? ownerId(215) : OWNER.actor,
          transportEdielId:receiver[0], originalUNB:{sender,receiver,interchangeReference:unb.elements[5],
            uciReference:unb.elements[5].slice(0,14), applicationReference:unb.elements[7]??'', testIndicator:unb.elements[11]??''}})
      }
      expect(args).toMatchObject({p_actor_user_id:errActor,p_smtp_from:mailbox,p_smtp_host:'smtp.example.invalid',p_smtp_port:587})
      return result({...base,kind:'technical_syntax_ack_route',route:rows.communication_routes[0],
        routeRuntime:rows.ediel_route_runtime_v[0], senderEdielId:receiver[0],senderQualifier:receiver[1],senderSubAddress:receiver[2] || null,
        receiverEdielId:sender[0],receiverQualifier:sender[1],receiverSubAddress:sender[2] || null,receiverMessageSubAddress:sender[2] || null,
        applicationReference:app,smtpHost:'smtp.example.invalid',smtpPort:587,senderEmail:mailbox,mailbox,
        receiverEmail:destination,routeKey:'synthetic-own-route',authorizesBusinessEffect:false})
    }
    if (positive && name === 'gridex_require_utilts_positive_ack_authority_v1') {
      expect(args).toEqual({p_company_id:OWNER.company,p_environment:'test',p_source_message_id:source.id,
        p_transaction_id:errReference,p_ack_message_id:null,p_ack_raw_payload:null})
      return result({authorityVersion:1, companyId:OWNER.company, environment:'test',
        sourceMessageId:source.id, transactionId:errReference, sourceRawHash:sourcePayloadHash,
        ackMessageId:null, ackRawHash:null})
    }
    if (name === 'ediel_read_source_rule_pack_basis_v1') {
      expect(args.p_message_id).toBe(source.id)
      return result({ version: 1, sourceMessage: source, sourceRulePackEvidence })
    }
    expect(args.p_source_message_id).toBe(source.id)
    if (name === 'ediel_require_source_bytes_available_v1') return result(null)
    if (name === 'gridex_finalize_utilts_transaction_ack_v1') {
      expect(args).toMatchObject({ p_environment: 'test', p_transaction_id: errReference, p_response_type: 'utilts_err' })
      expect(stored).toHaveLength(1)
      const id = stored[0].id
      expect(args.p_response_message_id).toBe(id)
      expect(rows.ediel_outbox).toMatchObject([{ ediel_message_id: id, status: 'queued' }])
      finalizations.push(id)
      return result({ status: finalizations.length === 1 ? 'finalized' : 'already_finalized', responseMessageId: id })
    }
    expect(args).toMatchObject({ p_actor_user_id: errActor, p_environment: 'test', p_ack_family: mode === 'ERR' ? 'UTILTS_ERR' : mode,
      p_sequence_field: syntax ? null : 'relatedTransactionReference', p_sequence_value: syntax ? null : errReference })
    if (name === 'ediel_read_outbound_ack_replay_v1' && !stored.length) return result(null)
    if (name !== 'ediel_create_outbound_ack_atomic_v1') throw Error('undeclared RPC ' + name)
    expect(args).toMatchObject({ p_source_payload_hash: sourcePayloadHash, p_outcome: mode !== 'ERR' && scenario !== 'rejected' && scenario !== 'guide_rejected' ? 'positive' : 'negative' })
    if (syntax) expect(args.p_common_smtp).toEqual({from:mailbox,host:'smtp.example.invalid',port:587})
    const draft = args.p_draft as Row
    expect(draft).toMatchObject({ senderEdielId: technical, receiverEdielId: '91100', senderEmail: mailbox,
      receiverEmail: destination, mailbox, communicationRouteId: routeId, routeProfileId: profileId, applicationReference: app })
    const ack = {
      ...tenant, id: ownerId(217), direction: 'outbound', status: 'draft', message_standard: 'edifact',
      message_family: args.p_ack_family, message_code: mode, ack_outcome: args.p_outcome,
      related_message_id: source.id, raw_payload: draft.rawPayload, parsed_payload: draft.parsedPayload,
      sender_ediel_id: draft.senderEdielId, receiver_ediel_id: draft.receiverEdielId,
      sender_sub_address:draft.senderSubAddress, receiver_sub_address:draft.receiverSubAddress,
      sender_email: draft.senderEmail, receiver_email: draft.receiverEmail, mailbox: draft.mailbox,
      communication_route_id: draft.communicationRouteId, route_profile_id: draft.routeProfileId,
      application_reference: draft.applicationReference,
    }
    stored.push(structuredClone(ack) as unknown as EdielMessageRow)
    rows.ediel_messages.push(ack)
    return result({ version: 1, sourceMessage: source, ackMessage: ack })
  })
  const periodicReasonAuthority = await readPeriodicReasonAuthority({ message: source, policy: canonicalPolicy })
  const runtime = runUtiltsRuntimeForMessage(source, { referenceDate: '2026-10-01', canonicalPolicy, periodicReasonAuthority })
  const submit = () => createUtiltsRuntimeAcks({
    actorUserId: errActor, sourceMessage: source, ackPlan: runtime.ackPlan,
    transactionDispositions: runtime.transactionDispositions,
  })
  return { rows, submit, runtime, stored, technical, profileId, source, contrl, finalizations }
}

async function expectErr(
  f: Awaited<ReturnType<typeof errGateway>>, role: 'DDQ' | 'DGI', code: 'E87' | 'E10' | 'E50',
) {
  expect(f.runtime.ackPlan).toMatchObject({ contrlOutcome: 'positive', shouldSendUtiltsErr: true })
  expect(f.runtime.ackPlan.utiltsErrDetails.map(issue => issue.code)).toEqual([code])
  expect(f.runtime.transactionDispositions).toMatchObject([{ transactionId: errReference, disposition: 'processability_rejected' }])
  const ids = await f.submit()
  const [ack] = f.stored
  expect(ids).toEqual([f.contrl.id, ack.id])
  const tokens = tokenizeEdifact(ack.raw_payload!).segments.map(token => token.raw)
  const header = tokens.find(segment => segment.startsWith('UNB+'))
  expect(header).toContain('+' + f.technical + ':ZZ+91100:ZZ+')
  expect(header).toContain('++23-' + role + '-E66-T+')
  expect(tokens.filter(segment => segment.startsWith('NAD+'))).toEqual([
    'NAD+MS+54321:SVK:260', 'NAD+MR+91100:SVK:260', 'NAD+' + role,
  ])
  expect(tokens.filter(segment => segment.startsWith('STS+'))).toEqual([
    role === 'DGI' ? 'STS+7++E23::260' : 'STS+7++E88::260', 'STS+E01::260+41+' + code + '::260',
  ])
  expect(tokens).toEqual(expect.arrayContaining(['RFF+TN:' + errReference, 'RFF+E66:GRIDEX2607E66MSG001']))
  expect(await f.submit()).toEqual(ids)
  expect(f.finalizations).toEqual([ack.id, ack.id])
  expect(f.stored).toHaveLength(1)
  expect(f.rows.ediel_outbox).toMatchObject([{ company_id: OWNER.company, ediel_message_id: ack.id,
    source_message_id: f.source.id, route_profile_id: f.profileId, status: 'queued' }])
  expect(await evaluateEdielRouteContract(ack)).toMatchObject({ ok: true, receiverEmail: 'network@example.invalid' })
  f.rows.ediel_route_profiles[0].smtp_to = 'other@example.invalid'
  expect(await evaluateEdielRouteContract(ack)).toMatchObject({
    ok: false, blocker: 'ediel_ack_route_profile_scope_mismatch',
  })
}

it.each([false, true])('DDQ ERR retains the legal party and routes once through the actual gateway, agent=%s', async agent => {
  await expectErr(await errGateway(agent), 'DDQ', 'E87')
})

it.each([
  [false, undefined, 'DDQ', 'E87'],
  [true, undefined, 'DDQ', 'E87'],
  [false, 'object_not_assigned', 'DGI', 'E10'],
  [true, 'object_not_assigned', 'DGI', 'E10'],
  [false, 'object_period_not_assigned', 'DGI', 'E50'],
  [true, 'object_period_not_assigned', 'DGI', 'E50'],
] as const)('ERR uses the registered return route despite different inbound mail, agent=%s scope=%s role=%s code=%s', async (agent, scope, role, code) => {
  const f = await errGateway(agent, scope, 'inbound-only@example.invalid')
  expect(f.source.sender_email).toBe('inbound-only@example.invalid')
  await expectErr(f, role, code)
  expect(f.stored[0].receiver_email).toBe('network@example.invalid')
})

it.each(['profile', 'tenant', 'role', 'mandate', 'competing', 'foreignRoute', 'misboundView'] as const)('DDQ ERR refuses %s mismatch before storage', async fault => {
  const f = await errGateway(true)
  if (fault === 'profile') f.rows.ediel_actor_settings[0].actor_role = 'energy_service_company'
  if (fault === 'tenant') f.rows.company_memberships[0].company_id = ownerId(999)
  if (fault === 'role') f.rows.tenant_actor_roles[0].role_code = 'DDQ'
  if (fault === 'mandate') f.rows.tenant_counterparty_relations[0].mandate_roles = ['energy_service_company']
  if (fault === 'competing') f.rows.ediel_actor_settings.push({ ...f.rows.ediel_actor_settings[0], id: ownerId(219) })
  if (fault === 'foreignRoute') f.rows.ediel_route_profiles[0].company_id = ownerId(999)
  if (fault === 'misboundView') f.rows.ediel_route_runtime_v[0].application_reference = '23-DGI-E66-T'
  const error = {
    competing: 'ambiguous_active_tenant_ediel_actor_setting', foreignRoute: 'ediel_ack_route_profile_required',
    misboundView: 'ediel_ack_route_profile_scope_mismatch',
    profile: 'Ingen aktiv ediel_actor_settings', tenant: 'ediel_tenant_actor_forbidden',
    role: 'tenant_ediel_transport_agent_mandate_role_not_held', mandate: 'canonical_actor_market_role_missing:supplier',
  }
  await expect(f.submit()).rejects.toThrow(error[fault])
  expect(f.finalizations).toEqual([])
  expect(f.stored).toEqual([])
  expect(f.rows.ediel_message_events).toEqual([])
  expect(f.rows.ediel_outbox).toEqual([])
})

// U 66 field 509 and U 130–131 field 531, AGT UE1/UE2 (E14).
it.each([
  [false, 'object_not_assigned', 'E10'],
  [true, 'object_not_assigned', 'E10'],
  [false, 'object_period_not_assigned', 'E50'],
  [true, 'object_period_not_assigned', 'E50'],
] as const)('DGI ERR retains E23 and the legal role, agent=%s scope=%s code=%s', async (agent, scope, code) => {
  await expectErr(await errGateway(agent, scope), 'DGI', code)
})

it.each(['assignment_pending_approval', 'unavailable'] as const)('DGI %s holds without an invented ERR', async scope => {
  const f = await errGateway(true, scope)
  expect(f.runtime.transactionDispositions).toMatchObject([{ disposition: 'internal_review', responseType: 'none' }])
  expect(f.runtime.ackPlan).toMatchObject({ shouldSendUtiltsErr: false, shouldSendAperak: false })
  const issues = f.runtime.validation.issues
  if (scope === 'assignment_pending_approval') {
    expect(issues).toContainEqual(expect.objectContaining({ code: 'UTILTS_DGI_ASSIGNMENT_PENDING_APPROVAL' }))
  } else {
    expect(issues).toContainEqual(expect.objectContaining({ description: 'ediel_periodic_reason_source_unavailable' }))
  }
  expect(await f.submit()).toEqual([f.contrl.id])
  expect(f.finalizations).toEqual([])
  expect(f.stored).toEqual([])
  expect(f.rows.ediel_outbox).toEqual([])
})

it('rejects a DGI assignment response for another tenant', async () => {
  await expect(errGateway(false, 'otherTenant')).rejects.toThrow('ediel_periodic_reason_read_scope_invalid')
})

it.each(['profile', 'mandate', 'misboundView'] as const)('DGI ERR refuses supplier-only %s before storage', async fault => {
  const f = await errGateway(true, 'object_not_assigned')
  if (fault === 'profile') f.rows.ediel_actor_settings.pop()
  if (fault === 'mandate') f.rows.tenant_counterparty_relations[0].mandate_roles = ['electricity_supplier']
  if (fault === 'misboundView') f.rows.ediel_route_runtime_v[0].application_reference = application
  const error = {
    profile: 'Ingen aktiv ediel_actor_settings', mandate: 'canonical_actor_market_role_missing:energy_service_company',
    misboundView: 'ediel_ack_route_profile_scope_mismatch',
  }
  await expect(f.submit()).rejects.toThrow(error[fault])
  expect(f.finalizations).toEqual([])
  expect(f.stored).toEqual([])
  expect(f.rows.ediel_message_events).toEqual([])
  expect(f.rows.ediel_outbox).toEqual([])
})

// canonical_save_ediel_actor_profile persists both supplier spellings.
// ediel_active_actor_settings_v uses inclusive date bounds.
it.each([false, true])('DDQ ERR accepts the stored supplier alias under the same mandate, agent=%s', async agent => {
  const f = await errGateway(agent)
  f.rows.ediel_actor_settings[0].actor_role = 'electricity_supplier'
  await expectErr(f, 'DDQ', 'E87')
})

it('rejects simultaneous supplier profile spellings even with the same Ediel ID', async () => {
  const f = await errGateway(true)
  f.rows.ediel_actor_settings.push({ ...f.rows.ediel_actor_settings[0], id: ownerId(221), actor_role: 'electricity_supplier' })
  await expect(f.submit()).rejects.toThrow('ambiguous_active_tenant_ediel_actor_setting')
  expect(f.stored).toEqual([])
  expect(f.rows.ediel_outbox).toEqual([])
})

it.each([
  ['DDQ', 'valid_from', '2099-01-01'],
  ['DDQ', 'valid_to', '2000-01-01'],
  ['DGI', 'valid_from', '2099-01-01'],
  ['DGI', 'valid_to', '2000-01-01'],
] as const)('refuses %s ERR outside the operational profile window (%s)', async (role, bound, date) => {
  const f = await errGateway(true, role === 'DGI' ? 'object_not_assigned' : undefined)
  f.rows.ediel_actor_settings[role === 'DGI' ? 1 : 0][bound] = date
  await expect(f.submit()).rejects.toThrow('Ingen aktiv ediel_actor_settings')
  expect(f.finalizations).toEqual([])
  expect(f.stored).toEqual([])
  expect(f.rows.ediel_outbox).toEqual([])
})

it('keeps the active profile on both boundary dates beside a retired profile', async () => {
  const f = await errGateway(true)
  const today = new Date().toISOString().slice(0, 10)
  const supplier = f.rows.ediel_actor_settings[0]
  Object.assign(supplier, { valid_from: today, valid_to: today })
  f.rows.ediel_actor_settings.push({ ...supplier, id: ownerId(221), valid_from: null, valid_to: '2000-01-01' })
  await expectErr(f, 'DDQ', 'E87')
})

it('never accepts a supplier alias to cover a DGI-only mandate', async () => {
  const f = await errGateway(true)
  f.rows.ediel_actor_settings[0].actor_role = 'electricity_supplier'
  f.rows.tenant_counterparty_relations[0].mandate_roles = ['energy_service_company']
  await expect(f.submit()).rejects.toThrow('canonical_actor_market_role_missing:supplier')
  expect(f.stored).toEqual([])
  expect(f.rows.ediel_outbox).toEqual([])
})

it('resolves the sole current supplier without a requested role and never borrows a foreign profile', async () => {
  const f = await errGateway(false)
  const [profile] = f.rows.ediel_actor_settings
  profile.actor_role = 'electricity_supplier'
  f.rows.ediel_actor_settings.push(
    { ...profile, id: ownerId(221), company_id: ownerId(999) },
    { ...profile, id: ownerId(222), environment: 'production' },
    { ...profile, id: ownerId(223), actor_role: 'energy_service_company', valid_to: '2000-01-01' },
  )
  await expect(getActiveEdielActorSettings('test', OWNER.company)).resolves.toMatchObject({
    id: profile.id, actor_role: 'supplier',
  })
  await expect(resolveCanonicalActorContext('test', OWNER.company)).resolves.toMatchObject({
    actorRole: 'supplier', actor: { id: profile.id, actor_role: 'supplier' },
  })
  profile.is_active = false
  await expect(resolveCanonicalActorContext('test', OWNER.company)).rejects.toThrow('Ingen aktiv ediel_actor_settings')
})

it.each([undefined, null, 2])('refuses incomplete profile evidence when the exact count is %s', async count => {
  const f = await errGateway(false)
  const query = {
    select: () => query, eq: () => query, order: () => query,
    limit: () => ({ data: f.rows.ediel_actor_settings, count, error: null }),
  }
  ports.from.mockReturnValueOnce(query)
  await expect(resolveCanonicalActorContext('test', OWNER.company, 'supplier')).rejects.toThrow('incomplete_tenant_ediel_actor_settings')
})


it.each([
  ['12345', '91100', null, null],
  ['12345', '91100', '91100@ediel.se', null],
  ['91100', '12345', 'wrong@example.invalid', null],
  ['91100', null, null, null],
  ['91100', '91100', null, '91100@ediel.se'],
  ['12345', '12345', null, null],
  ['12345', '12345', 'agent@example.invalid', 'agent@example.invalid'],
  ['91100', '91100', 'registered@example.invalid', 'registered@example.invalid'],
] as const)('DDQ ACK return address for UNB %s with recorded %s and mail %s', (sender, recorded, mail, expected) => {
  const { sourceMessage: original, raw } = reply([])
  const sourceMessage = {
    ...original,
    raw_payload: raw.replace('91100', sender),
    sender_ediel_id: recorded,
    receiver_ediel_id: '21660',
    sender_email: mail,
    receiver_email: 'gridex@example.invalid',
  }
  expect(sourceMessage.raw_payload).toContain('NAD+MS+91100:SVK:260')
  for (const draft of [
    buildContrlDraft({ sourceMessage }),
    buildAperakDraft({ sourceMessage, relatedTransactionReference: 'OWN' }),
    buildUtiltsErrDraft({ sourceMessage, relatedTransactionReference: 'OWN', messageText: 'E51' }),
  ]) {
    expect(draft).toMatchObject({
      receiverEdielId: sender,
      receiverEmail: expected,
      senderEdielId: '21660',
      senderEmail: 'gridex@example.invalid',
    })
    expect(EdifactEnvelopeCodec.decode(edielDraftWire(draft)).receiver).toBe(sender)
  }
})

it.each([true, false])('exact profile count includes filtered matches beyond the returned page, head=%s', async head => {
  const db = createFakeSupabase({ tables: { ediel_actor_settings: [
    { id: 'B', company_id: OWNER.company }, { id: 'A', company_id: OWNER.company },
    { id: 'C', company_id: ownerId(333) },
  ] } })
  const { data, count } = await db.client.from('ediel_actor_settings')
    .select('*', { count: 'exact', head }).eq('company_id', OWNER.company).order('id').limit(1)
  expect(data).toEqual(head ? null : [{ id: 'A', company_id: OWNER.company }])
  expect(count).toBe(2)
})

for (const role of ['DDQ', 'DGI']) {
  for (const agent of [false, true]) {
    it.each(['missing role', 'truncated profiles'])(
      role + ' ERR holds before storage for %s, agent=' + agent, async fault => {
        const f = await errGateway(agent, role === 'DGI' ? 'object_not_assigned' : undefined)
        const profiles = f.rows.ediel_actor_settings
        const profile = profiles[role === 'DGI' ? 1 : 0]
        if (fault === 'missing role') {
          delete profile.actor_role
        } else {
          // A complete first page looks unique after checking the date window.
          // The next row has a second active profile for the very same role.
          while (profiles.length < ACTOR_PROFILE_LIMIT) profiles.push({
            ...profile, id: ownerId(1000 + profiles.length), valid_to: '2000-01-01',
          })
          profiles.push({ ...profile, id: ownerId(1000 + profiles.length) })
        }
        await expect(f.submit()).rejects.toThrow(fault === 'missing role'
          ? 'Ingen aktiv ediel_actor_settings'
          : 'incomplete_tenant_ediel_actor_settings')
        expect(f.finalizations).toEqual([])
        expect(f.stored).toEqual([])
        expect(f.rows.ediel_message_events).toEqual([])
        expect(f.rows.ediel_outbox).toEqual([])
      },
    )
  }
}

it.each([
  ['CONTRL', false], ['CONTRL', true], ['APERAK', false], ['APERAK', true],
] as const)('%s queues once and checks the registered recipient, agent=%s', async (family,agent) => {
  const f = await errGateway(agent, undefined, 'inbound-only@example.invalid')
  const sourceMessage = f.source
  const draft = family === 'CONTRL' ? buildContrlDraft({sourceMessage})
    : buildAperakDraft({sourceMessage,relatedTransactionReference:errReference})
  expect(draft).toMatchObject({receiverEmail:'inbound-only@example.invalid',receiverEdielId:'91100',senderEdielId:f.technical})
  for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
    Object.assign(profile,{message_family:family,business_code:family})
  }
  const route = await resolveCanonicalOutboundContext({
    requestType:'ediel_ack', companyId:OWNER.company, environment:'test', messageStandard:'edifact',
    receiverEdielId:draft.receiverEdielId,applicationReference:sourceMessage.application_reference,
    ackProfile:{family,code:draft.messageCode},
  })
  expect(route.receiverEmail).toBe('network@example.invalid')
  expect(route.routeRuntime?.route_profile_id).toBe(f.profileId)
  // Simulate the saved ACK draft and database. Exercise the application outbox writer.
  const queued = {...f.contrl,status:'draft',message_family:family,message_code:draft.messageCode,
    raw_payload:edielDraftWire(draft), application_reference:sourceMessage.application_reference,
    sender_ediel_id:draft.senderEdielId,receiver_ediel_id:draft.receiverEdielId,
    sender_email:draft.senderEmail,mailbox:route.mailbox,
    receiver_email:route.receiverEmail,communication_route_id:route.route.id,route_profile_id:f.profileId} as EdielMessageRow
  Object.assign(f.contrl, queued)
  const enqueue = () => createOutboxItem({
    actorUserId:errActor, message:queued, sourceMessageId:sourceMessage.id,
    status:'queued', queueOnlyIfInserted:true,
  })
  await enqueue()
  expect(f.rows.ediel_outbox).toMatchObject([{
    company_id:OWNER.company, environment:'test', ediel_message_id:queued.id,
    source_message_id:sourceMessage.id, route_profile_id:f.profileId,
    message_family:family, message_code:draft.messageCode, status:'queued',
  }])
  expect(f.rows.ediel_message_events).toHaveLength(1)
  const decision = await evaluateEdielRouteContract(queued)
  expect(decision,decision.blocker ?? undefined).toMatchObject({ok:true,receiverEmail:'network@example.invalid'})
  expect(await evaluateEdielRouteContract({...queued,sender_email:null,mailbox:null})).toMatchObject({
    ok:false,blocker:'ediel_original_mailbox_smtp_custody_required',
  })
  expect(await evaluateEdielRouteContract({...queued,receiver_email:sourceMessage.sender_email})).toMatchObject({
    ok:false,blocker:'ediel_ack_route_profile_scope_mismatch',
  })
  f.rows.ediel_route_profiles[0].smtp_to = 'changed@example.invalid'
  expect(await evaluateEdielRouteContract(queued)).toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
  // Simulate a completed transport before replay. No SMTP connection is made.
  f.rows.ediel_outbox[0].status = 'sent'
  const sent = structuredClone(f.rows.ediel_outbox)
  await enqueue()
  expect(f.rows.ediel_outbox).toEqual(sent)
  expect(f.rows.ediel_message_events).toHaveLength(1)
})

it.each([
  ['CONTRL', false, 'DDQ'], ['CONTRL', true, 'DDQ'], ['CONTRL', false, 'DGI'], ['CONTRL', true, 'DGI'],
  ['APERAK', false, 'DDQ'], ['APERAK', true, 'DDQ'],
] as const)(
  'queues a canonical positive %s once, agent=%s, role=%s', async (family,agent,role) => {
  const f = await errGateway(agent, role === 'DGI' ? 'object_not_assigned' : undefined, 'inbound-only@example.invalid', family)
  for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
    Object.assign(profile,{message_family:family,business_code:family})
  }
  const submit = () => createAckIfMissing({actorUserId:errActor, sourceMessage:f.source,
    ackFamily:family, outcome:'positive', ...(family==='APERAK' ? {ackScope:'transaction' as const, relatedTransactionReference:errReference} : {})})
  const ack = await submit()
  const calls = ports.rpc.mock.calls.map(([name])=>name)
  if (family === 'CONTRL') {
    expect(calls).toContain('ediel_require_technical_syntax_ack_basis_v2')
    expect(calls).toContain('ediel_read_technical_syntax_ack_route_v1')
    expect(calls).not.toContain('gridex_require_utilts_positive_ack_authority_v1')
    expect(ack.raw_payload).toContain('+' + f.technical + ':ZZ+91100:ZZ+')
    checkAckFields(ack.raw_payload!,f.source.raw_payload!)
  } else {
    checkAckFields(ack.raw_payload!,f.source.raw_payload!,'positive')
    expect(calls).toContain('gridex_require_utilts_positive_ack_authority_v1')
  }
  expect(ack).toMatchObject({message_family:family,receiver_email:'network@example.invalid',
    related_message_id:f.source.id,route_profile_id:f.profileId,ack_outcome:'positive'})
  const decision = await evaluateEdielRouteContract(ack)
  expect(decision,decision.blocker ?? undefined).toMatchObject({ok:true,receiverEmail:'network@example.invalid'})
  expect(f.rows.ediel_outbox).toMatchObject([{ediel_message_id:ack.id,status:'queued',company_id:OWNER.company}])
  expect(f.rows.ediel_message_events).toMatchObject([{event_type:'queued',ediel_message_id:ack.id,
    payload:{sourceMessageId:f.source.id,outboxItemId:f.rows.ediel_outbox[0].id}},
    {event_type:"created",ediel_message_id:f.source.id,payload:{ackMessageId:ack.id,transportState:"not_sent"}}])
  f.rows.ediel_outbox[0].status = 'failed'
  const snapshot = structuredClone([f.rows.ediel_outbox,f.rows.ediel_message_events])
  expect((await submit()).id).toBe(ack.id)
  expect(f.stored).toHaveLength(1)
  expect([f.rows.ediel_outbox,f.rows.ediel_message_events]).toEqual(snapshot)
})

it.each(['transaction','source','company','environment','hash','unavailable'] as const)(
  'stops positive APERAK before persistence on invalid authority: %s', async fault => {
    const f = await errGateway(true, undefined, 'inbound-only@example.invalid', 'APERAK')
    for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
      Object.assign(profile,{message_family:'APERAK',business_code:'APERAK'})
    }
    const original = ports.rpc.getMockImplementation()!
    const changes = {
      transaction:{transactionId:'OTHER'}, source:{sourceMessageId:ownerId(999)},
      company:{companyId:ownerId(999)}, environment:{environment:'production'},
      hash:{sourceRawHash:digest('different')}, unavailable:{},
    }
    ports.rpc.mockImplementation(async (name:string, args:Row) => {
      const response = await original(name,args)
      if (name !== 'gridex_require_utilts_positive_ack_authority_v1') return response
      if (fault === 'unavailable') return {data:null,error:{message:'unavailable'}}
      return {...response,data:{...response.data,...changes[fault]}}
    })
    await expect(createAckIfMissing({actorUserId:errActor,sourceMessage:f.source,ackFamily:'APERAK',
      outcome:'positive',ackScope:'transaction',relatedTransactionReference:errReference}))
      .rejects.toThrow('utilts_positive_ack_storage_unavailable')
    const calls = ports.rpc.mock.calls.map(([name])=>name)
    expect(calls).toContain('gridex_require_utilts_positive_ack_authority_v1')
    expect(calls).not.toContain('ediel_create_outbound_ack_atomic_v1')
    expect(f.stored).toEqual([])
    expect(f.rows.ediel_outbox).toEqual([])
    expect(f.rows.ediel_message_events).toEqual([])
    expect(f.finalizations).toEqual([])
  })

// Swedish base profile, without bilateral error details.
// R44.3 FK-CONTRL or FK-ENV plus the UTILTS APERAK field codes on pages 108–109.
function checkAckFields(raw:string, original:string, action:'1'|'4'|'positive'|'negative' = '1') {
  const {segments,una} = tokenizeEdifact(raw)
  const aperak = action === 'positive' || action === 'negative'
  const negative = action === 'negative'
  expect(segments.map(s=>s.tag)).toEqual(aperak
    ? ['UNB','UNH','BGM','DTM','DTM','DOC','NAD','NAD','NAD','ERC','FTX','RFF','RFF','UNT','UNZ']
    : ['UNB','UNH','UCI','UNT','UNZ'])
  const [unb,unh,uci] = segments
  const [unt,unz] = segments.slice(-2)
  const source = tokenizeEdifact(original)
  const input = source.segments[0]
  expect(input.tag).toBe('UNB')
  const sender = segmentComposite(input,2,source.una)
  const receiver = segmentComposite(input,3,source.una)
  const fields: Record<string, [string | undefined, string | RegExp]> = {

    'UNB-S001-0001':[segmentComposite(unb,1,una)[0],'UNOC'],
    'UNB-S001-0002':[segmentComposite(unb,1,una)[1],'3'],
    'UNB-S002-0004':[segmentComposite(unb,2,una)[0],receiver[0]],
    'UNB-S002-0007':[segmentComposite(unb,2,una)[1],receiver[1]],
    'UNB-S002-0008':[segmentComposite(unb,2,una)[2],receiver[2] ?? ''],
    'UNB-S003-0010':[segmentComposite(unb,3,una)[0],sender[0]],
    'UNB-S003-0007':[segmentComposite(unb,3,una)[1],sender[1]],
    'UNB-S003-0014':[segmentComposite(unb,3,una)[2],sender[2] ?? ''],
    'UNB-S004-0017':[segmentComposite(unb,4,una)[0],/^\d{6}$/],
    'UNB-S004-0019':[segmentComposite(unb,4,una)[1],/^([01]\d|2[0-3])[0-5]\d$/],
    'UNB-0020':[unb.elements[5],/\S/],
    'UNB-S005-0022':[segmentComposite(unb,6,una)[0],''],
    'UNB-S005-0025':[segmentComposite(unb,6,una)[1],''],
    'UNB-0026':[unb.elements[7],input.elements[7]],
    'UNB-0029':[unb.elements[8],''],
    'UNB-0031':[unb.elements[9],aperak ? '1' : ''],
    'UNB-0032':[unb.elements[10],''],
    'UNB-0035':[unb.elements[11],'1'],
    'UNH-0062':[unh.elements[1],/\S/],
    'UNH-S009-0065':[segmentComposite(unh,2,una)[0],aperak ? 'APERAK' : 'CONTRL'],
    'UNH-S009-0052':[segmentComposite(unh,2,una)[1],aperak ? 'D' : '2'],
    'UNH-S009-0054':[segmentComposite(unh,2,una)[2],aperak ? '04A' : '2'],
    'UNH-S009-0051':[segmentComposite(unh,2,una)[3],'UN'],
    'UNH-S009-0057':[segmentComposite(unh,2,una)[4],aperak ? 'E5SE5A' : 'EDIEL2'],
    'UNH-0068':[unh.elements[3],''],
    'UNH-S010-0070':[segmentComposite(unh,4,una)[0],''],
    'UNH-S010-0073':[segmentComposite(unh,4,una)[1],''],
    'UNT-0074':[unt.elements[1],String(segments.length-2)],
    'UNT-0062':[unt.elements[2],unh.elements[1]],
    'UNZ-0036':[unz.elements[1],'1'],
    'UNZ-0020':[unz.elements[2],unb.elements[5]],
  }
  if (aperak) {
    expect(raw.slice(0,3)).toBe('UNA')
    Array.from(":+.? '").forEach((character,index)=>{ fields['UNA-'+(index+1)] = [raw[index+3],character] })
    expect(Object.keys(fields)).toHaveLength(37)
    const [bgm,date,zone,doc,ms,mr,role,erc,ftx,dm,acw] = segments.slice(2)
    const sourceBgm = source.segments.find(s=>s.tag==='BGM')!
    expect([date,zone,ms,mr,ftx,dm,acw].map(s=>segmentComposite(s,1,una)[0]))
      .toEqual(['137','735','MS','MR','AAO','DM','ACW'])
    expect(bgm.elements[2]).not.toBe(sourceBgm.elements[2])
    expect(segmentComposite(dm,1,una)[1]).not.toBe(bgm.elements[2])
    const body: typeof fields = {
      A311:[unb.elements[7],'23-DDQ-E66-T'],
      A312:[segmentComposite(unh,2,una)[4],'E5SE5A'],
      A202:[bgm.elements[1],negative ? '313' : '312'],
      A203:[bgm.elements[2],/^\S{1,35}$/],
      A204:[bgm.elements[3],'9'],
      A205:[segmentComposite(date,1,una)[1],/^\d{12}$/],
      A206:[segmentComposite(zone,1,una).join(':'),'735:+0100:406'],
      A503:[doc.elements[1],sourceBgm.elements[1]],
      A504:[doc.elements[2],sourceBgm.elements[2]],
      A207:[ms.elements[2],'54321:SVK:260'],
      A208:[mr.elements[2],'91100:SVK:260'],
      A509:[role.elements[1],'DDQ'],
      A902:[erc.elements[1],negative ? '42::260' : '100::260'],
      A904:[ftx.elements[3],negative ? '209::260' : ''],
      A905:[ftx.elements[4],negative ? 'INCORRECT DATA 260' : 'OK'],
      A906:[segmentComposite(dm,1,una)[1],/^\S{1,70}$/],
      A505:[segmentComposite(acw,1,una)[1],errReference],
    }
    expect(Object.keys(body)).toHaveLength(17)
    Object.assign(fields,body)
  } else {
    const control: typeof fields = {
      'UNA':[raw.slice(0,9),"UNA:+.? '"],
      'UCI-0020':[uci.elements[1],input.elements[5].slice(0,14)],
      'UCI-S002-0004':[segmentComposite(uci,2,una)[0],sender[0]],
      'UCI-S002-0007':[segmentComposite(uci,2,una)[1],sender[1]],
      'UCI-S002-0008':[segmentComposite(uci,2,una)[2],sender[2] ?? ''],
      'UCI-S003-0010':[segmentComposite(uci,3,una)[0],receiver[0]],
      'UCI-S003-0007':[segmentComposite(uci,3,una)[1],receiver[1]],
      'UCI-S003-0014':[segmentComposite(uci,3,una)[2],receiver[2] ?? ''],
      'UCI-0083':[uci.elements[4],action],
      'UCI-0085':[uci.elements[5],''],
      'UCI-0013':[uci.elements[6],''],
      'UCI-S011-0098':[segmentComposite(uci,7,una)[0],''],
      'UCI-S011-0104':[segmentComposite(uci,7,una)[1],''],
    }
    Object.assign(fields,control)
    expect(Object.keys(fields)).toHaveLength(44)
  }
  for (const [key,[value,expected]] of Object.entries(fields)) {
    const prefix = aperak ? (key.startsWith('A') ? 'UTILTS APERAK ' : 'FK-ENV-') : 'FK-CONTRL-'
    const field = expect(value ?? '', prefix + key)
    if (typeof expected === 'string') field.toBe(expected)
    else field.toMatch(expected)
  }
}

it.each([
  [false,'DDQ','rejected'], [true,'DDQ','rejected'], [false,'DGI','rejected'], [true,'DGI','rejected'],
  [false,'DDQ','subaddress'], [true,'DDQ','subaddress'], [false,'DGI','subaddress'], [true,'DGI','subaddress'],
] as const)('CONTRL agent=%s role=%s scenario=%s', async (agent,role,scenario) => {
  const f = await errGateway(agent,role==='DGI' ? 'object_not_assigned' : undefined,'inbound-only@example.invalid','CONTRL',scenario)
  const rejected = scenario === 'rejected'
  for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
    Object.assign(profile,{message_family:'CONTRL',business_code:'CONTRL'},
      rejected ? {} : {sender_subaddress:'OPS',receiver_subaddress:'NET',receiver_message_subaddress:'NET'})
  }
  if (rejected) {
    expect(f.source.raw_payload).toContain("UNT+999+1'")
    expect(f.runtime.ackPlan.contrlOutcome).toBe('negative')
  }
  const outcome = rejected ? 'negative' : 'positive'
  const ack = await createAckIfMissing({actorUserId:errActor,sourceMessage:f.source,ackFamily:'CONTRL',outcome})
  checkAckFields(ack.raw_payload!,f.source.raw_payload!,rejected ? '4' : '1')
  expect(f.rows.ediel_outbox).toMatchObject([{ediel_message_id:ack.id,source_message_id:f.source.id,
    company_id:OWNER.company,message_family:'CONTRL',ack_outcome:outcome,status:'queued'}])
  expect(f.finalizations).toEqual([])
  expect(await evaluateEdielRouteContract(ack)).toMatchObject({ok:true,receiverEmail:'network@example.invalid'})
  if (!rejected) {
    expect(ack).toMatchObject({sender_sub_address:'OPS',receiver_sub_address:'NET'})
    f.rows.ediel_route_profiles[0].receiver_subaddress = 'OTHER'
    expect(await evaluateEdielRouteContract(ack)).toMatchObject({ok:false,blocker:'ediel_ack_route_profile_scope_mismatch'})
  }
})

it.each([true,false])('blocks CONTRL contrary to protected syntax decision, rejected=%s', async rejected => {
  const f = await errGateway(true,undefined,'network@example.invalid','CONTRL',rejected ? 'rejected' : undefined)
  for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
    Object.assign(profile,{message_family:'CONTRL',business_code:'CONTRL'})
  }
  await expect(createAckIfMissing({actorUserId:errActor,sourceMessage:f.source,ackFamily:'CONTRL',
    outcome:rejected ? 'positive' : 'negative'})).rejects.toThrow('canonical_technical_ack_validation_required')
  expect(ports.rpc.mock.calls.map(([name])=>name)).not.toContain('ediel_create_outbound_ack_atomic_v1')
  expect(f.rows.ediel_outbox).toEqual([])
  expect(f.stored).toEqual([])
})

it.each([
  ['2027-03-28T00:59:00Z','270328','0159'], ['2027-03-28T01:00:00Z','270328','0300'],
  ['2027-10-31T00:59:00Z','271031','0259'], ['2027-10-31T01:00:00Z','271031','0200'],
  ['2027-06-30T22:00:00Z','270701','0000'],
])('encodes Stockholm CONTRL UNB S004 at %s', async (iso,date,time) => {
  const f = await errGateway(false)
  const uci = tokenizeEdifact(f.contrl.raw_payload).segments.find(s=>s.tag==='UCI')!
  const envelope = buildEdifactEnvelope({senderEdielId:f.technical,receiverEdielId:'91100',
    applicationReference:f.source.application_reference,acknowledgementRequest:false,testFlag:1,
    createdAt:new Date(iso),messageTypeToken:'CONTRL:2:2:UN:EDIEL2',segments:[uci.raw]})
  const wire = tokenizeEdifact(envelope.raw)
  expect(segmentComposite(wire.segments[0],4,wire.una)).toEqual([date,time])
})

it.each(['CONTRL','APERAK'] as const)('checks %s recipient certificate ownership again after queueing', async family => {
  const f = await errGateway(true,undefined,'inbound-only@example.invalid',family)
  const id = ownerId(900)
  for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
    Object.assign(profile,{message_family:family,business_code:family,certificate_required:true,receiver_certificate_id:id})
  }
  const ack = await createAckIfMissing({actorUserId:errActor,sourceMessage:f.source,ackFamily:family,
    outcome:'positive',...(family==='APERAK' ? {ackScope:'transaction' as const,relatedTransactionReference:errReference} : {})})
  expect(f.rows.ediel_outbox).toMatchObject([{ediel_message_id:ack.id,status:'queued'}])
  const cert = {id,company_id:OWNER.company,scope:'tenant',environment:'test',owner_ediel_id:'91100',
    status:'active',usage:'outbound_recipient',purpose:'encryption',message_family:family,fingerprint_sha256:'a'.repeat(64)}
  f.rows.ediel_certificates = [cert]
  const allowed = {ok:true,certificateId:id,certificateFingerprint:cert.fingerprint_sha256}
  expect(await evaluateEdielRouteContract(ack)).toMatchObject(allowed)
  f.rows.ediel_certificates[0] = {...cert,company_id:null,scope:'platform_shared'}
  expect(await evaluateEdielRouteContract(ack)).toMatchObject(allowed)
  for (const [change,blocker] of [
    [{company_id:ownerId(999)},'receiver_certificate_not_found'],
    [{company_id:ownerId(999),scope:'platform_shared'},'receiver_certificate_not_found'],
    [{company_id:null},'receiver_certificate_not_found'],
    [{owner_subaddress:'NET'},'receiver_certificate_subaddress_mismatch'],
    [{usage:'inbound_sender'},'receiver_certificate_usage_mismatch'],
    [{purpose:'signing'},'receiver_certificate_purpose_mismatch'],
    [{owner_ediel_id:'91101'},'receiver_certificate_owner_mismatch'],
    [{environment:'production'},'receiver_certificate_environment_mismatch'],
    [{valid_to:'2020-01-01T00:00:00Z'},'receiver_certificate_expired'],
  ] as const) {
    f.rows.ediel_certificates[0] = {...cert,...change}
    expect(await evaluateEdielRouteContract(ack),JSON.stringify(change)).toMatchObject({
      ok:false,blocker,fingerprint:null,certificateFingerprint:null,
    })
  }
})

it.each([['DDQ','Z03'],['DGI','Z13']] as const)('uses the AGT PRODAT certificate environment for %s only on the registered portal route', async (role,code) => {
  const f = await errGateway(false)
  const app = '23-' + role + '-PRODAT'
  const id = ownerId(901)
  const email = '91100@ediel.se'
  const runtime = f.rows.ediel_route_runtime_v[0]
  Object.assign(runtime,{target_system:'ediel_portalen_agt',target_email:email,receiver_subaddress:'PRODAT',
    message_family:'PRODAT',business_code:code,application_reference:app,certificate_required:true,
    encryption_mode:'smime',receiver_certificate_id:id,transport_security_mode:'required_encrypted',tls_required:true})
  // Route projection only. Never invoke a provider or construct a market payload.
  const message = {id:ownerId(902),company_id:OWNER.company,environment:'test',direction:'outbound',
    status:'queued',message_standard:'edifact',message_family:'PRODAT',message_code:code,
    receiver_ediel_id:'91100',receiver_email:email,receiver_sub_address:'PRODAT',application_reference:app,
    communication_route_id:runtime.communication_route_id,route_profile_id:f.profileId} as EdielMessageRow
  const cert = {id,company_id:OWNER.company,environment:'production',owner_ediel_id:'91100',
    owner_subaddress:'PRODAT',status:'active',usage:'outbound_recipient',purpose:'encryption',
    message_family:'PRODAT',fingerprint_sha256:'a'.repeat(64)}
  f.rows.ediel_certificates = [cert]
  const decision = await evaluateEdielRouteContract(message)
  expect(decision,decision.blocker ?? undefined).toMatchObject({ok:true,certificateId:id})
  const denied = {ok:false,blocker:'receiver_certificate_environment_mismatch',fingerprint:null}
  f.rows.ediel_certificates[0] = {...cert,environment:'test'}
  expect(await evaluateEdielRouteContract(message)).toMatchObject(denied)
  for (const environment of ['test','production']) {
    f.rows.ediel_certificates[0] = {...cert,environment}
    const held = {ok:false,fingerprint:null,certificateFingerprint:null}
    expect(await evaluateEdielRouteContract({...message,route_profile_id:ownerId(999)})).toMatchObject(held)
    for (const patch of [{tls_required:false},{transport_security_mode:'unencrypted'},
      {encryption_mode:'none',certificate_required:false},{target_email:'other@example.invalid'}]) {
      const saved = {...runtime}
      Object.assign(runtime,patch)
      expect(await evaluateEdielRouteContract({...message,receiver_email:runtime.target_email as string})).toMatchObject(held)
      Object.assign(runtime,saved)
    }
  }
  runtime.target_system = 'other'
  expect(await evaluateEdielRouteContract(message)).toMatchObject(denied)
})

it.each([false,true])('queues a rejected DDQ APERAK once, agent=%s', async agent => {
  const f = await errGateway(agent, undefined, 'inbound-only@example.invalid', 'APERAK','guide_rejected')
  for (const profile of [f.rows.ediel_route_profiles[0], f.rows.ediel_route_runtime_v[0]]) {
    Object.assign(profile,{message_family:'APERAK',business_code:'APERAK'})
  }
  const plan = f.runtime.ackPlan
  const submit = () => createAckIfMissing({actorUserId:errActor, sourceMessage:f.source,
    ackFamily:'APERAK', outcome:'negative', messageText:plan.reason, applicationErrors:plan.aperakApplicationErrors,
    ackScope:'transaction', relatedTransactionReference:errReference})
  const ack = await submit()
  expect(plan.aperakApplicationErrors).toMatchObject([{ercCode:'42',fieldCode:'209',referenceNumber:errReference}])
  expect(ports.rpc.mock.calls.map(([name])=>name)).not.toContain('gridex_require_utilts_positive_ack_authority_v1')
  expect(ack).toMatchObject({ack_outcome:'negative',receiver_email:'network@example.invalid',related_message_id:f.source.id})
  expect(f.rows.ediel_outbox).toMatchObject([{ediel_message_id:ack.id,status:'queued',company_id:OWNER.company}])
  checkAckFields(ack.raw_payload!,f.source.raw_payload!,'negative')
  const snapshot = structuredClone([f.rows.ediel_outbox,f.rows.ediel_message_events])
  expect((await submit()).id).toBe(ack.id)
  expect(f.stored).toHaveLength(1)
  expect([f.rows.ediel_outbox,f.rows.ediel_message_events]).toEqual(snapshot)
})
