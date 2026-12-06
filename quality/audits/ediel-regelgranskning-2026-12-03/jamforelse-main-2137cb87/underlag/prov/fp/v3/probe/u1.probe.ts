import {appendFileSync,writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='<JMF>/fp/v3/probe/u1.out'
const sum=(r:any)=>({cls:r.validation.classification,aperak:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 erc:(r.ackPlan.aperakApplicationErrors??[]).map((e:any)=>`${e.ercCode??e.errorCode}/${e.fieldCode??e.aperakFieldCode}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const run=(name:string,m:any,date='2026-10-05')=>{let out;try{out=sum(runUtiltsRuntimeForMessage({...m,raw_payload:fix(m.raw_payload)},{referenceDate:date}))}catch(e:any){out='THROW '+e.message}
 appendFileSync(OUT,name+' => '+JSON.stringify(out)+'\n')}
it('u1',()=>{
 writeFileSync(OUT,'')
 const e=energyHandoffMessage('2026-10-05')
 appendFileSync(OUT,'E66 RAW: '+e.raw_payload!.replace(/\n/g,' ')+'\n')
 run('E66 baseline',e)
 run('E66 + NAD+DDK (262 X)',{...e,raw_payload:e.raw_payload!.replace("LIN+++","NAD+DDK+12345:SVK:260'\nLIN+++")})
 run('E66 + DTM+368 (532 X)',{...e,raw_payload:e.raw_payload!.replace("DTM+354","DTM+368:202610010000:203'\nDTM+354")})
 run('E66 no BPI',{...e,application_reference:null,raw_payload:e.raw_payload!.replace('++23-DDQ-E66-T++1','++++1')})
 run('E66 no 4343',{...e,raw_payload:e.raw_payload!.replace('+9+AB\'','+9\'')})
 run('E66 STS7 XX9',{...e,raw_payload:e.raw_payload!.replace("STS+7++E88::260'","STS+7++XX9::260'")})
},60000)
