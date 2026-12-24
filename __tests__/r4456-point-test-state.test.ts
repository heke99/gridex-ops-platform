// r4456: V32 G17
import { expect,it } from 'vitest'
import { pointTestState, type PointTest } from '@/lib/ediel/energySharing/pointTest'
const scope={participant:true,scopeDecision:'scope'}
const row:PointTest={company_id:'C',point_id:'P',case_id:'A',environment:'production',recorded_at:'2027-03-20T12:00Z',evidence:scope}
const report={...scope,process:'measurementAccess',pointFunction:'production',prodat:'E2SE7A',aperak:'E2SE7A',
  role:'DGI',purpose:'S19',minutes:15,decision:'result',reference:'ref'}
const review=(evidence:Record<string,unknown>)=>pointTestState({...row,evidence},'inmatning','2027-04-01')
it('never requires testing from everyone or before the April edition',()=>{
  expect(pointTestState(row,'inmatning','2027-03-31')).toBe('outside')
  expect(pointTestState(null,'inmatning','2027-04-01')).toBe('undecided')
  expect(review({...scope,participant:false})).toBe('outside')
  expect(review(scope)).toBe('watch')
})
it('observes a report only for the right point function and both guides',()=>{
  expect(review(report)).toBe('observed')
  for(const patch of [{pointFunction:'consumption'},{aperak:'E2SE6A'},{prodat:'E2SE6A'},{purpose:'S17'},{decision:''},{role:'DDQ'},{minutes:60}]){
    expect(review({...report,...patch})).toBe('held')
  }
})
