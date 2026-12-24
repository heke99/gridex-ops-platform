// r4456: NY.31. Real wire and approval, isolated authorization, read and write ports.
import { beforeEach, expect, it, vi } from 'vitest'
import { characteristic, line, raw } from './fixtures/prodat-register'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { approveSafeMasterdataChanges } from '@/lib/ediel/safeApplyReview'

const io = vi.hoisted(() => ({
  source: vi.fn(), event: vi.fn(), actor: vi.fn(), apply: vi.fn(),
  guard: vi.fn(), application: vi.fn(), effects: vi.fn(),
}))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.source, createEdielMessageEvent: io.event }))
vi.mock('@/lib/ediel/operationalVerification', () => ({ buildSafeMasterdataProposal: vi.fn() }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.actor }))
vi.mock('@/lib/ediel/sources/receivedProdatMeterExchangeApplyGuard', () => ({ guardReceivedProdatMeterExchangeApply: io.guard }))
vi.mock('@/lib/ediel/core/receivedProdatApplicationObjects', () => ({ readReceivedProdatApplicationObjects: io.application }))
vi.mock('@/lib/ediel/core/receivedProdatFinalResponsePlan', () => ({ readReceivedProdatFinalResponsePlan: io.effects }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.apply } }))

function source(code: 'Z06'|'Z10', value: string, company = 'A') {
  const wire = raw([
    line('1','FIRST','1'), ['DTM',['354','15','806']], ...characteristic('Z13','E64'), ...characteristic('Z16','901',3),
    line('2','FIRST','2'), ...characteristic('Z16',value,3),
    line('3','SECOND'), ...characteristic('Z13','E64'), ...characteristic('Z16','901',3),
  ], code)
  const indices = tokenizeEdifact(wire).segments.flatMap((s, i) => s.raw.startsWith('LIN+') ? [i] : [])
  const [first, secondRegister, second] = indices
  io.source.mockResolvedValue({
    id: 'source', company_id: company, direction:'inbound', message_standard:'edifact', message_family:'PRODAT',
    message_code: code, raw_payload: wire, parsed_payload: { meterTimeFrame: '901' },
  })
  io.application.mockResolvedValue({ headerDecision:'accepted', objects: [
    { objectId:'FIRST', identityAgency:'89', applicationDecision:'accepted', registers:[{segmentIndex:first},{segmentIndex:secondRegister}] },
    { objectId:'SECOND', identityAgency:'89', applicationDecision:'accepted', registers:[{segmentIndex:second}] },
  ] })
  return { first, secondRegister, second }
}

const command = {actorUserId:'agent', edielMessageId:'source'}
const evidence = {note:'Kontrollerat mot nätets specifikation', registerMeanings:{'999':'Mätning för reservlast'}}
beforeEach(() => {
  vi.resetAllMocks()
  io.effects.mockResolvedValue(null)
  io.apply.mockResolvedValue({data:{applied:true, sourceMessageId:'source', appliedCount:1, objects:[{}]},error:null})
})

it.each(['Z06','Z10'] as const)('checks the second register from the original %s even on direct approval', async code => {
  for (const value of ['999','632','633','00201']) {
    source(code,value)
    await expect(approveSafeMasterdataChanges(command)).rejects.toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
    await expect(approveSafeMasterdataChanges({...command,note:'Utredning finns'})).rejects.toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
  }
  expect(io.event).not.toHaveBeenCalled()
  expect(io.apply).not.toHaveBeenCalled()
})

it('allows a known quarter-hour code and preserves the exchange guard', async () => {
  source('Z10','201')
  await expect(approveSafeMasterdataChanges(command)).resolves.toMatchObject({status:'applied'})
  expect(io.guard).toHaveBeenCalledOnce()
  expect(io.event).not.toHaveBeenCalled()
})

