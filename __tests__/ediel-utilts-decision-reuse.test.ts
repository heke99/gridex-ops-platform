// masterplan: ACK-09, AT-ACK-09
import { createHash } from 'node:crypto'
import {createUtiltsFinalValidationIo,qualifyUtiltsFixtureSource,currentUtiltsActorQuery,UTILTS_FIXTURE_ACTOR} from './helpers/utiltsCurrentOwnerFixture'
import { beforeEach,describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import * as utiltsRuntime from '@/lib/ediel/utiltsEngine'
import * as qualifyStructure from '@/lib/ediel/utilts/qualifyReceivedStructure'
import { resolveCanonicalRuntimeDecision, resolveCanonicalRuntimeDecisionWithRegistry } from '@/lib/ediel/core/runtimeDecision'
import { validateRulebookMessageWithRegistry } from '@/lib/ediel/rulebook/validator'
import { processInboundUtiltsMessageByCanonicalPolicy } from '@/lib/ediel/flows/utiltsInboundPolicyProcessor'
import {receivedUtiltsOwnerFixture} from './helpers/utiltsCanonicalOwnerIo'
import {s02PlanningFixture,s02PlanningPair} from './helpers/utiltsS02PlanningFixture'

const mocks = vi.hoisted(() => ({ getMessage: vi.fn(), processActual: vi.fn(), rpc: vi.fn(), source:null as EdielMessageRow|null }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc, from:currentUtiltsActorQuery } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: mocks.getMessage }))
vi.mock('@/lib/ediel/flows/shared', () => ({ ensureActorUserId: (id: string) => id }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest.part-1', () => ({ resolveUtiltsRuntimeTestCaseCode: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest.part-2', () => ({ processInboundUtiltsMessage: mocks.processActual }))

const VALID_MONTHLY_E66 = [
  "UNA:+.? '",
  "UNB+UNOC:3+91100:ZZ+21660:ZZ+260831:1811+260831181101++23-DDQ-E66-S++1'",
  "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
  "BGM+E66::260+GRIDEX2607E66MSG001+9+AB'",
  "DTM+137:202608311811:203'",
  "DTM+735:?+0200:406'",
  "MKS+23+E02::260'",
  "NAD+MS+91100:SVK:260'",
  "NAD+MR+21660:SVK:260'",
  "NAD+DDQ'",
  "IDE+24+GRIDEX2607E66001'",
  "LOC+172+735999260731000007::9'",
  "LOC+239+TES:SVK:260'",
  "LIN+++8716867000030:::9'",
  "DTM+324:202607010000202608010000:719'",
  "DTM+597:202608010000:203'",
  "DTM+354:1:802'",
  "STS+7++E88::260'",
  "MEA+AAZ++KWH'",
  "CCI+++E12::260'",
  "CAV+E17::260'",
  "SEQ++1'",
  "RFF+AES:101'",
  "RFF+MG:M-GRIDEX-2607-01'",
  "QTY+220:10000'",
  "DTM+597:202607010000:203'",
  "CCI+++E22::260'",
  "CAV+E27::260'",
  "SEQ++2'",
  "RFF+AES:101'",
  "QTY+220:11000'",
  "DTM+597:202608010000:203'",
  "CCI+++E22::260'",
  "CAV+E27::260'",
  "SEQ++3'",
  "QTY+136:1000'",
  "UNT+35+1'",
  "UNZ+1+260831181101'",
].join('\n')

function message(documentDate: string, receivedDate: string): EdielMessageRow {
  const original=receivedUtiltsOwnerFixture({
    id: 'retained-utilts-decision', company_id: 'tenant-a',
    message_family: 'UTILTS', message_code: 'E66', message_standard: 'edifact',
    direction: 'inbound', environment: 'test', message_version: 'E5SE5A',
    application_reference: '23-DDQ-E66-S',
    raw_payload: VALID_MONTHLY_E66.replace('202608311811:203', `${documentDate.replaceAll('-', '')}1811:203`).replace('QTY+136:1000', 'QTY+136:500'),
    message_received_at: `${receivedDate}T12:00:00Z`, created_at: `${receivedDate}T12:00:00Z`,
    metering_point_id: 'meter-a', business_match_status: 'matched',
    validation_report: null,
  } as unknown as EdielMessageRow)
  qualifyUtiltsFixtureSource(original)
  mocks.source=original
  return original
}

function issuerReply(source:EdielMessageRow,args:Record<string,unknown>){
  if(args.p_company_id!==source.company_id||args.p_message_id!==source.id)throw new Error('fixture_issuer_source_scope_mismatch')
  return {error:null,data:{version:1,companyId:source.company_id,environment:source.environment,sourceMessageId:source.id,sourcePayloadHash:createHash('sha256').update(source.raw_payload!).digest('hex'),status:'qualified',authorityVersionId:'88888888-8888-4888-8888-888888888888',namespaceEpoch:'1',messageReferenceCollision:false,transactionReferenceCollisions:[],holdReason:null}}
}
// Modeled external issuer/history/read only; actual source-bound opaque owner is unchanged.
function finalIo(source:EdielMessageRow){const base=createUtiltsFinalValidationIo();return (name:string,args:Record<string,unknown>)=>name==='gridex_read_utilts_issuer_identity_authority_v1'?Promise.resolve(issuerReply(source,args)):base(name,args)}

beforeEach(()=>{
  vi.clearAllMocks()
  mocks.rpc.mockImplementation(async(name,args)=>name==='gridex_read_utilts_issuer_identity_authority_v1'?issuerReply(mocks.source!,args):({data:[activationEvidence(args.p_business_date==='2026-09-30' ? '3' : '5',args.p_message_code)],error:null}))
})

describe('UTILTS decision reuse across document and receipt dates', () => {
  it.each([
    ['2026-09-30', '2026-10-01', false],
    ['2026-10-01', '2026-09-30', false],
    ['2026-09-29', '2026-09-30', true],
  ])('keeps document date %s separate from admission date %s', (documentDate, receivedDate, expectsE19) => {
    const decision = resolveCanonicalRuntimeDecision(message(documentDate, receivedDate))
    expect(decision.syntaxDecision).toBe('accepted')
    expect(decision.policy?.referenceDate).toBe(receivedDate)
    expect(decision.policy?.timeAnchors?.documentDate).toBe(documentDate)
    expect(decision.policy?.timeAnchors?.admissionSource).toBe('local_ingress')
    expect(decision.issues.some(issue => issue.code === 'UTILTS_E66_METER_READING_ENERGY_MISMATCH')).toBe(expectsE19)
    if(documentDate>receivedDate)expect(decision.responsePlan).toContainEqual(expect.objectContaining({family:'APERAK',applicationErrors:expect.arrayContaining([expect.objectContaining({fieldCode:'205'})])}))
  })

  it.each([
    ['2026-09-30', '2026-10-01', false],
    ['2026-10-01', '2026-09-30', false],
    ['2026-09-29', '2026-09-30', true],
  ])('uses genuine admission for direct runtime calls: document %s, receipt %s', (documentDate, receivedDate, expectsE19) => {
    const runtime = utiltsRuntime.runUtiltsRuntimeForMessage(message(documentDate, receivedDate))
    expect(runtime.validation.issues.some(issue => issue.code === 'UTILTS_E66_METER_READING_ENERGY_MISMATCH')).toBe(expectsE19)
    if(documentDate>receivedDate)expect(runtime.validation.issues).toContainEqual(expect.objectContaining({aperakFieldCode:'205'}))
  })

  it('rejects an incomplete retained decision instead of selecting a new processability profile', () => {
    const source = message('2026-09-30', '2026-10-01')
    const policy = resolveCanonicalRuntimeDecision(source).policy!
    expect(() => utiltsRuntime.runUtiltsRuntimeForMessage(source, { canonicalPolicy: { ...policy, utiltsProcessability: null } })).toThrow('utilts_runtime_policy_context_mismatch')
  })

  it('passes the already selected policy to actual metering processing', async () => {
    const source = message('2026-09-30', '2026-10-01')
    mocks.rpc.mockImplementation(finalIo(source))
    const decision = await resolveCanonicalRuntimeDecisionWithRegistry(source)
    mocks.getMessage.mockResolvedValue(source)
    mocks.processActual.mockResolvedValue({ message: source })
    await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id, canonicalPolicy: decision.policy!,canonicalDecision:decision })
    expect(mocks.processActual.mock.lastCall?.[0].canonicalPolicy).toBe(decision.policy)
  })

  it('derives a direct call from the same genuine ingress authority', async () => {
    const source = message('2026-09-30', '2026-10-01')
    mocks.rpc.mockImplementation(finalIo(source))
    mocks.getMessage.mockResolvedValue(source)
    await processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id })
    expect(mocks.processActual.mock.lastCall?.[0].canonicalPolicy.referenceDate).toBe('2026-10-01')
  })

  it('retains the selected policy on the non-billing branch', async () => {
    const source = receivedUtiltsOwnerFixture(s02PlanningFixture({company:'fixture',transactions:[s02PlanningPair('clean',true)[0]]}))
    qualifyUtiltsFixtureSource(source)
    mocks.source=source
    mocks.rpc.mockImplementation(finalIo(source))
    const decision=await resolveCanonicalRuntimeDecisionWithRegistry(source),policy=decision.policy!
    mocks.getMessage.mockResolvedValue(source)
    // Steg 8: the effect path reuses the initial decision's own runtime (budget 1).
    const runtimeSpy = vi.spyOn(utiltsRuntime, 'runUtiltsRuntimeForMessage')
    const qualifySpy = vi.spyOn(qualifyStructure, 'qualifyReceivedUtiltsStructure').mockImplementationOnce(() => { throw new Error('test-stop-before-non-billing-persistence') })
    try {
      await expect(processInboundUtiltsMessageByCanonicalPolicy({ actorUserId: UTILTS_FIXTURE_ACTOR, edielMessageId: source.id, canonicalPolicy: policy,canonicalDecision:decision })).rejects.toThrow('test-stop-before-non-billing-persistence')
      expect(qualifySpy.mock.lastCall?.[0].canonicalPolicy).toBe(policy)
      expect(runtimeSpy).not.toHaveBeenCalled()
    } finally {
      runtimeSpy.mockRestore(); qualifySpy.mockRestore()
    }
  })
})

