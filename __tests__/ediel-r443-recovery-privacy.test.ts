import { expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { protectedCustomerNad } from '@/lib/ediel/operations/messages166'
import { POST } from '@/app/api/admin/ediel/recovery/route'
import { GET } from '@/app/api/admin/ediel/route-readiness/export/route'
import { publicSupportCase } from '@/lib/customer-cases/support'
import { sanitizeLogMetadata } from '@/lib/logging/redaction'

const io = vi.hoisted(() => ({ recover: vi.fn(), from: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-cases/db', () => ({createCustomerCase:vi.fn(),listCustomerCases:vi.fn()}))
vi.mock('@/lib/supabase/service', () => ({supabaseService:{from:io.from}}))
vi.mock('@/lib/admin/guards', () => ({requirePlatformAdminAccess:async()=>({})}))
vi.mock('@/lib/admin/apiGuards', () => ({requireAdminApiAccess:async()=>({guard:{companyId:'ALFA', userId:'operator'}})}))
vi.mock('@/lib/ediel/recovery/prodatRecovery', () => ({prepareAndQueueProdatRecovery:io.recover}))

const scope = {companyId:'ALFA', environment:'test', legalPartyId:'DDQ-A', caseId:'case', objectId:'point' as string, customer:'C'} as const
const proofs = ['NORTH','SOUTH'].map(grid=>({...scope, grid, at:'2027-07-01T00:00:00+02:00',reference:'fixture-'+grid,verified:true,value:'R19TEST'+grid}))
function render(grid:string, variant:'Z03L'|'Z03LK', proof:typeof proofs[number]){
  return protectedCustomerNad({...scope, grid, variant, alternateAllowed:true, ordinaryAbsent:true},proof,'Example')
}
function wire(){
  const segment=render('NORTH','Z03L',proofs[0])
  if(!segment?.includes('R19TESTNORTH::89')) throw Error('missing fixture segment')
  return segment
}
it.each(['Z03L','Z03LK'] as const)('R19 %s binds each candidate to its own grid for the same customer and point',variant=>{
  for(const candidate of proofs){
    const hits=proofs.map(proof=>render(candidate.grid,variant,proof)).filter(Boolean)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toContain('NAD+UD+'+candidate.value+'::89+')
    expect(render(candidate.grid,variant,{...candidate,objectId:'other'})).toBeNull()
  }
})
it('R19 excludes raw segments in structured metadata and in the public support projection',()=>{
  const metadata={raw_payload:wire(),caseCode:'T.09'}
  expect(sanitizeLogMetadata(metadata)).toEqual({raw_payload:'[REDACTED]',caseCode:'T.09'})
  const result=publicSupportCase({id:'ticket',title:'T.09',metadata} as unknown as Parameters<typeof publicSupportCase>[0])
  expect(result.title).toBe('T.09')
  expect(JSON.stringify(result)).not.toContain('R19TEST')
})
it('R19 Ediel readiness CSV does not select or emit an extra wire column',async()=>{
  const q={select:vi.fn(), order:vi.fn(),limit:vi.fn()}
  q.select.mockReturnValue(q)
  q.order.mockReturnValue(q)
  q.limit.mockResolvedValue({data:[{actor_name:'SyntheticGrid',raw_payload:wire()}],error:null})
  io.from.mockReturnValueOnce(q)
  const response=await GET()
  expect(io.from).toHaveBeenCalledWith('gridex_route_readiness_v')
  expect(q.select.mock.calls[0][0].split(',')).not.toContain('raw_payload')
  expect(response.status).toBe(200)
  const csv=await response.text()
  expect(csv).toContain('SyntheticGrid')
  expect(csv).not.toContain('R19TEST')
})
// Inject a synthetic upstream exception. This does not assert that a real provider echoes the segment.
it('R19 PRODAT recovery excludes F227 in the API reply and general log if the upstream error echoes a wire segment',async()=>{
  const id=(n:number)=>'aaaa0000-0000-4000-8000-00000000000'+n
  const body={originalMessageId:id(1),operationId:id(2),sourceAckMessageId:id(3),correctedRawPayload:wire()}
  io.recover.mockRejectedValueOnce(new Error('PRODAT correction failed '+body.correctedRawPayload))
  const log=vi.spyOn(console,'error').mockImplementation(()=>{})
  try{
    const response=await POST(new NextRequest('https://example.invalid/recovery',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}))
    expect(io.recover).toHaveBeenCalledWith({...body,companyId:'ALFA',actorUserId:'operator'})
    expect(response.status).toBe(500)
    const result=await response.json()
    expect(result.code).toBe('ediel_prodat_recovery_failed')
    expect(JSON.stringify(result)).not.toContain('R19TEST')
    expect(log).toHaveBeenCalledWith('[ediel-prodat-recovery] failed',expect.objectContaining({traceId:result.trace_id,originalMessageId:id(1)}))
    expect(JSON.stringify(log.mock.calls)).not.toContain('R19TEST')
  }finally{log.mockRestore()}
})
