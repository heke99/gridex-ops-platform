// Rättningsplanen steg 4 spår A: drift som tål deploy (beteendetester).
// Fel-ID: G2-A-OMSANDNING-UNB, G2-D-OMBUD-AVTAL (drift), nytt B (grindindata).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({
  rpc: vi.fn(),
  approval: vi.fn(),
  routeContract: vi.fn(),
  rows: {} as Record<string, Record<string, unknown>[]>,
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: io.rpc,
  from: (table: string) => {
    const query = { select: () => query, eq: () => query, limit: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: io.rows[table] ?? [], error: null }).then(resolve) }
    return query
  },
} }))
vi.mock('@/lib/ediel/productionSendApproval', () => ({ getProductionSendApprovalBlocker: io.approval }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: io.routeContract }))

import { computeEdielCapabilityFingerprint, currentEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { computeEdielBuildIdentity } from '@/lib/ediel/capabilityBuildIdentity'
import { getEdielOutboundReadinessBlocker } from '@/lib/ediel/outbox/readinessGuard'
import { isPrescribedEdielResponse } from '@/lib/ediel/prescribedResponse'
import { recordEdielCertificationEvidence } from '@/lib/ediel/certificationEvidence'
import { recordEdielCapabilityReleaseReceipt, refreshEdielCompanyGateReadiness, recordLimitedPilotEvidence, adminSetEdielMessageCapability } from '@/lib/ediel/capabilityGates'
import { resolveCanonicalTenantEdielIdentity } from '@/lib/ediel/tenant/tenantEdielIdentity'
import { assertNewInterchangeReference, isRequeueableOutboundStatus, readEdifactInterchangeReference, reissueEdifactInterchangeReference } from '@/lib/ediel/outbox/interchangeReissue'
import { POST as releaseReceipt } from '@/app/api/internal/ediel/release-receipt/route'
import { NextRequest } from 'next/server'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'

const company = '11111111-1111-4111-8111-111111111111'
const actorUser = '22222222-2222-4222-8222-222222222222'
const build = { EDIEL_CAPABILITY_MIGRATION_HEAD: '20261208800000', EDIEL_CAPABILITY_BUNDLE_HASH: 'b'.repeat(64) }
const fingerprint = computeEdielCapabilityFingerprint({ editionHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash, migrationHead: build.EDIEL_CAPABILITY_MIGRATION_HEAD, bundleHash: build.EDIEL_CAPABILITY_BUNDLE_HASH })

beforeEach(() => {
  io.rpc.mockReset(); io.approval.mockReset(); io.routeContract.mockReset(); io.rows = {}
  vi.stubEnv('EDIEL_CAPABILITY_MIGRATION_HEAD', build.EDIEL_CAPABILITY_MIGRATION_HEAD)
  vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', build.EDIEL_CAPABILITY_BUNDLE_HASH)
})
afterEach(() => vi.unstubAllEnvs())

describe('förmågefingeravtrycket', () => {
  it('beror bara på regelutgåva, migreringshuvud och bundle, aldrig på release-SHA', () => {
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '1'.repeat(40))
    const first = currentEdielCapabilityFingerprint()
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', '2'.repeat(40))
    expect(currentEdielCapabilityFingerprint()).toBe(first)
    expect(first).toBe(fingerprint)
    vi.stubEnv('EDIEL_CAPABILITY_MIGRATION_HEAD', '20261208800001')
    expect(currentEdielCapabilityFingerprint()).not.toBe(first)
  })

  it('saknad byggidentitet ger inget fingeravtryck (fail closed)', () => {
    vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', '')
    expect(() => currentEdielCapabilityFingerprint()).toThrow('ediel_capability_fingerprint_unavailable')
  })

  it('byggidentiteten ändras av Ediel-kod och migreringar men inte av tester', () => {
    const root = mkdtempSync(join(tmpdir(), 'ediel-s4-'))
    try {
      mkdirSync(join(root, 'supabase', 'migrations'), { recursive: true })
      mkdirSync(join(root, 'lib', 'ediel', '__tests__'), { recursive: true })
      writeFileSync(join(root, 'supabase', 'migrations', '20261208800000_a.sql'), 'select 1;')
      writeFileSync(join(root, 'supabase', 'migrations', 'Batch 1+2.sql'), 'select 2;')
      writeFileSync(join(root, 'lib', 'ediel', 'gate.ts'), 'export const a = 1')
      const first = computeEdielBuildIdentity(root)
      expect(first.migrationHead).toBe('20261208800000')
      writeFileSync(join(root, 'lib', 'ediel', 'gate.test.ts'), 'test')
      writeFileSync(join(root, 'lib', 'ediel', '__tests__', 'x.ts'), 'test')
      expect(computeEdielBuildIdentity(root)).toEqual(first)
      writeFileSync(join(root, 'lib', 'ediel', 'gate.ts'), 'export const a = 2')
      expect(computeEdielBuildIdentity(root).bundleHash).not.toBe(first.bundleHash)
      writeFileSync(join(root, 'supabase', 'migrations', '20261208800001_b.sql'), 'select 3;')
      expect(computeEdielBuildIdentity(root).migrationHead).toBe('20261208800001')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('LIMITED_PILOT spärrar aldrig föreskrivna kvittenser', () => {
  const message = (family: string, code: string) => ({ id: 'm', company_id: company, environment: 'production', direction: 'outbound', message_family: family, message_code: code } as unknown as EdielMessageRow)

  it.each([['UTILTS', 'ERR'], ['UTILTS_ERR', 'ERR'], ['APERAK', 'APERAK'], ['CONTRL', 'CONTRL']])('%s/%s går förbi beredskapsspärren', async (family, code) => {
    io.approval.mockResolvedValue('canonical_production_not_live:limited_pilot')
    expect(isPrescribedEdielResponse({ message_family: family, message_code: code } as EdielMessageRow)).toBe(true)
    await expect(getEdielOutboundReadinessBlocker(message(family, code))).resolves.toBeNull()
    expect(io.approval).not.toHaveBeenCalled()
  })

  it('ett affärsmeddelande spärras fortfarande när bolaget inte är live', async () => {
    io.approval.mockResolvedValue('canonical_production_not_live:limited_pilot')
    await expect(getEdielOutboundReadinessBlocker(message('UTILTS', 'E31'))).resolves.toBe('canonical_production_not_live:limited_pilot')
  })
})

describe('pilotbeviset har en skrivare', () => {
  it('den allmänna evidensskrivaren vägrar LIMITED_PILOT', async () => {
    await expect(recordEdielCertificationEvidence({ companyId: company, evidenceType: 'LIMITED_PILOT', status: 'passed', approvedBy: actorUser,
      externalReference: 'R', evidenceDocumentReference: 'D', testedAt: '2026-12-01T00:00:00Z' })).rejects.toThrow('limited_pilot_single_writer')
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('pilotskrivaren skickar bolag och sänt meddelande till databasens enda skrivare', async () => {
    io.rpc.mockResolvedValue({ data: 'evidence-id', error: null })
    const messageId = '33333333-3333-4333-8333-333333333333'
    await expect(recordLimitedPilotEvidence({ companyId: company, messageId, actorUserId: actorUser, externalReference: ' R ', evidenceDocumentReference: 'D' })).resolves.toBe('evidence-id')
    expect(io.rpc).toHaveBeenCalledWith('ediel_record_limited_pilot_evidence_v1', expect.objectContaining({ p_company_id: company, p_message_id: messageId, p_external_reference: 'R' }))
    await expect(recordLimitedPilotEvidence({ companyId: 'not-a-company', messageId, actorUserId: actorUser, externalReference: 'R', evidenceDocumentReference: 'D' })).rejects.toThrow('ediel_gate_company_required')
  })
})

describe('grindindata och deras skrivare', () => {
  it('releasekvittot räknar fingeravtrycket på servern, inte från CI', async () => {
    io.rpc.mockResolvedValue({ data: { id: 'receipt', capabilityFingerprint: fingerprint }, error: null })
    await expect(recordEdielCapabilityReleaseReceipt({ releaseSha: 'a'.repeat(40), ciRunId: '1-1', deploymentId: '9', environment: 'production' }))
      .resolves.toMatchObject({ receiptId: 'receipt', capabilityFingerprint: fingerprint })
    expect(io.rpc).toHaveBeenCalledWith('ediel_record_capability_release_receipt_v1', expect.objectContaining({
      p_release_sha: 'a'.repeat(40), p_capability_fingerprint: fingerprint,
      p_components: { editionHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash, migrationHead: build.EDIEL_CAPABILITY_MIGRATION_HEAD, bundleHash: build.EDIEL_CAPABILITY_BUNDLE_HASH },
    }))
  })

  it('hälsocronen skriver beredskapen per bolag med den konfigurerade automationsaktören', async () => {
    vi.stubEnv('EDIEL_AUTOMATION_ACTOR_USER_ID', actorUser)
    io.rpc.mockResolvedValue({ data: { ready: false, checks: [{ id: 'automation_actor', ok: false, action: 'grant_automation_actor_membership' }] }, error: null })
    const result = await refreshEdielCompanyGateReadiness(company)
    expect(result).toMatchObject({ companyId: company, ready: false })
    expect(io.rpc).toHaveBeenCalledWith('ediel_record_company_gate_readiness_v1', { p_company_id: company, p_environment: 'production', p_capability_fingerprint: fingerprint, p_automation_actor_id: actorUser })
    await expect(refreshEdielCompanyGateReadiness('')).rejects.toThrow('ediel_gate_company_required')
  })

  it('kapabilitet via adminåtgärd kräver bolag och skäl', async () => {
    io.rpc.mockResolvedValue({ data: { companyId: company, active: true }, error: null })
    await expect(adminSetEdielMessageCapability({ companyId: company, actorUserId: actorUser, environment: 'production', family: 'prodat', code: 'z04', direction: 'outbound', enabled: true, reason: '' }))
      .rejects.toThrow('ediel_gate_reason_required')
    await adminSetEdielMessageCapability({ companyId: company, actorUserId: actorUser, environment: 'production', family: 'prodat', code: 'z04', direction: 'outbound', enabled: true, reason: 'Pilot' })
    expect(io.rpc).toHaveBeenCalledWith('ediel_admin_set_message_capability_v1', expect.objectContaining({ p_company_id: company, p_family: 'PRODAT', p_code: 'Z04', p_reason: 'Pilot' }))
  })
})

describe('CI:s skyddade endpoint för releasekvittot', () => {
  const post = (body: unknown, authorization?: string) => releaseReceipt(new NextRequest('https://ops.example.invalid/api/internal/ediel/release-receipt', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) } }))
  const body = { releaseSha: 'a'.repeat(40), ciRunId: '7-1', deploymentId: '42', environment: 'production' }

  it('kräver den egna hemligheten', async () => {
    expect((await post(body)).status).toBe(401)
    vi.stubEnv('EDIEL_RELEASE_RECEIPT_SECRET', 'secret-value')
    expect((await post(body, 'Bearer wrong')).status).toBe(401)
    expect(io.rpc).not.toHaveBeenCalled()
  })

  it('avvisar fel deploy och ogiltig kropp, och skriver kvittot för rätt deploy', async () => {
    vi.stubEnv('EDIEL_RELEASE_RECEIPT_SECRET', 'secret-value')
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'c'.repeat(40))
    const wrongDeployment = await post(body, 'Bearer secret-value')
    expect(wrongDeployment.status).toBe(409)
    expect(await wrongDeployment.json()).toEqual({ ok: false, error: 'ediel_release_receipt_wrong_deployment', deployedSha: 'c'.repeat(40) })
    expect((await post({ ...body, releaseSha: 'x' }, 'Bearer secret-value')).status).toBe(400)
    vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'a'.repeat(40))
    io.rpc.mockResolvedValue({ data: { id: 'receipt', capabilityFingerprint: fingerprint }, error: null })
    const response = await post(body, 'Bearer secret-value')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, capabilityFingerprint: fingerprint })
  })
})