it('does not require another investigation for an unselected or already applied sibling', async () => {
  const {first,second} = source('Z06','632')
  await approveSafeMasterdataChanges({...command,objectLineIndices:[second]})
  expect(io.apply).toHaveBeenCalledWith('ediel_apply_reviewed_structure_objects_v2',expect.objectContaining({p_object_line_indices:[second]}))
  io.effects.mockResolvedValue({plans:[{effectKind:'structural',objectLineIndices:[first]}]})
  await approveSafeMasterdataChanges(command)
  expect(io.event).not.toHaveBeenCalled()
  expect(io.apply).toHaveBeenCalledTimes(2)
})

it('saves the investigation before applying, for the current company, register and actor only', async () => {
  const {first,secondRegister} = source('Z10','999')
  const result = await approveSafeMasterdataChanges({...command,...evidence,objectLineIndices:[first]})
  const investigations = [expect.objectContaining({
    objectId:'FIRST', lineIndex:first, registerLineIndex:secondRegister, code:'999', status:'unknown',
    reason:evidence.note, meaning:evidence.registerMeanings['999'], actorUserId:'agent', reviewedAt:expect.any(String),
  })]
  expect(io.event).toHaveBeenCalledWith(expect.objectContaining({
    eventCompanyId:'A', edielMessageId:'source', actorUserId:'agent', eventType:'manual_note',
    payload:expect.objectContaining({registerCodeInvestigations:investigations}),
  }))
  expect(io.event.mock.invocationCallOrder[0]).toBeLessThan(io.apply.mock.invocationCallOrder[0])
  expect(result).toMatchObject({registerCodeInvestigations:investigations})
  source('Z06','999','B')
  await expect(approveSafeMasterdataChanges(command)).rejects.toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
  source('Z10','999','C')
  io.actor.mockRejectedValueOnce(Error('ediel_tenant_actor_forbidden'))
  await expect(approveSafeMasterdataChanges({...command,...evidence})).rejects.toThrow('ediel_tenant_actor_forbidden')
  expect(io.actor).toHaveBeenLastCalledWith({companyId:'C',actorUserId:'agent',permission:'metering.write'})
  expect(io.apply).toHaveBeenCalledOnce()
  expect(io.event).toHaveBeenCalledOnce()
})

it('cannot commit when the investigation could not be recorded', async () => {
  source('Z06','999')
  io.event.mockRejectedValueOnce(Error('event_write_failed'))
  await expect(approveSafeMasterdataChanges({...command,...evidence})).rejects.toThrow('event_write_failed')
  expect(io.apply).not.toHaveBeenCalled()
})

it('does not request an investigation for a held sibling or mark it approved', async () => {
  const {first,secondRegister,second} = source('Z06','633')
  io.application.mockResolvedValueOnce({headerDecision:'accepted',objects:[
    {objectId:'FIRST',identityAgency:'89',applicationDecision:'held',registers:[{segmentIndex:first},{segmentIndex:secondRegister}]},
    {objectId:'SECOND',identityAgency:'89',applicationDecision:'accepted',registers:[{segmentIndex:second}]},
  ]})
  io.apply.mockResolvedValueOnce({data:{applied:true,sourceMessageId:'source',appliedCount:1,skippedCount:2,objects:[{}]},error:null})
  await expect(approveSafeMasterdataChanges(command)).resolves.toMatchObject({appliedCount:1,skippedCount:2})
  expect(io.event).not.toHaveBeenCalled()
})

it('does not let a different owner authorize the same register positions', async () => {
  const {first,secondRegister} = source('Z06','999')
  io.application.mockResolvedValueOnce({headerDecision:'accepted',objects:[
    {objectId:'SECOND',identityAgency:'89',applicationDecision:'accepted',registers:[{segmentIndex:first},{segmentIndex:secondRegister}]},
  ]})
  await expect(approveSafeMasterdataChanges({...command,...evidence})).rejects.toThrow('structural_apply_requested_scope_invalid')
  expect(io.event).not.toHaveBeenCalled()
  expect(io.apply).not.toHaveBeenCalled()
})
