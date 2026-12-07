// Prov: V15-UK-*, V45-PORTAL-G09, UA-311-LUCKA mot runUtiltsRuntimeForMessage (WT f7d0e58)
import {writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
const OUT='granskning2/A/prov/utilts.out.txt'
const sum=(r:any)=>({cls:r.validation.classification,aperak:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 erc:(r.ackPlan.aperakApplicationErrors??[]).map((e:any)=>`${e.ercCode??e.errorCode}/${e.fieldCode??e.aperakFieldCode}`),
 issues:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.kind}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
// Bygg en E66 med en IDE: period, upplösning, registreringstid och observationer
const base=energyHandoffMessage('2026-10-05')
const head=base.raw_payload!.split('\n').slice(0,base.raw_payload!.split('\n').findIndex(l=>l.startsWith('SEQ+')))
const mk=(o:{period?:string|null,fmt?:string,reg?:string|null,res?:string|null,obs?:string[][],extraIde?:string[]})=>{
 let h=head.map(l=>l)
 h=h.map(l=>l.startsWith('DTM+324')?(o.period===null?'':`DTM+324:${o.period??'202607010000202607010015'}:${o.fmt??'719'}'`):l)
 h=h.map(l=>l.startsWith('DTM+597')?(o.reg===null?'':`DTM+597:${o.reg??'202607010020'}:203'`):l)
 h=h.map(l=>l.startsWith('DTM+354')?(o.res===null?'':`DTM+354:${o.res??'15:806'}'`):l)
 h=h.filter(l=>l!=='')
 const obs=(o.obs??[["QTY+136:500'","DTM+597:202607010000:203'","STS+7++21::260'"]])
 const body:string[]=[];obs.forEach((s,i)=>{body.push(`SEQ++${i+1}'`,...s)})
 const raw=[...h,...body,...(o.extraIde??[])]
 const unh=raw.findIndex(l=>l.startsWith('UNH'));raw.push(`UNT+${raw.length-unh+1}+1'`,"UNZ+1+260831181101'")
 return {...base,raw_payload:raw.join('\n')}
}
const q=(n:number,v='500')=>Array.from({length:n},()=>[`QTY+136:${v}'`])
const lines:string[]=[]
const run=(k:string,m:any)=>{let r;try{r=sum(runUtiltsRuntimeForMessage(m,{referenceDate:'2026-10-05'}))}catch(e:any){r='THROW '+e.message};lines.push(k+' => '+JSON.stringify(r))}
it('utilts',()=>{
 run('bas',mk({}))
 run('bas_utan_597obs',mk({obs:q(1)}))
 // DELINTERVALL
 run('delint_20min_1obs',mk({period:'202607010000202607010020',obs:q(1)}))
 run('delint_20min_2obs',mk({period:'202607010000202607010020',obs:q(2)}))
 run('delint_60res_15min',mk({res:'60:806',obs:q(1)}))
 // PERIODFÄLT
 run('period_saknas',mk({period:null,obs:q(1)}))
 run('period_fmt203',mk({period:'202607010000',fmt:'203',obs:q(1)}))
 run('period_start_lika_slut',mk({period:'202607010000202607010000',obs:q(1)}))
 run('period_start_efter_slut',mk({period:'202607010015202607010000',obs:q(1)}))
 run('period_ogiltigt_datum',mk({period:'202602300000202602300015',reg:'202602300020',obs:q(1)}))
 // REGTID
 run('regtid_fore_slut',mk({reg:'202607010010',obs:q(1)}))
 run('regtid_lika_slut',mk({reg:'202607010015',obs:q(1)}))
 run('regtid_saknas',mk({reg:null,obs:q(1)}))
 // QTYANTAL
 run('antal_30min_1',mk({period:'202607010000202607010030',reg:'202607010030',obs:q(1)}))
 run('antal_30min_2',mk({period:'202607010000202607010030',reg:'202607010030',obs:q(2)}))
 run('antal_30min_3',mk({period:'202607010000202607010030',reg:'202607010030',obs:q(3)}))
 run('antal_noll_varde',mk({obs:q(1,'0')}))
 // NULL
 run('null_med_46',mk({obs:[["QTY+136:NULL'","STS+8+46'"]]}))
 run('null_utan_46',mk({obs:[["QTY+136:NULL'"]]}))
 run('null_med_21',mk({obs:[["QTY+136:NULL'","STS+8+21'"]]}))
 // UPPLÖSNINGSFORMAT
 run('res_15_807',mk({res:'15:807',obs:q(1)}))
 run('res_PT15M_806',mk({res:'PT15M:806',obs:q(1)}))
 run('res_15_802',mk({res:'15:802',obs:q(1)}))
 run('res_saknas',mk({res:null,obs:q(1)}))
 run('res_1_804_kvart',mk({res:'1:804',obs:q(1)}))
 // TIMAVTAL
 run('tim_60_806_1h',mk({period:'202607010000202607010100',reg:'202607010100',res:'60:806',obs:q(1)}))
 run('tim_60_806_2h',mk({period:'202607010000202607010200',reg:'202607010200',res:'60:806',obs:q(2)}))
 // V45-PORTAL-G09: dygn kvart, bara 22 timmar (88 obs)
 run('g09_dygn_88',mk({period:'202607010000202607020000',reg:'202607020000',obs:q(88)}))
 run('g09_dygn_96',mk({period:'202607010000202607020000',reg:'202607020000',obs:q(96)}))
 // UA-311: huvudfel
 run('ua311_4343_saknas',{...base,raw_payload:base.raw_payload!.replace('+9+AB\'','+9\'')})
 run('ua311_4343_fel',{...base,raw_payload:base.raw_payload!.replace('+9+AB\'','+9+XX\'')})
 run('ua311_dtm137_saknas',{...base,raw_payload:base.raw_payload!.replace(/DTM\+137:[0-9]+:203'\n/,'')})
 writeFileSync(OUT,lines.join('\n')+'\n')
})
