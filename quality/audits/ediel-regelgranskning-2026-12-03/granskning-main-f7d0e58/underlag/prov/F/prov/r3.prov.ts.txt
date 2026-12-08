// Egna prov (GR2 område F): mottagna S03/E31/S05/S07 och okända objekt (AGT-liknande).
import {appendFileSync,writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/F/prov/out_r3.txt'
const sum=(r:any)=>({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 iss:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.kind[0]}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const msg=(code:string,bpi:string,mks:string,body:string[],matched=true)=>({id:'r2-'+code,company_id:'t',environment:'test',direction:'inbound',message_family:'UTILTS',message_code:code,message_standard:'edifact',
 message_version:'E5SE5A',application_reference:bpi,message_received_at:'2026-11-05T20:00:00Z',created_at:'2026-11-05T20:00:00Z',
 parsed_payload:{utiltsTransactionMatches:[{transactionReference:code+'TX1',externalGridAreaId:'TES',externalMeteringPointId:code==='S07'?'735999260731000007':null,meteringPointId:code==='S07'?'mp':null,gridOwnerId:matched?'grid':null,gridAreaId:matched?'ga':null,matchStatus:matched?'matched':'unmatched'}]},validation_report:null,metering_point_id:null,business_match_status:matched?'matched':'unmatched',
 raw_payload:["UNA:+.? '",`UNB+UNOC:3+91100:ZZ+21660:ZZ+261105:1811+R2${code}++${bpi}++1'`,"UNH+1+UTILTS:D:02B:UN:E5SE5A'",`BGM+${code}${code.startsWith('S')?':SVK:260':'::260'}+DOC${code}1+9+AB'`,
 "DTM+137:202611051811:203'","DTM+735:?+0100:406'",`MKS+23+${mks}::260'`,"NAD+MS+91100:SVK:260'","NAD+MR+21660:SVK:260'","NAD+DDQ'",...body,"UNT+1+1'","UNZ+1+R2"+code+"'"].join('\n')})
const w=(n:string,m:any,d='2026-11-05')=>{let o;try{o=sum(runUtiltsRuntimeForMessage({...m,raw_payload:fix(m.raw_payload)},{referenceDate:d}))}catch(e:any){o='THROW '+e.message};appendFileSync(OUT,n+' => '+JSON.stringify(o)+'\n')}
const rep=(m:any,a:string,b:string)=>{if(!m.raw_payload.includes(a))throw new Error('missing '+a);return {...m,raw_payload:m.raw_payload.replace(a,b)}}
const rm=(m:any,seg:string)=>({...m,raw_payload:m.raw_payload.split('\n').filter((l:string)=>!l.startsWith(seg)).join('\n')})
const t=(n:string,f:()=>any,d?:string)=>{try{w(n,f(),d)}catch(x:any){appendFileSync(OUT,n+' => SETUP '+x.message+'\n')}}
it('r3',()=>{
 writeFileSync(OUT,'')
 const PIA="PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'"
 const s03=["IDE+24+S03TX1'","LOC+239+TES:SVK:260'","NAD+DDK+11111:SVK:260'","NAD+DDQ+21660:SVK:260'","LIN+++8716867000030:::9'",PIA,
  "DTM+324:202612010000202701010000:719'","DTM+368:202611051800:203'","DTM+354:1:802'","STS+7++Z01:SVK:260'","MEA+AAZ++KWH'","CCI+++E02::260'","CAV+E01::260'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+135:5'"]
 const S=msg('S03','23-DDQ-S03-S','E04',s03)
 t('S03 SG5 NAD DDK utan C082',()=>rep(S,'NAD+DDK+11111:SVK:260','NAD+DDK'))
 t('S03 LOC239 utan C517',()=>rep(S,'LOC+239+TES:SVK:260','LOC+239'))
 t('S03 DTM368 2379=204',()=>rep(S,'DTM+368:202611051800:203','DTM+368:20261105180000:204'))
 t('S03 STS7 utan C556',()=>rep(S,'STS+7++Z01:SVK:260','STS+7'))
 t('S03 LIN utan C212',()=>rep(S,'LIN+++8716867000030:::9','LIN'))
 t('S03 NAD MS utan C082',()=>rep(S,'NAD+MS+91100:SVK:260','NAD+MS'))
 const e31=s03.map(l=>l.replace('S03TX1','E31TX1').replace('QTY+135','QTY+136').replace('202612010000202701010000','202610010000202611010000'))
 const s05=e31.filter(l=>!l.startsWith('CCI+++E12')&&!l.startsWith('CAV+E17')).map(l=>l.replace('E31TX1','S05TX1').replace('STS+7++Z01:SVK:260','STS+7++E43::260'))
 const S5=msg('S05','23-DDQ-S05-S','E03',s05)
 t('S05 PRI utan C509',()=>rep(S5,"QTY+136:5'","PRI'\nCUX+2:SEK'\nQTY+136:5'"))
 t('S05 CUX utan C504',()=>rep(S5,"QTY+136:5'","PRI+CAL:1.5'\nCUX'\nQTY+136:5'"))
 t('S05 PRI utan CUX',()=>rep(S5,"QTY+136:5'","PRI+CAL:1.5'\nQTY+136:5'"))
 const m=energyHandoffMessage('2026-10-05')
 const st=m.raw_payload!.replace("SEQ++1'","SEQ++1'\nRFF+AES:901'\nQTY+220:100'\nDTM+597:202607010000:203'\nCCI+++E22::260'\nCAV+E27::260'\nSEQ++2'")
 t('E66 ställning SG12 base',()=>({...m,raw_payload:st}),'2026-10-05')
 t('E66 SG12 CCI utan 3055',()=>({...m,raw_payload:st.replace('CCI+++E22::260','CCI+++E22')}),'2026-10-05')
 t('E66 SG12 CAV utan 3055',()=>({...m,raw_payload:st.replace('CAV+E27::260','CAV+E27')}),'2026-10-05')
 t('E66 SG12 CCI 1131 SVK',()=>({...m,raw_payload:st.replace('CCI+++E22::260','CCI+++E22:SVK:260')}),'2026-10-05')
 t('E66 SG12 CAV E99',()=>({...m,raw_payload:st.replace('CAV+E27::260','CAV+E99::260')}),'2026-10-05')
 t('E66 SG11 utan DTM för ställning',()=>({...m,raw_payload:st.replace("QTY+220:100'\nDTM+597:202607010000:203'","QTY+220:100'")}),'2026-10-05')
})
