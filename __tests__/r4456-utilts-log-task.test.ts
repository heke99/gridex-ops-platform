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
    expect(rows.map(r=>r.error_code)).toEqual(expect.arrayContaining(['223 APERAK 42','521 UTILTS-ERR E97']))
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
    expect(await measureUtiltsCodes(Object.freeze({...message}))).toHaveLength(2)
    expect(warn).toHaveBeenCalled()
  } finally {warn.mockRestore()}
})
it('accepts a matching role and a normal observation without opening a task',async()=>{
  expect(await measureUtiltsCodes({...message,application_reference:'23-DGI-E66-T',raw_payload:raw_payload.replace('E23::999','E23::260').replace('NAD+DDQ','NAD+DGI').replace('42:0','136:1')})).toEqual([])
  expect(record).not.toHaveBeenCalled()
})

it('does not infer absence of an agreement from an unexpected reason',async()=>{
  const results=await measureUtiltsCodes({...message,raw_payload:raw_payload.replace('E23::999','E23::260')})
  expect(results.map(x=>x.vidFel)).toEqual(['521 UTILTS-ERR E97'])
  expect(record.mock.calls[0][2].outcome.findings[0]).toMatchObject({field:'223',status:'review',response:null})
})
