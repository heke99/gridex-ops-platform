import {appendFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
const OUT='<JMF>/F/probe/out5.txt'
const sum=(r:any)=>({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 iss:r.validation.issues.map((i:any)=>`${i.severity[0]}:${i.kind[0]}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const msg=(code:string,bpi:string,mks:string,body:string[])=>({id:'p4-'+code,company_id:'t',environment:'test',direction:'inbound',message_family:'UTILTS',message_code:code,message_standard:'edifact',
 message_version:'E5SE5A',application_reference:bpi,message_received_at:'2026-11-05T20:00:00Z',created_at:'2026-11-05T20:00:00Z',parsed_payload:{utiltsTransactionMatches:[{transactionReference:code+'TX1',externalGridAreaId:'TES',externalMeteringPointId:code==='S07'?'735999260731000007':null,meteringPointId:code==='S07'?'mp':null,gridOwnerId:'grid',gridAreaId:'ga',matchStatus:'matched'}]},validation_report:null,metering_point_id:null,business_match_status:'matched',
 raw_payload:["UNA:+.? '",`UNB+UNOC:3+91100:ZZ+21660:ZZ+261105:1811+P4${code}++${bpi}++1'`,"UNH+1+UTILTS:D:02B:UN:E5SE5A'",`BGM+${code}${code.startsWith('S')?':SVK:260':'::260'}+DOC${code}1+9+AB'`,
 "DTM+137:202611051811:203'","DTM+735:?+0100:406'",`MKS+23+${mks}::260'`,"NAD+MS+91100:SVK:260'","NAD+MR+21660:SVK:260'","NAD+DDQ'",...body,"UNT+1+1'","UNZ+1+P4"+code+"'"].join('\n')})
const w=(n:string,m:any)=>{let o;try{o=sum(runUtiltsRuntimeForMessage({...m,raw_payload:fix(m.raw_payload)},{referenceDate:'2026-11-05'}))}catch(e:any){o='THROW '+e.message};appendFileSync(OUT,n+' => '+JSON.stringify(o)+'\n')}
it('p4',()=>{
 const s03=["IDE+24+S03TX1'","LOC+239+TES:SVK:260'","NAD+DDK+11111:SVK:260'","NAD+DDQ+21660:SVK:260'","LIN+++8716867000030:::9'","PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'",
  "DTM+324:202612010000202701010000:719'","DTM+368:202611051800:203'","DTM+354:1:802'","STS+7++Z01:SVK:260'","MEA+AAZ++KWH'","CCI+++E02::260'","CAV+E01::260'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+135:5'"]
 const S=msg('S03','23-DDQ-S03-S','E04',s03)
 w('S03 base',S)
 const rm=(m:any,seg:string)=>({...m,raw_payload:m.raw_payload.split('\n').filter((l:string)=>!l.startsWith(seg)).join('\n')})
 const rep=(m:any,a:string,b:string)=>({...m,raw_payload:m.raw_payload.replace(a,b)})
 w('S03 no LOC239',rm(S,'LOC+239'));w('S03 no DDK',rm(S,'NAD+DDK'));w('S03 no PIA',rm(S,'PIA+'));w('S03 no CCI E02',rep(rm(S,'CAV+E01'),"CCI+++E02::260'\n",''))
 w('S03 no CCI E12',rep(rm(S,'CAV+E17'),"CCI+++E12::260'\n",''));w('S03 no QTY',rm(S,'QTY+'));w('S03 + LOC172',rep(S,"LOC+239","LOC+172+735999260731000007::9'\nLOC+239"))
 w('S03 bad PIA',rep(S,'U82:PT','U99:PT'));w('S03 + RFF TN',rep(S,"CCI+++E02","RFF+TN:X'\nCCI+++E02"));w('S03 + STS8',rep(S,"QTY+135:5'","QTY+135:5'\nSTS+8++56'"))
 w('S03 BPI DDK',{...S,application_reference:'23-DDK-S03-S',raw_payload:S.raw_payload.replace('23-DDQ-S03-S','23-DDK-S03-S')})
 w('S03 MKS E02',rep(S,'MKS+23+E04','MKS+23+E02'))
 const e31=["IDE+24+E31TX1'","LOC+239+TES:SVK:260'","NAD+DDK+11111:SVK:260'","NAD+DDQ+21660:SVK:260'","LIN+++8716867000030:::9'","PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'",
  "DTM+324:202610010000202611010000:719'","DTM+368:202611051800:203'","DTM+354:1:802'","STS+7++Z01:SVK:260'","MEA+AAZ++KWH'","CCI+++E02::260'","CAV+E01::260'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+136:5'"]
 const E=msg('E31','23-DDQ-E31-S','E03',e31)
 w('E31 base',E); w('E31 no 368',rm(E,'DTM+368'));w('E31 + DTM597',rep(E,"DTM+354","DTM+597:202611050000:203'\nDTM+354"));w('E31 + LOC172',rep(E,"LOC+239","LOC+172+735999260731000007::9'\nLOC+239"))
 w('E31 no CCI E02',rep(rm(E,'CAV+E01'),"CCI+++E02::260'\n",''));w('E31 no QTY',rm(E,'QTY+'));w('E31 neg',rep(E,'QTY+136:5','QTY+136:-5'));w('E31 no DDQ',rm(E,'NAD+DDQ+'))
 w('E31 no MEA',rm(E,'MEA+'));w('E31 bad 254',rep(E,'CAV+E01','CAV+E99'));w('E31 bad 223',rep(E,'STS+7++Z01:SVK:260','STS+7++E88::260'))
 w('E31 count',rep(E,"202610010000202611010000","202610010000202612010000"))
 const S05=msg('S05','23-DDQ-S05-S','E03',e31.map(l=>l.replace('E31TX1','S05TX1')));w('S05 base',S05)
 const S07=msg('S07','23-DDQ-S07-S','E03',["IDE+24+S07TX1'","LOC+172+735999260731000007::9'","LIN+++8716867000030:::9'","DTM+324:202610010000202610010015:719'","DTM+597:202610010020:203'","DTM+354:15:806'","STS+7++E88::260'","MEA+AAZ++KWH'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+136:500'"])
 w('S07 base',S07); w('S07 BGM no SVK',rep(S07,'BGM+S07:SVK:260','BGM+S07::260'))
 w('E66 unknown BGM',msg('E99','23-DDQ-E66-T','E02',["IDE+24+X'"]))
})
