import {writeFileSync} from 'node:fs'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
it('dump',()=>{
 const e=energyHandoffMessage('2026-10-05'); const s=s02PlanningFixture({company:'t',transactions:[{reference:'A',point:'735999260731000007',quantity:5}]})
 writeFileSync(process.env.OUTF!, 'E66\n'+e.raw_payload+'\nMETA '+JSON.stringify({...e,raw_payload:undefined})+'\nS02\n'+s.raw_payload+'\nMETA '+JSON.stringify({...s,raw_payload:undefined}))
})
