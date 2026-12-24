// r4456: Q2, SV.10
import { expect, it, vi } from 'vitest'
import { reviewMissingNetworkStart } from '@/lib/ediel/operations/missingNetworkStart'
const record=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/ediel/reviews/ruleReviewStore',()=>({ recordRuleReview:record }))
const basis={code:'Z13',mode:'V',companyId:'A',environment:'test',assignmentId:'X',permissionId:'P',requestTiming:{networkStart:null}} as const
it('records the ordinary V task only for a missing network date, with an idempotent tenant key',async()=>{
  for(const companyId of ['A','B','C','A']) await reviewMissingNetworkStart({...basis,companyId})
  expect(record.mock.calls.map(([company,,item])=>[company,item.subjectKey,item.status])).toEqual(['A','B','C','A'].map(c=>[c,'P','action_required']))
  await reviewMissingNetworkStart({...basis,mode:'VH'})
  await reviewMissingNetworkStart({...basis,code:'Z18'})
  await reviewMissingNetworkStart({...basis,requestTiming:{networkStart:'2027-01-01'}})
  expect(record).toHaveBeenCalledTimes(4)
})
it('never changes the permission decision if recording fails',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{})
  try{
    record.mockRejectedValueOnce(Error('test'))
    await expect(reviewMissingNetworkStart(basis)).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledOnce()
  } finally {warn.mockRestore()}
})