describe('ombudsavtalet kontrolleras i drift', () => {
  const scope = { company_id: company, environment: 'production', valid_from: '2026-01-01T00:00:00Z', valid_to: null }
  beforeEach(() => {
    io.rows = {
      tenant_ediel_profiles: [{ ...scope, id: 'p', market: 'electricity', is_enabled: true }],
      tenant_actor_identifiers: [{ ...scope, id: 'i', actor_id: 'legal', identifier_type: 'EdielId', identifier_value: '12345' }],
      tenant_actor_roles: [{ ...scope, id: 'r', actor_id: 'legal', role_code: 'electricity_supplier' }],
      platform_actor_identifiers: [{ id: 't', actor_id: 'agent', identifier_type: 'EdielId', identifier_value: '99999' }],
    }
  })
  const relation = (extra: Record<string, unknown>) => ({ ...scope, id: 'rel', counterparty_actor_id: 'agent', relation_type: 'ediel_transport_agent', is_enabled: true, ...extra })
  const agreement = { edi_agreement_reference: 'EDI-1', edi_agreement_signed_on: '2026-01-01', mandate_roles: ['electricity_supplier'], svk_approved_on: '2026-01-02' }

  it.each([
    ['EDI-avtal', { edi_agreement_reference: null }],
    ['mandat per roll', { mandate_roles: [] }],
    ['Svk-godkännande', { svk_approved_on: null }],
  ])('ett aktivt ombud utan %s löses inte som transportidentitet', async (gap, missing) => {
    io.rows.tenant_counterparty_relations = [relation({ ...agreement, ...missing })]
    await expect(resolveCanonicalTenantEdielIdentity({ companyId: company, environment: 'production' }))
      .rejects.toThrow(`tenant_ediel_transport_agent_agreement_incomplete:${company}:production:${gap}`)
  })

  it('ett mandat för en roll som bolaget inte har just nu löses inte', async () => {
    io.rows.tenant_counterparty_relations = [relation({ ...agreement, mandate_roles: ['grid_owner'] })]
    await expect(resolveCanonicalTenantEdielIdentity({ companyId: company, environment: 'production' }))
      .rejects.toThrow('tenant_ediel_transport_agent_mandate_role_not_held')
  })

  it('ett ombud med komplett avtal löses', async () => {
    io.rows.tenant_counterparty_relations = [relation(agreement)]
    await expect(resolveCanonicalTenantEdielIdentity({ companyId: company, environment: 'production' }))
      .resolves.toMatchObject({ transportEdielId: '99999', legalEdielId: '12345', representedByTransportAgent: true })
  })
})