// Database activation evidence is synthetic; protocol/policy/validator code is real.
function activationEvidence(revision: '3' | '5',code='E66') {
  const version = `25-A-${revision}`
  const row={
    rule_pack_id: '11111111-1111-4111-8111-111111111111',
    message_profile_id: '22222222-2222-4222-8222-222222222222',
    market: 'electricity', family: 'UTILTS', guide_version: version, guide_revision: revision,
    unh_association_code: 'E5SE5A', valid_from: revision === '3' ? '2025-06-01' : '2026-10-01',
    valid_to: revision === '3' ? '2026-09-30' : null,
    source_document: `UTILTS ${version}`, source_hash: 'a'.repeat(64),
    field_matrix_version: version, profile_key: `UTILTS:${code}:E5SE5A:${revision}`,
    business_process: 'metering_values', phase: null,
    profile: { family: 'UTILTS', messageCode: code, guideVersion: version, guideRevision: revision },
    parser_ready: true, builder_ready: true, validator_ready: true, ack_ready: true, state_machine_ready: true,
  }
  return {...row,original_version:`${version}:r${revision}`,original_snapshot:{
    rulePack:{id:row.rule_pack_id,source_hash:row.source_hash,guide_version:version,guide_revision:revision},
    messageProfile:{id:row.message_profile_id,rule_pack_id:row.rule_pack_id,profile_key:row.profile_key},
    guideSources:[{id:'55555555-5555-4555-8555-555555555555',rule_pack_id:row.rule_pack_id,
      ...(revision==='5'?{source_type:'technical_guide',revision:'25-A-5',source_hash:'b76a61b9aa6f136771e5db4948296d1b632b8d775314eb6c93783595ae419db2',source_locator:'https://www.ediel.se/Portal/Document/3364'}:{}),
    }],
  }}
}

