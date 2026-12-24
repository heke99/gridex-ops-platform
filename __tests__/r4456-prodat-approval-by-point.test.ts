// r4456: NY.19, NY.60. Stored receipt IO is synthetic. The source binding,
// effect plan, original qualification and APERAK renderer are the real ones.
import { beforeEach, expect, it, vi } from 'vitest'
import { createReceivedProdatStructuralAcks } from '@/lib/ediel/flows/receivedProdatStructuralAcks'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { evidenceHash } from '@/lib/ediel/utilts/durableSourceDiscovery'
import { prodatFixtureRegistryResolution as basis } from './helpers/prodatInboundSourceFixture'
import { head, source } from './fixtures/prodat-identity'
import { line, raw } from './fixtures/prodat-register'

const io = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn(), prior: vi.fn(), save: vi.fn(), outbox: vi.fn(), actor: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {rpc: io.rpc} }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.read }))
vi.mock('@/lib/ediel/core/ackDraftSource', () => ({ readExistingAckBeforeDraft: io.prior }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: io.actor }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.save }))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: io.outbox }))
const id = (n: number) => '12800000-0000-4000-8000-' + String(n).padStart(12, '0')
beforeEach(() => {
  vi.resetAllMocks()
  io.prior.mockResolvedValue(null)
  io.save.mockResolvedValue({id: id(90)})
})

for (const code of ['Z06', 'Z10']) it.each([1, 2, 3])('12.8 ' + code + ' approved one point at a time in company %s', async n => {
  const companyId = id(n)
  const wire = raw([...head(), line('1','A',undefined,'9'), ['RFF',['LI','OWN-A']],
    line('2','B',undefined,'9'), ['RFF',['LI','OWN-B']]], code).replace('+S+R+', '+12345:14+54321:14+').replace("23-DDQ-PRODAT'", "23-DDQ-PRODAT++1++1'")
  const message = {...source(wire,code), company_id:companyId, id:id(n+10)}
  const input = {companyId, actorUserId:id(n+20), sourceMessageId:message.id}
  const indices = tokenizeEdifact(wire).segments.filter(s => s.tag === 'LIN').map(s => s.index)
  const committed = new Set<number>()
  let wholeAvailable = false
  io.read.mockResolvedValue(message)
  io.rpc.mockImplementation((name: string, args: {p_company_id:string;p_object_line_indices:number[] | null}) => {
    expect(args.p_company_id).toBe(companyId)
    if (name === 'ediel_read_source_rule_pack_basis_v1') return {error:null, data:{version:1,sourceMessage:message,
      sourceRulePackEvidence:{...basis,snapshot:{...basis.snapshot,profileKey:basis.profileKey,profileVersionId:basis.messageProfileId,
        version:basis.version,checksum:basis.sourceHash}}}}
    expect(name).toBe('ediel_read_prodat_structural_final_response_v1')
    if (!args.p_object_line_indices && !wholeAvailable) return {abortSignal:async () => ({error:null,data:null})}
    const objects = indices.map((lineIndex,i) => ({lineIndex,registerLineIndices:[lineIndex],id:i?'B':'A',li:i?'OWN-B':'OWN-A',
      outcome:committed.has(lineIndex) && (!args.p_object_line_indices || args.p_object_line_indices.includes(lineIndex))?'positive':'held'}))
    const applied = objects.filter(o => o.outcome === 'positive')
    const responseFacet = {version:1,sourcePayloadHash:evidenceHash(wire),objects,assessmentId:id(40),
      responses:applied.map(({id,li,lineIndex}) => ({scope:'object',id,li,lineIndex,ercCode:'100',fieldCode:null,text:'OK'})),
      effectScopes:applied.map(({lineIndex}) => ({lineIndex,canonicalAssessmentId:id(40),objectAssessmentId:id(50+lineIndex),appliedAt:'2026-10-01T01:00:00Z'}))}
    return {abortSignal:async () => ({error:null,data:{version:1,sourceMessage:message,responseFacet}})}
  })
  const choose = (lineIndex: number) => createReceivedProdatStructuralAcks({...input, objectLineIndices:[lineIndex]})
  await expect(choose(indices[1]+1)).rejects.toThrow('prodat_structural_response_scope_required')
  await expect(createReceivedProdatStructuralAcks({...input,companyId:id(4)})).rejects.toThrow('prodat_structural_response_source_required')
  committed.add(indices[1])
  await expect(choose(indices[1])).rejects.toThrow('prodat_structural_response_own_effect_unavailable')
  wholeAvailable = true
  await expect(choose(indices[1])).resolves.toEqual([])
  expect(io.save).not.toHaveBeenCalled()
  expect(io.outbox).not.toHaveBeenCalled()
  committed.add(indices[0])
  expect(await choose(indices[0])).toEqual([id(90)])
  expect(io.save).toHaveBeenCalledTimes(1)
  const reply = io.save.mock.calls[0][0].draft.rawPayload
  expect(reply).toContain('BGM+++34')
  expect(reply.match(/ERC\+100/g)).toHaveLength(2)
  expect(reply).toContain('RFF+LI:OWN-A')
  expect(reply).toContain('RFF+LI:OWN-B')
  expect(io.outbox).toHaveBeenCalledTimes(1)
  io.prior.mockResolvedValue({id:id(90),ack_outcome:'positive'})
  expect(await choose(indices[1])).toEqual([id(90)])
  expect(io.save).toHaveBeenCalledTimes(1)
})
