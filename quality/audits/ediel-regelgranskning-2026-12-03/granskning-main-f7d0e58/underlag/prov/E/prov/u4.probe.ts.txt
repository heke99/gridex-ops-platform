import {appendFileSync,writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT=process.env.OUTF!
const sum=(r:any)=>({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 erc:(r.ackPlan.aperakApplicationErrors??[]).map((e:any)=>`${e.ercCode??e.errorCode}/${e.fieldCode??e.aperakFieldCode}/${e.text??''}`),
 iss:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.kind[0]}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const run=(name:string,m:any,date:string)=>{let out;try{out=sum(runUtiltsRuntimeForMessage({...m,raw_payload:fix(m.raw_payload)},{referenceDate:date}))}catch(e:any){out='THROW '+e.message}
 appendFileSync(OUT,name+' => '+JSON.stringify(out)+'\n')}
const rep=(m:any,a:string|RegExp,b:string)=>{const r=m.raw_payload.replace(a,b); if(r===m.raw_payload) appendFileSync(OUT,'!!NOCHANGE '+a+'\n'); return {...m,raw_payload:r}}
const rm=(m:any,seg:string)=>({...m,raw_payload:m.raw_payload.split('\n').filter((l:string)=>!l.startsWith(seg)).join('\n')})
const mk=(code:string,bpi:string,mks:string,body:string[],bgm?:string)=>({id:'p-'+code,company_id:'t',environment:'test',direction:'inbound',message_family:'UTILTS',message_code:code,message_standard:'edifact',
 message_version:'E5SE5A',application_reference:bpi,message_received_at:'2026-11-05T20:00:00Z',created_at:'2026-11-05T20:00:00Z',parsed_payload:{utiltsTransactionMatches:[{transactionReference:code+'TX1',externalGridAreaId:'TES',externalMeteringPointId:'735999260731000007',meteringPointId:'mp',gridOwnerId:'grid',gridAreaId:'ga',matchStatus:'matched'}]},validation_report:null,metering_point_id:null,business_match_status:'matched',
 raw_payload:["UNA:+.? '",`UNB+UNOC:3+91100:ZZ+21660:ZZ+261105:1811+P${code}++${bpi}++1'`,"UNH+1+UTILTS:D:02B:UN:E5SE5A'",bgm??`BGM+${code}${code.startsWith('S')?':SVK:260':'::260'}+DOC${code}1+9+AB'`,
 "DTM+137:202611051811:203'","DTM+735:?+0100:406'",`MKS+23+${mks}::260'`,"NAD+MS+91100:SVK:260'","NAD+MR+21660:SVK:260'","NAD+DDQ'",...body,"UNT+1+1'","UNZ+1+P"+code+"'"].join('\n')})
it('u4',()=>{
 writeFileSync(OUT,'')
 const D='2026-11-05'; const e=energyHandoffMessage(D); const E=(n:string,m:any)=>run('E66 '+n,m,D)
 const r175=(v:string)=>rep(e,"LOC+172+735999260731000007::9'","LOC+175+"+v+"'")
 E('533 ok',r175('735999260731000007::9'))
 E('533 bad GS1',r175('735999260731000008::9'))
 E('533 agency ZZ',r175('735999260731000007::ZZ'))
 E('533 blank',r175('::9'))
 E('533 89 any',r175('RO-123::89'))
 E('512 2005 598',rep(e,/DTM\+597:(\d+):203'\nDTM\+354/,"DTM+598:$1:203'\nDTM+354"))
 E('SG12 CCI Z99',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++Z99::260'\nCAV+E12::260'"))
 E('SG12 CCI E07 3055 9',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++E07::9'\nCAV+E12::260'"))
 E('SG12 CAV E07 3055 9',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++E07::260'\nCAV+E12::9'"))
 const s=s02PlanningFixture({company:'t',transactions:[{reference:'A',point:'735999260731000007',quantity:5}]}); const S=(n:string,m:any)=>run('S02 '+n,m,'2026-10-01')
 S('245 2005 325',rep(s,'DTM+324:','DTM+325:'))
 S('PIA forbidden?',s)
})