describe('UTILTS selected reference survives registry verification', () => {
  it.each([
    ['2026-09-30', '2026-10-01', '5'],
    ['2026-10-01', '2026-09-30', '3'],
  ] as const)('runtime preserves document date %s separately from selected admission %s', async (date, received, revision) => {
    mocks.rpc.mockReset().mockImplementation(async(name,args)=>name==='gridex_read_utilts_issuer_identity_authority_v1'?issuerReply(mocks.source!,args):({data:[activationEvidence(revision)],error:null}))
    const source = message(date, received)
    const result = await resolveCanonicalRuntimeDecisionWithRegistry(source)
    expect(result.syntaxDecision).toBe('accepted')
    expect(result.policy?.referenceDate).toBe(received)
    expect(result.policy?.timeAnchors?.documentDate).toBe(date)
    expect(result.policy?.applicationReference).toBe('23-DDQ-E66-S')
    expect(result.issues.some(issue => issue.code === 'CANONICAL_RULE_PACK_EVIDENCE_NOT_ACTIVE')).toBe(false)
    expect(result.validationReport).toHaveProperty('rulePackEvidence.rulePackId', activationEvidence(revision).rule_pack_id)
    expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual(['gridex_read_utilts_issuer_identity_authority_v1','resolve_canonical_ediel_rule_pack_with_witness_v1'])
    expect(mocks.rpc).toHaveBeenCalledWith('resolve_canonical_ediel_rule_pack_with_witness_v1', expect.objectContaining({ p_business_date: received, p_family: 'UTILTS' }))
  })

  it.each([['2026-09-30', '3'], ['2026-10-01', '5']] as const)('public validator retains E66 reference on %s', async (date, revision) => {
    mocks.rpc.mockReset().mockImplementation(async(name,args)=>name==='gridex_read_utilts_issuer_identity_authority_v1'?issuerReply(mocks.source!,args):({data:[activationEvidence(revision)],error:null}))
    const source = message(date, date)
    const result = await validateRulebookMessageWithRegistry({
      family: 'UTILTS', code: 'E66', direction: 'inbound', mode: 'parse',
      businessDate: date, admissionAt:`${date}T12:00:00Z`,applicationReference: source.application_reference,
      rawPayload: source.raw_payload?.replace('QTY+136:500', 'QTY+136:1000'), version: 'E5SE5A',
    })
    expect(result.blocking).toBe(false)
    expect(result.fieldRuleSource).toBe('registry')
    expect(result.rulePackSnapshot?.profileVersionId).toBe(activationEvidence(revision).message_profile_id)
    expect(mocks.rpc).toHaveBeenCalledOnce()
  })
})
