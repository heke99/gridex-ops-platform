import {beforeEach,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:vi.fn()}}))
import {supabaseService} from '@/lib/supabase/service'
import {archiveRegulatedSupplyGround,readRegulatedSupplyGroundScope,readRegulatedSupplyGroundBytes,readRegulatedSupplyGroundArtifact,reviewRegulatedSupplyGround,type RegulatedSupplySubmission} from '@/lib/ediel/production/regulatedSupplyGroundIntake'
const rpc=vi.mocked(supabaseService.rpc),id='11111111-1111-4111-8111-111111111111',scope={companyId:'own-company',actorUserId:'current-actor',artifactId:id}
const bytes=Buffer.from('%PDF-1.7\nSYNTHETIC bounded RPC boundary only\n%%EOF'),sourceHash=createHash('sha256').update(bytes).digest('hex'),scopeHash='b'.repeat(64)
const submission:RegulatedSupplySubmission={environment:'test',kind:'assigned_supply',contractId:id,meteringPointId:id,identityAgency:'9',bilateralAgreementId:id,startAt:'2026-10-01T12:00:00Z',source:{bytesBase64:bytes.toString('base64'),mimeType:'application/pdf',reference:'SYNTHETIC',version:'1'}}
const result=(status:string,extra:Record<string,unknown>={})=>({data:{status,companyId:scope.companyId,artifactId:id,sourceHash,scopeHash,missing:['authentic_current_issuer_representation_and_legal_ground_receipt'],...extra},error:null})
beforeEach(()=>rpc.mockReset())
it('archives exact original bytes/current tenant and actor; a held issuer is never ground authority',async()=>{
 rpc.mockResolvedValueOnce(result('archived') as never)
 expect((await archiveRegulatedSupplyGround({companyId:scope.companyId,actorUserId:scope.actorUserId,...submission})).status).toBe('archived')
 expect(rpc).toHaveBeenCalledExactlyOnceWith('ediel_archive_regulated_supply_ground_v1',{p_company_id:scope.companyId,p_actor_user_id:scope.actorUserId,p_submission:submission})
})
it.each(['','%%%','AA==\n','AB=='])('invalid original base64 %j has zero native writes',async encoded=>{await expect(archiveRegulatedSupplyGround({companyId:scope.companyId,actorUserId:scope.actorUserId,...submission,source:{...submission.source,bytesBase64:encoded}})).rejects.toThrow('source_bytes_invalid');expect(rpc).not.toHaveBeenCalled()})
it('8MB limit applies before native archive',async()=>{await expect(archiveRegulatedSupplyGround({companyId:scope.companyId,actorUserId:scope.actorUserId,...submission,source:{...submission.source,bytesBase64:Buffer.alloc(8*1024*1024+1).toString('base64')}})).rejects.toThrow('source_bytes_invalid');expect(rpc).not.toHaveBeenCalled()})
it.each([{companyId:'foreign'},{artifactId:'foreign'},{sourceHash:'a'.repeat(64)},{scopeHash:'forged'}])('refuses malformed/misbound archive receipt %j',async bad=>{rpc.mockResolvedValueOnce(result('archived',bad) as never);await expect(archiveRegulatedSupplyGround({companyId:scope.companyId,actorUserId:scope.actorUserId,...submission})).rejects.toThrow('unqualified')})
it('issuer scope returned by native owner must bind exact selected contract/point/kind/environment/company',async()=>{
 const selector={environment:submission.environment,kind:submission.kind,contractId:submission.contractId,meteringPointId:submission.meteringPointId,identityAgency:submission.identityAgency,bilateralAgreementId:submission.bilateralAgreementId,startAt:submission.startAt},actual={...selector,companyId:scope.companyId}
 rpc.mockResolvedValueOnce(result('scoped',{scope:actual}) as never);expect((await readRegulatedSupplyGroundScope({companyId:scope.companyId,actorUserId:scope.actorUserId,...selector})).status).toBe('scoped')
 rpc.mockResolvedValueOnce(result('scoped',{scope:{...actual,meteringPointId:'foreign'}}) as never);await expect(readRegulatedSupplyGroundScope({companyId:scope.companyId,actorUserId:scope.actorUserId,...selector})).rejects.toThrow('scope_result_unqualified')
})
it('metadata cannot leak original bytes or a foreign artifact; exact original download rechecks hash/length',async()=>{
 rpc.mockResolvedValueOnce(result('held',{bytesBase64:bytes.toString('base64')}) as never);await expect(readRegulatedSupplyGroundArtifact(scope)).rejects.toThrow('artifact_result_unqualified')
 rpc.mockResolvedValueOnce(result('held',{bytesBase64:bytes.toString('base64'),byteLength:bytes.length,mimeType:'application/pdf'}) as never);expect(Buffer.from((await readRegulatedSupplyGroundBytes(scope)).bytes)).toEqual(bytes)
 rpc.mockResolvedValueOnce(result('held',{bytesBase64:bytes.toString('base64'),byteLength:bytes.length+1,mimeType:'application/pdf'}) as never);await expect(readRegulatedSupplyGroundBytes(scope)).rejects.toThrow('bytes_unqualified')
})
it('separate native review preserves exact source/scope hashes and a missing actual issuer hold',async()=>{
 const command={sourceHash,scopeHash,decision:'approve' as const,reason:'Separate source review'}
 rpc.mockResolvedValueOnce(result('held') as never);expect((await reviewRegulatedSupplyGround({...scope,...command})).status).toBe('held')
 expect(rpc).toHaveBeenCalledExactlyOnceWith('ediel_review_regulated_supply_ground_v1',{p_company_id:scope.companyId,p_actor_user_id:scope.actorUserId,p_artifact_id:id,p_review:command})
 rpc.mockResolvedValueOnce({data:null,error:Error('regulated_supply_review_actor_forbidden')} as never);await expect(reviewRegulatedSupplyGround({...scope,...command})).rejects.toThrow('actor_forbidden')
})
it.each([{groundId:'caller-ready',missing:[]},{groundId:id,missing:['actual_current_issuer_required']}])('malformed native authorized return %j grants no wrapper authority',async extra=>{rpc.mockResolvedValueOnce(result('authorized',extra) as never);await expect(reviewRegulatedSupplyGround({...scope,sourceHash,scopeHash,decision:'approve',reason:'Review'})).rejects.toThrow('review_result_unqualified')})

