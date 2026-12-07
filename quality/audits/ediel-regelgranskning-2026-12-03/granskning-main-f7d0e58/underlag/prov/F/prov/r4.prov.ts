// Egna prov (GR2 område F): mottagna S03/E31/S05/S07 och okända objekt (AGT-liknande).
import {appendFileSync,writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/F/prov/out_r4.txt'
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

it('r4',()=>{
 writeFileSync(OUT,'')
 const m=energyHandoffMessage('2026-10-20')
 const st=m.raw_payload!.replace("SEQ++1'","SEQ++1'\nRFF+AES:901'\nQTY+220:100'\nDTM+597:202607010000:203'\nCCI+++E22::260'\nCAV+E27::260'\nSEQ++2'")
 const d='2026-10-20'
 t('E66 SG7 CCI tom C240',()=>rep(m,'CCI+++E12::260','CCI+++'),d)
 t('E66 SG7 CCI E99',()=>rep(m,'CCI+++E12::260','CCI+++E99::260'),d)
 t('E66 SG12 CCI tom C240',()=>({...m,raw_payload:st.replace('CCI+++E22::260','CCI+++')}),d)
 t('E66 SG12 CCI E99',()=>({...m,raw_payload:st.replace('CCI+++E22::260','CCI+++E99::260')}),d)
 t('E66 SG5 STS utan C601',()=>rep(m,'STS+7++E88::260','STS+++E88::260'),d)
 t('E66 SG5 STS kategori 8',()=>rep(m,'STS+7++E88::260','STS+8++E88::260'),d)
 t('E66 IDE utan C206',()=>rep(m,'IDE+24+GRIDEX2607E66001','IDE+24'),d)
 t('E66 DTM137 utan 2379',()=>rep(m,'DTM+137:202610201811:203','DTM+137:202610201811'),d)
 t('E66 LOC172 utan C517',()=>rep(m,'LOC+172+735999260731000007::9','LOC+172'),d)
 t('E66 dubbel DTM735 olika',()=>rep(m,"DTM+735:?+0200:406'","DTM+735:?+0100:406'\nDTM+735:?+0200:406'"),d)
 t('E66 UNB 0031 saknas och 4343 saknas',()=>rep(rep(m,"++23-DDQ-E66-T++1'","++23-DDQ-E66-T'"),'+9+AB','+9'),d)
})