describe('omsändning med nytt UNB/0020', () => {
  const raw = "UNA:+.? 'UNB+UNOC:3+54321:14+91101:14+261208:1200+REF1++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+DOC?+1+9'UNT+3+1'UNZ+1+REF1'"

  it('byter UNB/0020 och UNZ/0020 och lämnar resten byte för byte', () => {
    const next = reissueEdifactInterchangeReference(raw, 'REF2')
    expect(readEdifactInterchangeReference(next)).toBe('REF2')
    expect(next.replaceAll('REF2', 'REF1')).toBe(raw)
  })

  it('vägrar återanvänt id och bara blocked, failed och delivery_uncertain kan köas om', () => {
    expect(() => reissueEdifactInterchangeReference(raw, 'REF1')).toThrow('ediel_interchange_reference_reused')
    expect(() => assertNewInterchangeReference({ originalReference: 'REF1', resendReference: 'REF1' })).toThrow('ediel_interchange_reference_reused')
    expect(() => assertNewInterchangeReference({ originalReference: 'REF1', resendReference: 'REF2' })).not.toThrow()
    // r4456: NY.03. En sänd fil prövas av databasen, som kräver motpartens besked att den saknas.
    expect(['blocked', 'failed', 'delivery_uncertain', 'sent', 'queued', 'sending'].map(isRequeueableOutboundStatus)).toEqual([true, true, true, true, false, false])
  })
})