it('binds the production receipt to its exact supply period and timestamp', async () => {
 const selector = {
  companyId: scope.companyId, actorUserId: scope.actorUserId, environment: submission.environment,
  kind: 'production_receipt_obligation' as const, contractId: id, meteringPointId: id,
  identityAgency: submission.identityAgency, bilateralAgreementId: id, consumptionSupplyPeriodId: id,
  startAt: '2027-07-01T00:00:00+02:00',
 }
 const actual = { ...selector, startAt: '2027-06-30T22:00:00.000000Z' }
 rpc.mockResolvedValueOnce(result('scoped', { scope: actual }) as never)
 await expect(readRegulatedSupplyGroundScope(selector)).resolves.toMatchObject({ status: 'scoped' })
 for (const patch of [{ consumptionSupplyPeriodId: null }, { startAt: '2027-06-30T22:00:00.000001Z' },
  { startAt: '2027-02-29T22:00:00Z' }, { bilateralAgreementId: undefined }, { identityAgency: undefined }]) {
  rpc.mockResolvedValueOnce(result('scoped', { scope: { ...actual, ...patch } }) as never)
  await expect(readRegulatedSupplyGroundScope(selector)).rejects.toThrow('regulated_supply_scope_result_unqualified')
 }
})

it('accepts equivalent UUID spelling and exact decimal padding without rounding', async () => {
 const key = 'aaaa0000-0000-4111-8111-000000000005'
 const actual = { ...submission, companyId: scope.companyId, contractId: key, bilateralAgreementId: key,
  meteringPointId: key, consumptionSupplyPeriodId: key, kind: 'production_receipt_obligation' as const }
 const selector = { ...actual, actorUserId: scope.actorUserId, contractId: key.toUpperCase(),
  bilateralAgreementId: key.toUpperCase(), meteringPointId: key.toUpperCase(), consumptionSupplyPeriodId: key.toUpperCase() }
 rpc.mockResolvedValueOnce(result('scoped', { scope: actual }) as never)
 await expect(readRegulatedSupplyGroundScope({ ...selector, startAt: '2026-10-01T14:00:00.0000000+02:00' })).resolves.toMatchObject({ status: 'scoped' })
 rpc.mockResolvedValueOnce(result('scoped', { scope: actual }) as never)
 await expect(readRegulatedSupplyGroundScope({ ...selector, startAt: '2026-10-01T14:00:00.0000001+02:00' })).rejects.toThrow('scope_result_unqualified')
})

it.each([
 { kind: 'production_receipt_obligation', consumptionSupplyPeriodId: null },
 { kind: 'assigned_supply', consumptionSupplyPeriodId: id },
] as const)('rejects invalid period even if returned unchanged for $kind', async selection => {
 const selector = { ...submission, ...selection, companyId: scope.companyId, actorUserId: scope.actorUserId }
 rpc.mockResolvedValueOnce(result('scoped', { scope: selector }) as never)
 await expect(readRegulatedSupplyGroundScope(selector)).rejects.toThrow('scope_result_unqualified')
})
