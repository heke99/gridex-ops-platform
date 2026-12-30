// ediel-defect: G2-D-TENANT-ACK-OMBUD
// Two suppliers X and Y are represented by the ombud 21660, which is also the
// legal Ediel id of Gridex EL AB. The mail path must bind CONTRL, APERAK and
// UTILTS-ERR to the company of the qualified sent original, never to the UNB
// receiver. Only the database port is an in-memory substitute; the parser, the
// mail-path resolver, the canonical resolver and the ACK qualification run as
// production code.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  reservations: [] as Row[],
  ownerLookup: 'available' as 'available' | 'missing' | 'failing' | 'timeout',
  legalContextError: null as { message: string; code?: string } | null,
  rpcCalls: [] as Array<{ name: string; args: Row }>,
  tableReads: [] as string[],
}))

vi.mock('@/lib/supabase/service', () => {
  function builder(table: string) {
    db.tableReads.push(table)
    const filters: Array<(row: Row) => boolean> = []
    let exactCount = false
    const rows = () => (db.tables[table] ?? []).filter(row => filters.every(test => test(row)))
    const chain: Record<string, unknown> = {
      select(_columns: string, options?: { count?: string }) { if (options?.count === 'exact') exactCount = true; return chain },
      eq(key: string, value: unknown) { filters.push(row => row[key] === value); return chain },
      neq(key: string, value: unknown) { filters.push(row => row[key] !== value); return chain },
      is(key: string, value: unknown) { filters.push(row => (row[key] ?? null) === value); return chain },
      in(key: string, values: unknown[]) { filters.push(row => values.includes(row[key])); return chain },
      not(key: string, _operator: string, value: string) {
        const excluded = value.replace(/[()]/g, '').split(',')
        filters.push(row => !excluded.includes(String(row[key])))
        return chain
      },
      order() { return chain }, limit() { return chain }, abortSignal() { return chain },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      single: async () => ({ data: rows()[0] ?? null, error: null }),
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        const data = rows()
        return Promise.resolve({ data, error: null, count: exactCount ? data.length : null }).then(resolve, reject)
      },
    }
    return chain
  }
  // Like the SDK builder: awaitable directly or after .abortSignal().
  function rpc(name: string, args: Row) {
    const promise = rpcResult(name, args)
    return Object.assign(promise, { abortSignal: () => promise })
  }
  async function rpcResult(name: string, args: Row) {
    db.rpcCalls.push({ name, args })
    if (name === 'ediel_lookup_wire_reference_owner_v1') {
      if (db.ownerLookup === 'missing') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }
      if (db.ownerLookup === 'failing') return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
      // postgrest-js reports an aborted fetch (AbortSignal.timeout) as an error object.
      if (db.ownerLookup === 'timeout') return { data: null, error: { code: '', message: 'TimeoutError: The operation was aborted due to timeout' } }
      const data = db.reservations.filter(row => row.environment === args.p_environment && row.sender_namespace === args.p_sender_namespace
        && row.application_namespace === args.p_application_namespace && row.reference_kind === args.p_reference_kind
        && row.wire_reference === args.p_wire_reference)
        .filter(row => (db.tables.ediel_messages ?? []).some(message => message.id === row.source_message_id
          && message.company_id === row.company_id && message.direction === 'outbound'))
        .map(row => ({ source_message_id: row.source_message_id, company_id: row.company_id }))
      return { data, error: null }
    }
    if (name === 'ediel_require_inbound_legal_context_v1') {
      if (db.legalContextError) return { data: null, error: db.legalContextError }
      const message = (db.tables.ediel_messages ?? []).find(row => row.id === args.p_message_id && row.company_id === args.p_company_id)
      const legal = (db.tables.tenant_actor_identifiers ?? []).find(row => row.company_id === args.p_company_id)
      if (!message || !legal) return { data: null, error: { message: 'ediel_inbound_legal_context_required' } }
      const represented = (db.tables.tenant_counterparty_relations ?? []).some(row => row.company_id === args.p_company_id)
      return { data: { basisKind: 'qualified_outbound_original_ack', companyId: args.p_company_id, environment: message.environment,
        direction: message.direction, legalActorId: legal.actor_id, legalEdielId: legal.identifier_value, actorRole: 'electricity_supplier',
        transportActorId: represented ? 'platform-ombud' : legal.actor_id, transportEdielId: represented ? '21660' : legal.identifier_value,
        applicationReference: '23-DDQ-PRODAT', observedAt: '2026-12-01T10:00:00Z', sourceReceivedAt: null }, error: null }
    }
    throw new Error(`unexpected_rpc_${name}`)
  }
  return { supabaseService: { from: (table: string) => builder(table), rpc } }
})

