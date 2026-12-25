// r4456: F07 NY.29
import { expect,it,vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { scheduleUtiltsCodeReview } from '@/lib/ediel/utilts/scheduleCodeReview'
const mock=vi.hoisted(()=>({after:vi.fn(),measure:vi.fn(),write:vi.fn()}))
vi.mock('next/server',()=>({after:mock.after}))
vi.mock('@/lib/ediel/utilts/measureCodes',()=>({measureUtiltsCodes:mock.measure}))
vi.mock('@/lib/ediel/measurement/loggMatning',()=>({recordRuntimeRuleLog:mock.write}))
it('returns before parsing or database access even when the logging database fails',async()=>{
  const warn=vi.spyOn(console,'warn').mockImplementation(()=>{})
  try{
    mock.measure.mockResolvedValue([{ruleId:'UTILTS-F07-V1',vidFel:'208 APERAK 42'}])
    mock.write.mockRejectedValue(new Error('offline'))
    expect(scheduleUtiltsCodeReview({id:'m'} as EdielMessageRow)).toBeUndefined()
    expect(mock.measure).not.toHaveBeenCalled()
    expect(mock.write).not.toHaveBeenCalled()
    await expect(mock.after.mock.calls[0][0]()).resolves.toBeUndefined()
    expect(mock.write).toHaveBeenCalledOnce()
    expect(warn).toHaveBeenCalledOnce()
  } finally {warn.mockRestore()}
})
