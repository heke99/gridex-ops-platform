// masterplan: OPS-01, AT-OPS-01
import { beforeEach, expect, it, vi } from 'vitest'
import { assertScopedEdielProductionCapability, getScopedEdielProductionReadiness, recordScopedEdielProductionEvidence } from '@/lib/ediel/scopedCapabilityReadiness'
import { assertCompanyCanSendProductionEdiel, runProductionDryRun } from '@/lib/ediel/productionReadiness.part-3'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { AI_LIST_SOURCE_PROFILE } from '@/lib/ediel/aiListFormat'
import { computeEdielCapabilityFingerprint } from '@/lib/ediel/capabilityFingerprint'
import { EDIEL_RULE_EDITION_PUBLISHED } from '@/lib/ediel/ruleEditionPublished.generated'

const io = vi.hoisted(() => ({ rpc: vi.fn(), identity: vi.fn(), tenant: vi.fn(), readiness: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity', () => ({ resolveCanonicalTenantEdielIdentity: io.identity }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ requireTenantOperationAllowed: io.tenant }))
vi.mock('@/lib/ediel/productionReadiness.part-2', () => ({ getCompanyProductionReadiness: io.readiness }))

const company = 'c1c11111-1111-1111-1111-111111111111'
const actor = 'a1a11111-1111-1111-1111-111111111111'
const evidenceId = 'ef441111-1111-4111-8111-111111111111'
const certificationId = 'cf441111-1111-4111-8111-111111111111'
const hash = 'a'.repeat(64)
const fingerprint = computeEdielCapabilityFingerprint({ editionHash: EDIEL_RULE_EDITION_PUBLISHED.dataHash, migrationHead: '20261208800000', bundleHash: 'b'.repeat(64) })
function message(): EdielMessageRow {
  return { id: 'm', company_id: company, environment: 'production', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z01',
    rule_pack_checksum: hash, parsed_payload: {}, raw_payload: "UNB+UNOC:3+54321:14+91101:14+260930:1200+I++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+OWN+9'CCI++Z13'CAV+Z22'UNT+5+1'UNZ+1+I'" } as EdielMessageRow
}
function result(rulepackHash = hash) {
  return { authorityVersion: 1, scope: { companyId: company, actorId: actor, actorRole: 'electricity_supplier', market: 'electricity', environment: 'production', family: 'PRODAT', code: 'Z01', subtype: 'L', assignmentId: null },
    dependencyHash: hash, dependencies: { deploymentCapabilityFingerprint: fingerprint, rulepackHash }, ready: true, evidenceId, expiresAt: '2099-01-01T00:00:00Z' }
}
beforeEach(() => {
  io.rpc.mockReset(); io.identity.mockReset(); io.tenant.mockReset()
  io.identity.mockResolvedValue({ companyId: company, legalActorId: actor, legalEdielId: '54321', transportEdielId: '54321', roleCodes: ['electricity_supplier'] })
  io.rpc.mockResolvedValue({ data: result(), error: null }); io.tenant.mockResolvedValue({ allowed: true })
  io.readiness.mockResolvedValue({ blockingIssues: [], warnings: [], summary: { productionStatus: 'live', edielId: null }, latestCheck: { id: 'aggregate' } })
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: { configuration_snapshot_id: 'snapshot', configuration_hash: hash }, error: null }), insert: async () => ({ error: null }) }
  io.from.mockReturnValue(chain)
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'f'.repeat(40))
  vi.stubEnv('EDIEL_CAPABILITY_MIGRATION_HEAD', '20261208800000'); vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', 'b'.repeat(64))
})

