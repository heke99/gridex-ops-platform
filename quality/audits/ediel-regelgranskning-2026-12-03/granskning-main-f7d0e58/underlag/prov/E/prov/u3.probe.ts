import {appendFileSync,writeFileSync} from 'node:fs'
import {validateEdifactSyntax} from '@/lib/ediel/core/syntaxValidator'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
const OUT=process.env.OUTF!
it('u3',()=>{
 writeFileSync(OUT,'')
 const e=energyHandoffMessage('2026-11-05')
 for(const [n,a,b] of [['base','',''],['0065 UTILTX','UTILTS:D:02B','UTILTX:D:02B'],['0052 S','UTILTS:D:02B','UTILTS:S:02B'],['0054 01B','UTILTS:D:02B','UTILTS:D:01B'],['0051 XX','02B:UN:','02B:XX:'],['0057 E5SE4A','E5SE5A','E5SE4A'],['0057 E5SE9Z','E5SE5A','E5SE9Z'],['0057 missing',':E5SE5A',''],['0026 bogus','23-DDQ-E66-T','23-DDQ-XXX-T'],['0026 missing','++23-DDQ-E66-T++1','++++1'],['APERAK no BGM','BGM+E66::260+GRIDEX2607E66MSG001+9+AB\'\n','']] as const){
  const raw=a?e.raw_payload!.replace(a,b):e.raw_payload!
  let o:any; try{const r:any=validateEdifactSyntax({...e,raw_payload:raw,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null} as any); o={ok:r.ok,g:r.grammarQualification,iss:(r.issues??[]).filter((i:any)=>i.severity==='error').map((i:any)=>i.code).slice(0,4)}}catch(x:any){o='THROW '+x.message}
  appendFileSync(OUT,n+' => '+JSON.stringify(o)+'\n')
 }
})