import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { resolveTenantForInboundEdiel } from '@/lib/inbound-mail/inboundTenantResolver'

const OMBUD = '21660'
const LEGAL_X = '99901'
const LEGAL_Y = '99902'
const GRID_OWNER = '99903'
const GRIDEX = '00000000-0000-4000-8000-0000000000a1'
const X = '00000000-0000-4000-8000-0000000000b1'
const Y = '00000000-0000-4000-8000-0000000000c1'
const PRODAT_APP = '23-DDQ-PRODAT'
const valid = { environment: 'test', valid_from: '2026-01-01T00:00:00Z', valid_to: null }

function original(input: { legal: string; interchange: string; document: string; line: string }) {
  return EdifactEnvelopeCodec.encode({ sender: OMBUD, receiver: GRID_OWNER, environment: 'test', applicationReference: PRODAT_APP,
    acknowledgementRequest: true, interchangeReference: input.interchange, messages: [{ messageReference: '1',
      messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A', businessSegments: [`BGM+Z03+${input.document}+9+AB`,
        `NAD+FR+${input.legal}:160:SVK`, `NAD+DO+${GRID_OWNER}:160:SVK`, 'LIN+1', `RFF+LI:${input.line}`] }] })
}
const sentX = { id: 'sent-x', company_id: X, legal: LEGAL_X, interchange: 'GXI0001', document: 'GXD0001', line: 'GXT0001' }
const sentY = { id: 'sent-y', company_id: Y, legal: LEGAL_Y, interchange: 'GXI0002', document: 'GXD0002', line: 'GXT0002' }

function sentRow(sent: typeof sentX): Row {
  return { id: sent.id, company_id: sent.company_id, environment: 'test', direction: 'outbound', message_family: 'PRODAT',
    message_code: 'Z03', raw_payload: original(sent), message_sent_at: '2026-12-01T09:00:00Z', created_at: '2026-12-01T08:59:00Z',
    sender_ediel_id: OMBUD, receiver_ediel_id: GRID_OWNER, interchange_reference: sent.interchange, bgm_reference: sent.document }
}
// The rows gridex_ediel_wire_namespace.reserve() writes for these originals:
// UNB under the technical sender, BGM under the legal sender NAD+FR.
function reservationsFor(sent: typeof sentX): Row[] {
  const common = { environment: 'test', source_message_id: sent.id, company_id: sent.company_id }
  return [
    { ...common, sender_namespace: OMBUD, application_namespace: '', reference_kind: 'UNB', wire_reference: sent.interchange },
    { ...common, sender_namespace: sent.legal, application_namespace: PRODAT_APP, reference_kind: 'BGM', wire_reference: sent.document },
  ]
}
function businessReferencesFor(sent: typeof sentX): Row[] {
  return [
    { source_message_id: sent.id, reference_type: 'UNB_REF', reference_value: sent.interchange },
    { source_message_id: sent.id, reference_type: 'BGM_REF', reference_value: sent.document },
    { source_message_id: sent.id, reference_type: 'RFF_LI', reference_value: sent.line },
  ]
}