it('uses actual saved message, legal identity, canonical capability and deployed release for scoped authority', async () => {
  await expect(assertScopedEdielProductionCapability(message())).resolves.toBeUndefined()
  expect(io.rpc).toHaveBeenCalledWith('ediel_scoped_capability_readiness_v1', expect.objectContaining({ p_company_id: company, p_legal_actor_id: actor, p_actor_role: 'electricity_supplier', p_family: 'PRODAT', p_code: 'Z01', p_subtype: 'L', p_release_sha: fingerprint, p_rulepack_hash: hash }))
})
it('binds to the capability fingerprint, so a new deploy with the same capability sends the same authority request', async () => {
  await assertScopedEdielProductionCapability(message())
  vi.stubEnv('VERCEL_GIT_COMMIT_SHA', 'e'.repeat(40))
  await assertScopedEdielProductionCapability(message())
  expect(io.rpc.mock.calls[0][1]).toEqual(io.rpc.mock.calls[1][1])
  expect(io.rpc.mock.calls[1][1].p_release_sha).toBe(fingerprint)
})
it('an old aggregate/global ready flag never authorizes missing scoped evidence', async () => {
  io.rpc.mockResolvedValue({ data: { ...result(), ready: false, evidenceId: null, expiresAt: null }, error: null })
  await expect(assertCompanyCanSendProductionEdiel({ companyId: company, message: message() })).rejects.toThrow('ediel_scoped_capability_evidence_required')
})
it.each(['CONTRL', 'APERAK', 'UTILTS_ERR'])('preserves incoming prescribed %s responses when business evidence is stale', async family => {
  const ack = { ...message(), message_family: family, related_message_id: 'source' } as EdielMessageRow
  await expect(assertCompanyCanSendProductionEdiel({ companyId: company, message: ack })).resolves.toBeUndefined()
  expect(io.rpc).not.toHaveBeenCalled(); expect(io.identity).not.toHaveBeenCalled(); expect(io.tenant).not.toHaveBeenCalled()
})
it('retains explicit tenant lifecycle policy for production business traffic', async () => {
  io.tenant.mockRejectedValue(new Error('tenant_operation_blocked'))
  await expect(assertCompanyCanSendProductionEdiel({ companyId: company, message: message() })).rejects.toThrow('tenant_operation_blocked')
  expect(io.rpc).not.toHaveBeenCalled()
})

it('keeps a generic company dry-run explicitly blocked without a selected role and route', async () => {
  const dryRun = await runProductionDryRun(company, 'operator')
  expect(dryRun.success).toBe(false); expect(dryRun.status).toBe('blocked')
  expect(dryRun.previewMetadata).toMatchObject({ selection: null, approvedCapabilities: [], wouldBeBlocked: true, wouldSend: false })
  expect(dryRun.blockingIssues.map(issue => issue.code)).toContain('production_capability_not_approved')
  expect(dryRun.edifactPreview).toBeNull()
  expect(io.rpc).not.toHaveBeenCalled()
})

