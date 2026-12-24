// r4456: NY.05 NY.29 F04 F05 F07 F08 F19
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { measureUtiltsCodes } from '@/lib/ediel/utilts/measureCodes'
import { edielRuleLogRows } from '@/lib/ediel/measurement/loggMatning'

const record = vi.hoisted(()=>vi.fn())
vi.mock('@/lib/ediel/reviews/ruleReviewStore',()=>({ recordRuleReview:record }))
vi.mock('@/lib/ediel/db',()=>({}))
vi.mock('@/lib/supabase/tenantDb',()=>({}))
const raw_payload="UNB+UNOC:3+10001+10002+270401:1010+R1'UNH+R1+UTILTS:D:02B:UN:E5SE5A'BGM+E66::260+DOC+9+AB'NAD+MS+10001:SVK:260'NAD+MR+10002:SVK:260'NAD+DDQ'IDE+24+PRIVATE'STS+7++E23::999'SEQ++1'QTY+42:0'UNT+10+R1'UNZ+1+R1'"
const message={id:'M',company_id:'A',direction:'inbound',environment:'test',message_code:'E66',message_family:'UTILTS',
  raw_payload,message_received_at:'2027-03-31T22:00Z',application_reference:'23-DDQ-E66-T'} as EdielMessageRow
beforeEach(()=>record.mockReset())
it('records all would-be answers and one stable task key per message and company',async()=>{
  for(const company_id of ['A','B','C','A']){
    const measured=await measureUtiltsCodes({...message,company_id})
    const rows=edielRuleLogRows({message,measuredAt:'now',bedomda:[],underkanda:measured})
    expect(rows.map(r=>r.error_code)).toEqual(['223 APERAK 42'])
  }
  expect(record).toHaveBeenCalledTimes(4)
  expect(record.mock.calls.map(([company,,review])=>[company,review.ruleId,review.subjectType,review.subjectKey])).toEqual(
    ['A','B','C','A'].map(c=>[c,'NY.05','utilts_code_review','M']))
  expect(JSON.stringify(record.mock.calls)).not.toContain('PRIVATE')
})
it('skips answered messages and outbound traffic',async()=>{
  for(const patch of [{acknowledged_at:'2027-04-02'},{aperak_status:'sent'},{utilts_err_status:'sent'},{ack_outcome:'positive'},{direction:'outbound'}]){
    expect(await measureUtiltsCodes({...message,...patch} as EdielMessageRow)).toEqual([])
  }
  expect(record).not.toHaveBeenCalled()
})
it('keeps logging on task failure and does not change the original',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{})
  try {
    record.mockRejectedValueOnce(Error('test'))
    expect(await measureUtiltsCodes(Object.freeze({...message}))).toHaveLength(1)
    expect(warn).toHaveBeenCalled()
  } finally {warn.mockRestore()}
})
it('accepts a matching role and a normal observation without opening a task',async()=>{
  expect(await measureUtiltsCodes({...message,application_reference:'23-DGI-E66-T',raw_payload:raw_payload.replace('E23::999','E23::260').replace('NAD+DDQ','NAD+DGI').replace('42:0','136:1')})).toEqual([])
  expect(record).not.toHaveBeenCalled()
})

it('does not infer absence of an agreement from an unexpected reason',async()=>{
  const results=await measureUtiltsCodes({...message,raw_payload:raw_payload.replace('E23::999','E23::260')})
  expect(results.map(x=>x.vidFel)).toEqual([])
  expect(record.mock.calls[0][2].outcome.findings[0]).toMatchObject({field:'223',status:'review',response:null})
})

it.each([
  ["SEQ++1'QTY+42:7", '521'],
  ["DTM+354:60:806'SEQ++1'QTY+136:2", '508'],
])('keeps an unproven E66 condition in the log only (%s)', async (body,field) => {
  const raw = raw_payload.replace("STS+7++E23::999'SEQ++1'QTY+42:0", body.replace('SEQ++', "STS+7++E88::260'SEQ++"))
    .replace('UNT+10', field === '508' ? 'UNT+11' : 'UNT+10')
  expect(await measureUtiltsCodes({...message,raw_payload:raw})).toEqual([])
  expect(record).toHaveBeenCalledOnce()
  expect(record.mock.calls[0][2]).toMatchObject({
    status:'observed',outcome:{mode:'logg',findings:[{field,status:'review',response:null}]},
  })
})

it('only counts the error as a possible rejection when a review comes first', async () => {
  const raw = raw_payload.replace("STS+7++E23::999'SEQ++1'QTY+42:0", "DTM+354:60:806'STS+7++E88::260'SEQ++1'QTY+220:2")
    .replace('UNT+10','UNT+11')
  expect(await measureUtiltsCodes({...message,raw_payload:raw})).toEqual([{ruleId:'UTILTS-F05-V1',vidFel:'527 APERAK 41'}])
  expect(record).toHaveBeenCalledOnce()
  expect(record.mock.calls[0][2]).toMatchObject({
    status:'action_required',outcome:{findings:[
      {field:'508',status:'review',response:null},
      {field:'527',status:'error',response:'APERAK 41'},
    ]},
  })
})
