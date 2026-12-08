// Prov: V29-S19-05 – mottagen S19 i 26.A-profil (E2SE6A) (WT f7d0e58)
import {writeFileSync} from 'node:fs'
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {raw,line,characteristic,type Parts} from '@/__tests__/fixtures/prodat-register'
import {head,source} from '@/__tests__/fixtures/prodat-identity'
const point='735123456789012345'
const obj=(reason:string):Parts[]=>[line('1',point,undefined,'9'),['DTM',['92','202610010000','203']],...characteristic('Z13',reason),...characteristic('Z04','Z01'),
 ['RFF',['LI','CASE']],['RFF',['Z05','NET']],['RFF',['ANJ','AGREEMENT']],['NAD','UD',['001','','89'],'','Synthetic','Street','City','','12345','SE'],['NAD','Z02',['54321','160','SVK'],'','','','','','','SE']]
it('s19',()=>{
 const o:Record<string,unknown>={}
 for(const [code,reason] of [['Z03','Z22'],['Z03','S19'],['Z04','S19'],['Z14','S19'],['Z13','S19']]){
  try{const wire=raw([...head(),...obj(reason)],code),d=resolveCanonicalRuntimeDecision(source(wire,code))
   o[`${code}/${reason}`]={syntax:d.syntaxDecision,app:d.applicationDecision,plan:d.responsePlan.map((p:any)=>({f:p.family,o:p.outcome,e:(p.applicationErrors??[]).map((e:any)=>`${e.ercCode}/${e.fieldCode}/${e.text}`)})),issues:(d.issues??[]).slice(0,4).map((i:any)=>i.code??i)}}
  catch(e:any){o[`${code}/${reason}`]='THROW '+e.message}}
 writeFileSync('granskning2/A/prov/s19.out.json',JSON.stringify(o,null,1))
})