// The company-level dry run is judged on the approved actor test (r4456 1.16e). It never stands in for the message gate.
it('a dry run for an approved role does not authorize a message without its own scoped evidence', async () => {
  const selection = { actorRole: 'supplier', messageFamily: 'PRODAT', messageCode: 'Z01', routeProfileId: 'route' }
  const approved = { actorRole: 'supplier', messageFamily: 'PRODAT', actorTestApproved: true, actorTestMessage: 'ok', evidenceReference: 'x', approvedAt: '2026-01-01', codes: ['Z01'], routes: [{ id: 'route', name: 'r', receiverEdielId: null }], missing: [], ready: true }
  io.rpc.mockImplementation(async (name: string) => name === 'ediel_production_activation_options_v1'
    ? { data: { companyId: company, capabilities: [approved], heldMessages: 0, heldDigest: null, ownChanges: [], mayActivate: true }, error: null }
    : { data: { ...result(), ready: false, evidenceId: null, expiresAt: null }, error: null })
  const dryRun = await runProductionDryRun(company, 'operator', selection)
  expect(dryRun.success).toBe(true)
  expect(dryRun.previewMetadata).toMatchObject({ selection, wouldSend: false })
  expect(dryRun.edifactPreview).toBeNull()
  await expect(assertCompanyCanSendProductionEdiel({ companyId: company, message: message() })).rejects.toThrow('ediel_scoped_capability_evidence_required')
})
it('rejects cross-tenant scoped projections even if ready is true', async () => {
  io.rpc.mockResolvedValue({ data: { ...result(), scope: { ...result().scope, companyId: 'foreign' } }, error: null })
  await expect(assertScopedEdielProductionCapability(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
})
it('rejects mismatched physical wire rather than choosing another local rule scope', async () => {
  const altered = { ...message(), raw_payload: message().raw_payload!.replace('BGM+Z01+', 'BGM+Z03+') }
  await expect(assertScopedEdielProductionCapability(altered)).rejects.toThrow('ediel_scoped_capability_evidence_required')
  expect(io.rpc).not.toHaveBeenCalled(); expect(io.identity).not.toHaveBeenCalled()
})
it('requires the build capability identity without a synthetic fallback', async () => {
  vi.stubEnv('EDIEL_CAPABILITY_BUNDLE_HASH', '')
  await expect(assertScopedEdielProductionCapability(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
  expect(io.rpc).not.toHaveBeenCalled()
})
it.each(['invalid', '2000-01-01T00:00:00Z'])('holds malformed or expired scoped evidence %s', async expiry => {
  io.rpc.mockResolvedValue({ data: { ...result(), expiresAt: expiry }, error: null })
  await expect(assertScopedEdielProductionCapability(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
})
it('fails closed on RPC failure without exposing raw tenant/source data', async () => {
  io.rpc.mockResolvedValue({ data: null, error: { message: 'private failure data' } })
  await expect(getScopedEdielProductionReadiness(message())).rejects.toThrow(/^ediel_scoped_capability_evidence_required$/)
})
it('explicit evidence publication supplies references/hash/expiry, never an approved client flag', async () => {
  io.rpc.mockResolvedValue({ data: evidenceId, error: null })
  expect(await recordScopedEdielProductionEvidence({ message: message(), expectedDependencyHash: hash, certificationEvidenceIds: [certificationId], expiresAt: '2099-01-01T00:00:00Z' })).toBe(evidenceId)
  expect(io.rpc).toHaveBeenCalledWith('ediel_record_scoped_capability_evidence_v1', expect.objectContaining({ p_expected_dependency_hash: hash, p_certification_evidence_ids: [certificationId] }))
  expect(io.rpc.mock.calls[0][1]).not.toHaveProperty('approved')
})

it('uses the shared actual AI CSV source profile and legal supplier scope without an EDIFACT envelope', async () => {
  const columns = ['AAA', '735999260731000007', '9', '', '', '', '', 'Adress', '12345', 'Ort', '33333', '', '', '', '', '', '', '199901010001', 'Kundnamn', '20260901', '20261001', '']
  const ai = { ...message(), message_family: 'AI_LIST', message_code: 'AI', message_standard: 'ai_list', sender_ediel_id: '54321', receiver_ediel_id: '91101', file_name: 'ai.csv', mime_type: 'text/csv', rule_pack_checksum: null,
    raw_payload: `AI;91101;Nätägare;54321;Leverantör;202609301200;;20260901;20261002;Ver20140401\n${columns.join(';')}\n` } as EdielMessageRow
  io.rpc.mockResolvedValue({ data: { ...result(AI_LIST_SOURCE_PROFILE.sourceSha256), scope: { ...result().scope, family: 'AI_LIST', code: 'AI', subtype: null } }, error: null })
  await expect(assertScopedEdielProductionCapability(ai)).resolves.toBeUndefined()
  expect(io.rpc).toHaveBeenCalledWith('ediel_scoped_capability_readiness_v1', expect.objectContaining({ p_family: 'AI_LIST', p_code: 'AI', p_rulepack_hash: AI_LIST_SOURCE_PROFILE.sourceSha256 }))
  io.rpc.mockClear()
  await expect(assertScopedEdielProductionCapability({ ...ai, raw_payload: ai.raw_payload!.replace('AI;', 'BI;') })).rejects.toThrow()
  expect(io.rpc).not.toHaveBeenCalled()
})

const assignmentId = '7841a4db-5bc5-47c6-84d2-8d42b7a96601'
const serviceRole = 'energy_service_company'
const supplierRole = 'electricity_supplier'
function e73(role: 'DDQ' | 'DGI', target: 'E66' | 'S02' = 'E66'): EdielMessageRow {
  const app = `23-${role}-${target}-${target === 'S02' ? 'S' : 'T'}`
  const phase = target === 'S02' ? 'E04' : 'E02'
  const reason = target === 'S02' ? 'Z01:SVK:260' : role === 'DGI' ? 'E23::260' : 'E88::260'
  return { ...message(), message_family: 'UTILTS', message_code: 'E73', message_standard: 'edifact',
    application_reference: app, sender_ediel_id: '54321', receiver_ediel_id: '91101',
    parsed_payload: role === 'DGI' ? { structuralSource: { kind: 'z14', assignmentId } } : {},
    raw_payload: [
      `UNB+UNOC:3+54321:ZZ+91101:ZZ+261001:1200+I++${app}`,
      'UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E73::260+DOC+9+AB', 'DTM+137:202610011200:203',
      'DTM+735:?+0100:406', `MKS+23+${phase}::260`, 'NAD+MS+12345:SVK:260', 'NAD+MR+91101:SVK:260',
      `NAD+${role}`, 'IDE+24+REQUEST', 'LOC+172+735999260731000007::9', 'LOC+239+TES:SVK:260',
      'LIN+++8716867000030:::9', 'DTM+324:202609010000202610010000:719', `STS+7++${reason}`,
      'FTX+AAO+++Request missing validated meter data', 'FTX+ZZZ+++Consumption', `RFF+${target}`, 'CCI+++E12::260', 'CAV+E17::260', 'UNT+20+1', 'UNZ+1+I',
    ].join("'") + "'",
  }
}
function represented(roles: string[]) {
  io.identity.mockResolvedValue({ companyId: company, legalActorId: actor, legalEdielId: '12345',
    transportEdielId: '54321', roleCodes: roles })
}
it.each([
  ['DGI', 'E66', [serviceRole]],
  ['DGI', 'E66', [supplierRole, serviceRole]],
  ['DDQ', 'E66', [serviceRole, supplierRole]],
  ['DDQ', 'S02', [supplierRole, serviceRole]],
] as const)('E73 scopes %s %s to the mandated role among %j', async (role, target, roles) => {
  represented([...roles])
  const scope = { ...result().scope, family: 'UTILTS', code: 'E73', subtype: null,
    actorRole: role === 'DGI' ? serviceRole : supplierRole, assignmentId: role === 'DGI' ? assignmentId : null }
  io.rpc.mockResolvedValue({ data: { ...result(), scope }, error: null })
  await expect(getScopedEdielProductionReadiness(e73(role, target))).resolves.toMatchObject({ scope })
  expect(io.identity).toHaveBeenCalledWith({ companyId: company, environment: 'production', requireVerifiedTransport: true })
  expect(io.rpc).toHaveBeenCalledWith('ediel_scoped_capability_readiness_v1', expect.objectContaining({
    p_actor_role: scope.actorRole, p_assignment_id: scope.assignmentId, p_legal_actor_id: actor,
  }))
})
it.each([
  ['DGI', serviceRole, supplierRole, assignmentId],
  ['DDQ', supplierRole, serviceRole, null],
] as const)('E73 rechecks the represented %s role before retrying the same saved message', async (role, required, replacement, assignment) => {
  const saved = e73(role)
  const scope = { ...result().scope, family: 'UTILTS', code: 'E73', subtype: null, actorRole: required, assignmentId: assignment }
  represented([required])
  io.rpc.mockResolvedValue({ data: { ...result(), scope }, error: null })
  await expect(assertScopedEdielProductionCapability(saved)).resolves.toBeUndefined()
  expect(io.rpc).toHaveBeenCalledWith('ediel_scoped_capability_readiness_v1', expect.objectContaining({
    p_company_id: company, p_legal_actor_id: actor, p_actor_role: required, p_assignment_id: assignment,
  }))

  represented([replacement])
  await expect(assertScopedEdielProductionCapability(saved)).rejects.toThrow('ediel_scoped_capability_evidence_required')
  expect(io.identity).toHaveBeenNthCalledWith(2, { companyId: company, environment: 'production', requireVerifiedTransport: true })
  expect(io.rpc).toHaveBeenCalledTimes(1)
})
it.each([
  ['mandate excludes DGI', { ...e73('DGI') }, [supplierRole]],
  ['DDQ cannot borrow DGI', e73('DDQ'), [serviceRole]],
  ['missing Z14', { ...e73('DGI'), parsed_payload: { serviceAssignmentId: assignmentId } }, [serviceRole]],
  ['conflicting assignment', { ...e73('DGI'), parsed_payload: { ...e73('DGI').parsed_payload, serviceAssignmentId: actor } }, [serviceRole]],
  ['DDQ with Z14', { ...e73('DDQ'), parsed_payload: e73('DGI').parsed_payload }, [supplierRole]],
  ['DGI S02', e73('DGI', 'S02'), [serviceRole]],
  ['conflicting profile', { ...e73('DDQ'), application_reference: '23-DGI-E66-T' }, [supplierRole]],
] as const)('E73 blocks %s before readiness lookup', async (_, row, roles) => {
  represented([...roles])
  await expect(getScopedEdielProductionReadiness(row)).rejects.toThrow('ediel_scoped_capability_evidence_required')
  expect(io.rpc).not.toHaveBeenCalled()
})
it.each([
  ["STS+7++E88::260'FTX+AAO+++Request missing validated meter data'FTX+ZZZ+++Consumption'RFF+E66", "RFF+E66'FTX+AAO+++Request missing validated meter data'FTX+ZZZ+++Consumption'STS+7++E88::260"],
  ["MKS+23+E02::260'NAD+MS+12345:SVK:260", "NAD+MS+12345:SVK:260'MKS+23+E02::260"],
  ["NAD+MS+12345:SVK:260'NAD+MR+91101:SVK:260", "NAD+MR+91101:SVK:260'NAD+MS+12345:SVK:260"],
  ['91101:ZZ', '91102:ZZ'], ['54321:ZZ', '54321:SVK'],
  ['NAD+MS+12345', 'NAD+MS+54321'], ['NAD+DDQ', 'NAD+DGI'], ['NAD+DDQ', "NAD+DDQ'NAD+DGI"],
  ['RFF+E66', 'RFF+S02'], ['RFF+E66', "RFF+E66'RFF+S02"], ['E88::260', 'E23::260'],
])('E73 holds a conflicting original %s to %s', async (from, to) => {
  represented([supplierRole])
  const row = e73('DDQ')
  expect(row.raw_payload).toContain(from)
  row.raw_payload = row.raw_payload!.replace(from, to)
  await expect(getScopedEdielProductionReadiness(row)).rejects.toThrow('ediel_scoped_capability_evidence_required')
  expect(io.rpc).not.toHaveBeenCalled()
})
it.each(['lookup', 'send', 'record'] as const)('E73 captures the original message and nested Z14 assignment before awaiting %s', async mode => {
  represented([serviceRole])
  const row = e73('DGI')
  const scope = { ...result().scope, family: 'UTILTS', code: 'E73', subtype: null, actorRole: serviceRole, assignmentId }
  io.rpc.mockResolvedValue({ data: mode === 'record' ? evidenceId : { ...result(), scope }, error: null })
  const pending = mode === 'lookup' ? getScopedEdielProductionReadiness(row) :
    mode === 'send' ? assertScopedEdielProductionCapability(row) : recordScopedEdielProductionEvidence({
      message: row, expectedDependencyHash: hash, certificationEvidenceIds: [certificationId], expiresAt: result().expiresAt,
    })
  row.id = 'changed'
  row.company_id = actor
  row.rule_pack_checksum = 'c'.repeat(64)
  Object.assign(row.parsed_payload.structuralSource as object, { assignmentId: actor })
  await pending
  expect(io.rpc).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    p_company_id: company, p_message_id: 'm', p_assignment_id: assignmentId, p_rulepack_hash: hash,
  }))
})

it.each([
  { dependencyHash: [hash] }, { evidenceId: [evidenceId] }, { evidenceId: 'proof' },
  { expiresAt: ['2099-01-01T00:00:00Z'] }, { expiresAt: '2099-02-29T00:00:00Z' },
  { expiresAt: '2099-01-01' }, { ready: false }, { ready: 'true' },
])('rejects malformed database proof in both readiness and send: %o', async patch => {
  io.rpc.mockResolvedValue({ data: { ...result(), ...patch }, error: null })
  await expect(getScopedEdielProductionReadiness(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
  await expect(assertScopedEdielProductionCapability(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
})
it('preserves explicit SQL holds and PostgreSQL timestamp precision', async () => {
  const held = { ...result(), ready: false, evidenceId: null, expiresAt: null }
  io.rpc.mockResolvedValueOnce({ data: held, error: null })
  await expect(getScopedEdielProductionReadiness(message())).resolves.toEqual(held)
  io.rpc.mockResolvedValueOnce({ data: { ...result(), expiresAt: '2099-01-01T01:00:00.123456+01:00' }, error: null })
  await expect(assertScopedEdielProductionCapability(message())).resolves.toBeUndefined()
})
it.each([{ parsed_payload: { serviceAssignmentId: '-'.repeat(36) } }, { rule_pack_checksum: [hash] }])(
  'rejects malformed assignment or rule hash before RPC: %o', async patch => {
    await expect(getScopedEdielProductionReadiness({ ...message(), ...patch } as EdielMessageRow)).rejects.toThrow('ediel_scoped_capability_evidence_required')
    expect(io.rpc).not.toHaveBeenCalled()
  },
)
const publication = { expectedDependencyHash: hash, certificationEvidenceIds: [certificationId], expiresAt: '2099-01-01T00:00:00Z' }
it.each([
  { expectedDependencyHash: [hash] }, { certificationEvidenceIds: ['bad'] }, { certificationEvidenceIds: [] },
  { certificationEvidenceIds: Array<string>(1) }, { certificationEvidenceIds: [certificationId, certificationId] }, { expiresAt: '2000-01-01T00:00:00Z' },
])('refuses malformed publication before writing: %o', async patch => {
  io.rpc.mockResolvedValue({ data: evidenceId, error: null })
  await expect(recordScopedEdielProductionEvidence({ message: message(), ...publication, ...patch } as Parameters<typeof recordScopedEdielProductionEvidence>[0])).rejects.toThrow('ediel_scoped_capability_evidence_required')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('requires the UUID returned by publication', async () => {
  io.rpc.mockResolvedValue({ data: 'proof', error: null })
  await expect(recordScopedEdielProductionEvidence({ message: message(), ...publication })).rejects.toThrow('ediel_scoped_capability_evidence_required')
})

it.each([
  { deploymentCapabilityFingerprint: 'b'.repeat(64), rulepackHash: hash },
  { deploymentCapabilityFingerprint: fingerprint, rulepackHash: 'c'.repeat(64) },
  { deploymentCapabilityFingerprint: fingerprint }, null,
])('requires the requested build and rule pack on ready and held receipts: %o', async dependencies => {
  for (const ready of [true, false]) {
    const receipt = { ...result(), dependencies, ...(ready ? {} : { ready, evidenceId: null, expiresAt: null }) }
    io.rpc.mockResolvedValue({ data: receipt, error: null })
    await expect(getScopedEdielProductionReadiness(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
    if (ready) await expect(assertScopedEdielProductionCapability(message())).rejects.toThrow('ediel_scoped_capability_evidence_required')
  }
})