function contrl(acknowledgedInterchange: string) {
  return EdifactEnvelopeCodec.encode({ sender: GRID_OWNER, receiver: OMBUD, environment: 'test', applicationReference: PRODAT_APP,
    acknowledgementRequest: false, interchangeReference: 'NOI0001', messages: [{ messageReference: '1', messageTypeToken: 'CONTRL:2:2:UN',
      businessSegments: [`UCI+${acknowledgedInterchange}+${OMBUD}:ZZ+${GRID_OWNER}:ZZ+1`] }] })
}
function aperak(sent: { legal: string; document: string; line: string }) {
  return EdifactEnvelopeCodec.encode({ sender: GRID_OWNER, receiver: OMBUD, environment: 'test', applicationReference: PRODAT_APP,
    acknowledgementRequest: false, interchangeReference: 'NOI0002', messages: [{ messageReference: '1', messageTypeToken: 'APERAK:D:96A:UN:E2SE6A',
      businessSegments: ['BGM+++34', `RFF+ACW:${sent.document}`, `NAD+FR+${GRID_OWNER}:160:SVK`, `NAD+DO+${sent.legal}:160:SVK`,
        'ERC+100', `RFF+LI:${sent.line}`] }] })
}
const UTILTS_APP = '23-DDQ-UTILTS'
const utiltsX = { id: 'sent-x-utilts', document: 'GXU0001', transaction: 'GXUT0001' }
function utiltsOriginal() {
  return EdifactEnvelopeCodec.encode({ sender: OMBUD, receiver: GRID_OWNER, environment: 'test', applicationReference: UTILTS_APP,
    acknowledgementRequest: true, interchangeReference: 'GXI0004', messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
      businessSegments: [`BGM+E31::260+${utiltsX.document}+9`, `NAD+MS+${LEGAL_X}:SVK:260`, `NAD+MR+${GRID_OWNER}:SVK:260`, `IDE+24+${utiltsX.transaction}`] }] })
}
function utiltsErr(legalReceiver: string) {
  return EdifactEnvelopeCodec.encode({ sender: GRID_OWNER, receiver: OMBUD, environment: 'test', applicationReference: UTILTS_APP,
    acknowledgementRequest: false, interchangeReference: 'NOI0004', messages: [{ messageReference: '1', messageTypeToken: 'UTILTS:D:02B:UN:E5SE5A',
      businessSegments: ['BGM+ERR::260+NOE0004+9', `NAD+MS+${GRID_OWNER}:SVK:260`, `NAD+MR+${legalReceiver}:SVK:260`,
        `RFF+E31:${utiltsX.document}`, `RFF+TN:${utiltsX.transaction}`, 'STS+E01+41'] }] })
}
function prodatTo(legal: string) {
  return EdifactEnvelopeCodec.encode({ sender: GRID_OWNER, receiver: OMBUD, environment: 'test', applicationReference: PRODAT_APP,
    acknowledgementRequest: true, interchangeReference: 'NOI0003', messages: [{ messageReference: '1', messageTypeToken: 'PRODAT:D:97A:UN:E2SE6A',
      businessSegments: ['BGM+Z04+NOD0003+9', `NAD+FR+${GRID_OWNER}:160:SVK`, `NAD+DO+${legal}:160:SVK`] }] })
}

const resolve = (raw: string, input: { mailboxCompanyId?: string | null; existingCompanyId?: string | null } = {}) =>
  resolveTenantForInboundEdiel({ environment: 'test', parsed: parseEdifactPayload(raw), ...input })

beforeEach(() => {
  db.ownerLookup = 'available'
  db.legalContextError = null
  db.rpcCalls = []
  db.tableReads = []
  db.tables = {
    tenant_ediel_profiles: [GRIDEX, X, Y].map(company_id => ({ ...valid, id: `profile-${company_id}`, company_id, market: 'electricity', is_enabled: true })),
    tenant_actor_identifiers: [[GRIDEX, 'actor-g', OMBUD], [X, 'actor-x', LEGAL_X], [Y, 'actor-y', LEGAL_Y]].map(([company_id, actor_id, identifier_value]) =>
      ({ ...valid, id: `identifier-${company_id}`, company_id, actor_id, identifier_type: 'EdielId', identifier_value })),
    tenant_actor_roles: [[GRIDEX, 'actor-g'], [X, 'actor-x'], [Y, 'actor-y']].map(([company_id, actor_id]) =>
      ({ ...valid, id: `role-${company_id}`, company_id, actor_id, role_code: 'electricity_supplier' })),
    // X and Y are represented by the ombud; Gridex EL AB transports under its own legal id.
    tenant_counterparty_relations: [X, Y].map(company_id => ({ ...valid, id: `relation-${company_id}`, company_id,
      counterparty_actor_id: 'platform-ombud', relation_type: 'ediel_transport_agent', is_enabled: true,
      // Steg 4: an active agent resolves only with a complete agreement (G2-D-OMBUD-AVTAL).
      edi_agreement_reference: 'SYNTHETIC-EDI', edi_agreement_signed_on: '2026-01-01', mandate_roles: ['electricity_supplier'], svk_approved_on: '2026-01-02' })),
    platform_actor_identifiers: [{ id: 'platform-ombud-id', actor_id: 'platform-ombud', identifier_type: 'EdielId', identifier_value: OMBUD,
      is_verified: true, valid_from: '2026-01-01', valid_to: null }],
    ediel_actor_settings: [],
    ediel_route_profiles: [],
    ediel_messages: [sentRow(sentX), sentRow(sentY)],
    ediel_business_references: [...businessReferencesFor(sentX), ...businessReferencesFor(sentY)],
  }
  db.reservations = [...reservationsFor(sentX), ...reservationsFor(sentY)]
})