describe('operatörsåtgärden köa om', () => {
  it('skickar ny referens och omskrivet innehåll till databasens enda väg, och vägrar fel status', async () => {
    const { requeueEdielOutboundWithNewInterchange } = await import('@/lib/ediel/outbox/requeueOutbound')
    const { supabaseService } = await import('@/lib/supabase/service')
    const outboxId = '44444444-4444-4444-8444-444444444444', messageId = '55555555-5555-4555-8555-555555555555'
    const raw = "UNB+UNOC:3+54321:14+91101:14+261208:1200+OLDREF++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'UNT+2+1'UNZ+1+OLDREF'"
    const evidence = { rulePackId: '66666666-6666-4666-8666-666666666666', messageProfileId: '77777777-7777-4777-8777-777777777777', profileKey: 'prodat-z03', version: '26.A:r3',
      sourceHash: 'a'.repeat(64), snapshot: { profileKey: 'prodat-z03', profileVersionId: '77777777-7777-4777-8777-777777777777', version: '26.A:r3', checksum: 'a'.repeat(64) } }
    const witnessId = '88888888-8888-4888-8888-888888888888'
    const rows: Record<string, Record<string, unknown>> = {
      ediel_outbox: { id: outboxId, company_id: company, ediel_message_id: messageId, status: 'failed' },
      ediel_messages: { id: messageId, company_id: company, environment: 'production', direction: 'outbound', status: 'failed', raw_payload: raw, interchange_reference: 'OLDREF',
        message_family: 'PRODAT', message_code: 'Z03', related_message_id: null, canonical_rule_pack_id: evidence.rulePackId, rule_profile_version_id: evidence.messageProfileId,
        rule_profile_key: evidence.profileKey, rule_profile_version: evidence.version, rule_pack_checksum: evidence.sourceHash, rule_pack_snapshot: evidence.snapshot },
    }
    const single = (table: string): unknown => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: rows[table], error: null }) }
      return q
    }
    const from = vi.spyOn(supabaseService as unknown as { from: (t: string) => unknown }, 'from').mockImplementation(single)
    try {
      io.rpc.mockImplementation(async (name: string) => name === 'ediel_prepare_outbound_owner_witness_v1'
        ? { data: { version: 1, witnessId, evidence }, error: null }
        // Meddelandet är inte bundet till ett underlag, så det får en kopia med ny referens.
        : name === 'ediel_requeue_bound_outbound_v1' ? { data: { state: 'not_applicable' }, error: null }
        : { data: { requeueId: 'q', messageId: 'new', outboxId: 'newbox', interchangeReference: 'NEWREF' }, error: null })
      await requeueEdielOutboundWithNewInterchange({ companyId: company, outboxId, actorUserId: actorUser, reason: 'Ingen kvittens' }, (() => { const refs = ['NEWREF', 'NEWUNH']; return () => refs.shift() ?? 'EXTRA' })())
      expect(io.rpc).toHaveBeenCalledWith('ediel_requeue_outbound_new_interchange_v1', expect.objectContaining({
        p_company_id: company, p_outbox_id: outboxId, p_new_interchange_reference: 'NEWREF', p_new_raw_payload: raw.replaceAll('OLDREF', 'NEWREF').replace('UNH+1+', 'UNH+NEWUNH+').replace('UNT+2+1', 'UNT+2+NEWUNH'),
        p_owner_witness_id: witnessId }))
      // Ersättaren får ett eget ägarvittne för exakt den nya payloaden, förberett före databasanropet.
      const newRaw = raw.replaceAll('OLDREF', 'NEWREF').replace('UNH+1+', 'UNH+NEWUNH+').replace('UNT+2+1', 'UNT+2+NEWUNH')
      expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['ediel_requeue_bound_outbound_v1', 'ediel_prepare_outbound_owner_witness_v1', 'ediel_requeue_outbound_new_interchange_v1'])
      expect(io.rpc.mock.calls[1][1]).toEqual({ p_input: { companyId: company, actorUserId: actorUser, environment: 'production', rawPayload: newRaw, rulePackEvidence: evidence, relatedMessageId: null } })
      // Utan regelunderlag på originalet förbereds inget vittne och inget köas om.
      io.rpc.mockClear()
      rows.ediel_messages = { ...rows.ediel_messages, rule_pack_snapshot: null }
      await expect(requeueEdielOutboundWithNewInterchange({ companyId: company, outboxId, actorUserId: actorUser, reason: 'Ingen kvittens' }, (() => { const refs = ['NEWREF', 'NEWUNH']; return () => refs.shift() ?? 'EXTRA' })()))
        .rejects.toThrow('ediel_requeue_rule_pack_basis_required')
      expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['ediel_requeue_bound_outbound_v1'])
      io.rpc.mockClear()
      // Ett vittne som ägaren vägrar stoppar omköningen före databasens omköningsanrop.
      rows.ediel_messages = { ...rows.ediel_messages, rule_pack_snapshot: evidence.snapshot }
      io.rpc.mockImplementation(async (name: string) => name === 'ediel_requeue_bound_outbound_v1' ? { data: { state: 'not_applicable' }, error: null } : { data: null, error: { message: 'ediel_outbound_owner_witness_required' } })
      await expect(requeueEdielOutboundWithNewInterchange({ companyId: company, outboxId, actorUserId: actorUser, reason: 'Ingen kvittens' }, (() => { const refs = ['NEWREF', 'NEWUNH']; return () => refs.shift() ?? 'EXTRA' })()))
        .rejects.toThrow('ediel_outbound_owner_witness_required')
      expect(io.rpc.mock.calls.map(call => call[0])).toEqual(['ediel_requeue_bound_outbound_v1', 'ediel_prepare_outbound_owner_witness_v1'])
      rows.ediel_outbox = { ...rows.ediel_outbox, status: 'sending' }
      await expect(requeueEdielOutboundWithNewInterchange({ companyId: company, outboxId, actorUserId: actorUser, reason: 'Ingen kvittens' }, () => 'NEWREF'))
        .rejects.toThrow('ediel_requeue_status_not_requeueable')
    } finally {
      from.mockRestore()
    }
  })
})
