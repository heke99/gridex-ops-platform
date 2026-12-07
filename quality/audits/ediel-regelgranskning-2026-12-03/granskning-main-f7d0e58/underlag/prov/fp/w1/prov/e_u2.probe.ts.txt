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
it('u2',()=>{
 writeFileSync(OUT,'')
 for(const D1 of ['2026-11-05','2026-12-07']){
 const e=energyHandoffMessage(D1); const E=(n:string,m:any)=>run(D1+' E66 '+n,m,D1)
 E('base',e); appendFileSync(OUT,e.raw_payload.split('\n').filter((l:string)=>l.startsWith('DTM')).join(' ')+'\n')
 E('209 bad GS1',rep(e,'735999260731000007','735999260731000008'))
 E('209 3055 ZZ',rep(e,'735999260731000007::9','735999260731000007::ZZ'))
 E('209 3055 89 nonGS1',rep(e,'735999260731000007::9','ABC123::89'))
 E('LOC172 3227 171',rep(e,'LOC+172+','LOC+171+'))
 E('LIN 3055 89',rep(e,'8716867000030:::9','8716867000030:::89'))
 E('LIN 7140 other',rep(e,'8716867000030','8716867000047'))
 E('SEQ blank',rep(e,"SEQ++1'","SEQ++'"))
 E('+RFF SE bad GS1',rep(e,"SEQ++1'","SEQ++1'\nRFF+SE:735999260731000008'"))
 E('+RFF XX',rep(e,"SEQ++1'","SEQ++1'\nRFF+XX:ABC'"))
 E('+RFF AES blank',rep(e,"SEQ++1'","SEQ++1'\nRFF+AES:'"))
 E('+RFF MG blank',rep(e,"SEQ++1'","SEQ++1'\nRFF+MG:'"))
 E('QTY 6063 999',rep(e,"QTY+136:500'","QTY+999:500'"))
 E('223 Z99',rep(e,'STS+7++E88::260','STS+7++Z99::260'))
 E('223 E88 3055 9',rep(e,'STS+7++E88::260','STS+7++E88::9'))
 E('513 E99',rep(e,'CAV+E17::260','CAV+E99::260'))
 E('513 3055 9',rep(e,'CAV+E17::260','CAV+E17::9'))
 E('CCI E12 3055 9',rep(e,'CCI+++E12::260','CCI+++E12::9'))
 E('508 2379 999',rep(e,'DTM+354:15:806','DTM+354:15:999'))
 E('508 806 v30',rep(e,'DTM+354:15:806','DTM+354:30:806'))
 E('508 801 v15',rep(e,'DTM+354:15:806','DTM+354:15:801'))
 E('520 99',rep(e,/STS\+7\+\+21::260'/,"STS+8++99::260'"))
 E('obs STS 9015=9',rep(e,/STS\+7\+\+21::260'/,"STS+9++21::260'"))
 E('obs DTM 2005 598',rep(e,/DTM\+597:(\d{8})0000:203'\nSTS/,"DTM+598:$10000:203'\nSTS"))
 E('obs DTM 102',rep(e,/DTM\+597:(\d{8})0000:203'\nSTS/,"DTM+597:$1:102'\nSTS"))
 E('obs DTM future',rep(e,/DTM\+597:(\d{8})0000:203'\nSTS/,"DTM+597:202712010000:203'\nSTS"))
 E('+CCI E07 bad',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++E07::260'\nCAV+E99::260'"))
 E('+CCI E22 bad',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++E22::260'\nCAV+E99::260'"))
 E('+CCI E22 3055 9',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++E22::9'\nCAV+E26::9'"))
 E('+CCI E22 ok',rep(e,/STS\+7\+\+21::260'/,"STS+7++21::260'\nCCI+++E22::260'\nCAV+E26::260'"))
 E('+RFF TN',rep(e,"MEA+AAZ++KWH'","MEA+AAZ++KWH'\nRFF+TN:LI123'"))
 E('+RFF XX 226',rep(e,"MEA+AAZ++KWH'","MEA+AAZ++KWH'\nRFF+XX:LI123'"))
 E('+RFF TN blank',rep(e,"MEA+AAZ++KWH'","MEA+AAZ++KWH'\nRFF+TN:'"))
 E('324 future',rep(rep(e,/DTM\+324:\d+:719/,'DTM+324:202712010000202712010015:719'),/DTM\+597:(\d+):203'\nDTM\+354/,"DTM+597:202712010020:203'\nDTM+354"))
 E('512 future',rep(e,/DTM\+597:(\d+):203'\nDTM\+354/,"DTM+597:202712010020:203'\nDTM+354"))
 }
})