describe('G2-D-TENANT-ACK-OMBUD: mail-path ACK tenant behind the ombud 21660', () => {
  it('a CONTRL on X\'s original is bound to X, not to the UNB receiver 21660', async () => {
    const tenant = await resolve(contrl(sentX.interchange))
    expect(tenant).toMatchObject({ status: 'resolved', companyId: X, source: 'ediel_business_references', marketActorEdielId: LEGAL_X })
    expect(tenant.shared).toMatchObject({ status: 'resolved', companyId: X })
    expect(tenant.evidence).toEqual(expect.arrayContaining([expect.objectContaining({ companyId: X,
      details: expect.objectContaining({ sourceMessageId: sentX.id, legalEdielId: LEGAL_X, transportEdielId: OMBUD }) })]))
  })

  it('an APERAK on Y\'s original is bound to Y and its NAD+DO mirrors Y\'s legal sender', async () => {
    const tenant = await resolve(aperak(sentY))
    expect(tenant).toMatchObject({ status: 'resolved', companyId: Y, marketActorEdielId: LEGAL_Y, transportEdielId: OMBUD })
  })

  it('reads business references only while the owner lookup is not deployed', async () => {
    expect(await resolve(contrl(sentX.interchange))).toMatchObject({ status: 'resolved', companyId: X })
    expect(db.tableReads).not.toContain('ediel_business_references')
  })

  it('an ACK with an unknown reference stays unresolved and never falls back to Gridex EL AB', async () => {
    // CONTRL names no legal party; the APERAK's legal receiver is its NAD+DO, never the UNB receiver.
    for (const [raw, legalReceiver] of [[contrl('GXI9999'), null], [aperak({ legal: LEGAL_X, document: 'GXD9999', line: 'GXT9999' }), LEGAL_X]]) {
      const tenant = await resolve(raw as string)
      expect(tenant).toMatchObject({ status: 'unassigned', companyId: null, marketActorEdielId: legalReceiver, transportEdielId: OMBUD })
      expect(tenant.companyId).not.toBe(GRIDEX)
      expect(tenant.candidates).not.toContain(GRIDEX)
      expect(tenant.reasons).toContain('Kvalificering: unresolved (ack_original_not_found).')
    }
  })

  it('a UTILTS-ERR on X\'s UTILTS original is bound to X through the IDE reservation under NAD+MR', async () => {
    db.tables.ediel_messages.push({ id: utiltsX.id, company_id: X, environment: 'test', direction: 'outbound', message_family: 'UTILTS',
      message_code: 'E31', raw_payload: utiltsOriginal(), message_sent_at: '2026-12-01T09:00:00Z' })
    db.reservations.push({ environment: 'test', source_message_id: utiltsX.id, company_id: X, sender_namespace: LEGAL_X,
      application_namespace: UTILTS_APP, reference_kind: 'IDE', wire_reference: utiltsX.transaction })
    db.tables.ediel_business_references = []
    expect(await resolve(utiltsErr(LEGAL_X))).toMatchObject({ status: 'resolved', companyId: X, marketActorEdielId: LEGAL_X })
    // An ERR whose NAD+MR names another party neither mirrors nor finds X's reservation.
    expect(await resolve(utiltsErr(OMBUD))).toMatchObject({ status: 'unassigned', companyId: null })
  })

  it('a PRODAT to X through NAD+DO behind UNB 21660 is still bound to X', async () => {
    const tenant = await resolve(prodatTo(LEGAL_X))
    expect(tenant).toMatchObject({ status: 'resolved', companyId: X, marketActorEdielId: LEGAL_X, transportEdielId: OMBUD })
  })

  it('uses the namespace reservation as a deterministic owner lookup when no business reference row exists', async () => {
    db.tables.ediel_business_references = []
    expect(await resolve(contrl(sentX.interchange))).toMatchObject({ status: 'resolved', companyId: X })
    expect(await resolve(aperak(sentY))).toMatchObject({ status: 'resolved', companyId: Y })
    expect(db.rpcCalls.filter(call => call.name === 'ediel_lookup_wire_reference_owner_v1').map(call => call.args)).toEqual(expect.arrayContaining([
      { p_environment: 'test', p_sender_namespace: OMBUD, p_application_namespace: '', p_reference_kind: 'UNB', p_wire_reference: sentX.interchange },
      { p_environment: 'test', p_sender_namespace: LEGAL_Y, p_application_namespace: PRODAT_APP, p_reference_kind: 'BGM', p_wire_reference: sentY.document },
    ]))
  })

  it('keeps the business-reference path while the owner lookup function is not yet deployed', async () => {
    db.ownerLookup = 'missing'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect(await resolve(contrl(sentX.interchange))).toMatchObject({ status: 'resolved', companyId: X })
      expect(db.tableReads).toContain('ediel_business_references')
      expect(warn).toHaveBeenCalledOnce()
    } finally { warn.mockRestore() }
  })

  it('holds with its reason instead of guessing when the owner lookup fails or times out', async () => {
    db.ownerLookup = 'failing'
    await expect(resolve(contrl(sentX.interchange))).rejects.toMatchObject({ message: 'ediel_ack_original_owner_lookup_failed', cause: { code: '57014' } })
    db.ownerLookup = 'timeout'
    await expect(resolve(contrl(sentX.interchange))).rejects.toThrow('ediel_ack_original_owner_lookup_timeout')
    expect(db.tableReads).not.toContain('ediel_business_references')
  })

  it('a transient legal-context failure is rethrown so the ACK runs again; only the context refusal holds it', async () => {
    db.legalContextError = { code: '08006', message: 'connection failure' }
    await expect(resolve(contrl(sentX.interchange))).rejects.toMatchObject({ cause: { code: '08006' } })
    db.legalContextError = { code: 'P0001', message: 'ediel_historical_identity_basis_unavailable' }
    const held = await resolve(contrl(sentX.interchange))
    expect(held).toMatchObject({ status: 'unassigned', companyId: null })
    expect(held.reasons).toContain('Kvalificering: unverified (ediel_historical_identity_basis_unavailable).')
  })

  it('an APERAK whose NAD+DO does not mirror the original\'s legal sender is not bound to that original', async () => {
    const forged = aperak(sentY).replace(`NAD+DO+${LEGAL_Y}:`, `NAD+DO+${OMBUD}:`)
    expect(await resolve(forged)).toMatchObject({ status: 'unassigned', companyId: null })
  })

  it('a company-owned mailbox hint cannot override the original\'s company', async () => {
    expect(await resolve(contrl(sentX.interchange), { mailboxCompanyId: Y })).toMatchObject({ status: 'ambiguous', companyId: null })
    expect(await resolve(contrl(sentX.interchange), { mailboxCompanyId: X })).toMatchObject({ status: 'resolved', companyId: X })
  })

  it('a trusted existing company that differs from the original\'s company is not resolved', async () => {
    expect(await resolve(contrl(sentX.interchange), { existingCompanyId: Y })).toMatchObject({ status: 'unassigned', companyId: null })
  })

  it('Gridex EL AB\'s own ACKs still resolve to Gridex EL AB through its own original', async () => {
    const sentG = { id: 'sent-g', company_id: GRIDEX, legal: OMBUD, interchange: 'GXI0003', document: 'GXD0003', line: 'GXT0003' }
    db.tables.ediel_messages.push(sentRow(sentG))
    db.reservations.push(...reservationsFor(sentG))
    expect(await resolve(contrl(sentG.interchange))).toMatchObject({ status: 'resolved', companyId: GRIDEX })
    expect(await resolve(aperak(sentG))).toMatchObject({ status: 'resolved', companyId: GRIDEX })
  })
})

it('matches a receipt to the own original on 21660 with no subaddress, never by fallback to that address', async () => {
  const sent = { ...sentX, company_id: GRIDEX, legal: OMBUD }
  db.tables.ediel_messages = [sentRow(sent)]
  db.reservations = reservationsFor(sent)
  db.tables.ediel_business_references = businessReferencesFor(sent)
  for (const raw of [contrl(sent.interchange), aperak(sent)]) {
    expect(await resolve(raw)).toMatchObject({ status: 'resolved', companyId: GRIDEX, receiverSubaddress: null })
    const other = raw.replace('+' + OMBUD + ':ZZ+', '+' + OMBUD + ':ZZ:OTHER+')
    expect(await resolve(other)).toMatchObject({ status: 'unassigned', companyId: null })
  }
})
