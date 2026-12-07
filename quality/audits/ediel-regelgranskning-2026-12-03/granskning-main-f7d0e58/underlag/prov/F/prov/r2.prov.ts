// Egna prov (GR2 område F): mottagna S03/E31/S05/S07 och okända objekt (AGT-liknande).
import {appendFileSync,writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/F/prov/out_r2.txt'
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
it('r2',()=>{
 writeFileSync(OUT,'')
 const PIA="PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'"
 const s03=["IDE+24+S03TX1'","LOC+239+TES:SVK:260'","NAD+DDK+11111:SVK:260'","NAD+DDQ+21660:SVK:260'","LIN+++8716867000030:::9'",PIA,
  "DTM+324:202612010000202701010000:719'","DTM+368:202611051800:203'","DTM+354:1:802'","STS+7++Z01:SVK:260'","MEA+AAZ++KWH'","CCI+++E02::260'","CAV+E01::260'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+135:5'"]
 const S=msg('S03','23-DDQ-S03-S','E04',s03)
 t('S03 base',()=>S)
 t('S03 PIA 7143 PC->XX',()=>rep(S,'Z04:PC:','Z04:XX:'))
 t('S03 PIA ordning PT först',()=>rep(S,'Z04:PC:SVK:260+U82:PT:SVK:260','U82:PT:SVK:260+Z04:PC:SVK:260'))
 t('S03 PIA utan 1131',()=>rep(S,'Z04:PC:SVK:260','Z04:PC::260'))
 t('S03 PIA utan 3055',()=>rep(S,'Z04:PC:SVK:260','Z04:PC:SVK'))
 t('S03 PIA fyra C212',()=>rep(S,'+Z01:BAP:SVK:260',''))
 t('S03 PIA 7140 okänd',()=>rep(S,'U82:PT','U99:PT'))
 t('S03 SG5 NAD DDK utan 3055',()=>rep(S,'NAD+DDK+11111:SVK:260','NAD+DDK+11111:SVK'))
 t('S03 SG5 NAD DDK utan 1131',()=>rep(S,'NAD+DDK+11111:SVK:260','NAD+DDK+11111::260'))
 t('S03 CAV E01 utan 3055',()=>rep(S,'CAV+E01::260','CAV+E01'))
 t('S03 CAV E99',()=>rep(S,'CAV+E01::260','CAV+E99::260'))
 t('S03 STS Z01 utan SVK',()=>rep(S,'STS+7++Z01:SVK:260','STS+7++Z01::260'))
 t('S03 MEA AAA',()=>rep(S,'MEA+AAZ','MEA+AAA'))
 t('S03 okänt nätområde',()=>msg('S03','23-DDQ-S03-S','E04',s03,false))
 t('S03 SG11 STS+8+56',()=>rep(S,"QTY+135:5'","QTY+135:5'\nSTS+8+56'"))
 t('S03 negativt andelstal',()=>rep(S,"QTY+135:5'","QTY+135:-5'"))
 t('S03 532 efter periodens slut',()=>rep(S,'DTM+368:202611051800','DTM+368:202701051800'))
 const e31=s03.map(l=>l.replace('S03TX1','E31TX1').replace('QTY+135','QTY+136').replace('202612010000202701010000','202610010000202611010000'))
 const E=msg('E31','23-DDQ-E31-S','E03',e31)
 t('E31 base',()=>E)
 t('E31 okänt nätområde',()=>msg('E31','23-DDQ-E31-S','E03',e31,false))
 t('E31 STS7 E43',()=>rep(E,'STS+7++Z01:SVK:260','STS+7++E43::260'))
 t('E31 SG11 STS+8+113',()=>rep(E,"QTY+136:5'","QTY+136:5'\nSTS+8+113'"))
 t('E31 SG11 STS+8+21',()=>rep(E,"QTY+136:5'","QTY+136:5'\nSTS+8+21'"))
 t('E31 BPI E31-T',()=>({...E,application_reference:'23-DDQ-E31-T',raw_payload:E.raw_payload.replace('23-DDQ-E31-S','23-DDQ-E31-T')}))
 t('E31 PIA saknas',()=>rm(E,'PIA+'))
 t('E31 532 saknas',()=>rm(E,'DTM+368'))
 t('E31 MKS E04',()=>rep(E,'MKS+23+E03','MKS+23+E04'))
 const s05=e31.filter(l=>!l.startsWith('CCI+++E12')&&!l.startsWith('CAV+E17')).map(l=>l.replace('E31TX1','S05TX1').replace('STS+7++Z01:SVK:260','STS+7++E43::260'))
 const S5=msg('S05','23-DDQ-S05-S','E03',s05)
 t('S05 base',()=>S5)
 t('S05 MOA belopp',()=>rep(S5,"SEQ++1'","SEQ++1'\nMOA+9:100:SEK'"))
 t('S05 PRI/CUX',()=>rep(S5,"QTY+136:5'","PRI+CAL:1.5'\nCUX+2:SEK'\nQTY+136:5'"))
 t('S05 MOA utan valuta',()=>rep(S5,"SEQ++1'","SEQ++1'\nMOA+9:100'"))
 t('S05 BPI processtyp A06',()=>({...S5,application_reference:'23-DDQ-S05-A06',raw_payload:S5.raw_payload.replace('23-DDQ-S05-S','23-DDQ-S05-A06')}))
 const S07=msg('S07','23-DDQ-S07-S','E03',["IDE+24+S07TX1'","LOC+172+735999260731000007::9'","LIN+++8716867000030:::9'","DTM+324:202610010000202610010015:719'","DTM+597:202610010020:203'","DTM+354:15:806'","STS+7++E23::260'","MEA+AAZ++KWH'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+136:500'"])
 t('S07 base',()=>S07)
 // okända objekt
 const e=energyHandoffMessage('2026-10-05')
 t('E66 DDQ okänd anläggning (ingen matchning)',()=>({...e,metering_point_id:null,business_match_status:'unmatched'}),'2026-10-05')
 const dgi={...e,application_reference:'23-DGI-E66-T',raw_payload:e.raw_payload!.replace('23-DDQ-E66-T','23-DGI-E66-T').replace("NAD+DDQ'","NAD+DGI'").replace('STS+7++E88::260','STS+7++E23::260')}
 t('E66 DGI base',()=>dgi,'2026-10-05')
 t('E66 DGI okänd anläggning',()=>({...dgi,metering_point_id:null,business_match_status:'unmatched'}),'2026-10-05')
 t('E66 DGI med E88',()=>rep(dgi,'STS+7++E23::260','STS+7++E88::260'),'2026-10-05')
 const s=s02PlanningFixture({company:'t',transactions:[{reference:'A',point:'735999260731000007',quantity:5}]})
 t('S02 okänd anläggning',()=>({...s,metering_point_id:null,business_match_status:'unmatched'}),'2026-10-01')
 const two=s02PlanningFixture({company:'t',transactions:[{reference:'A',point:'735999260731000007',quantity:5,defect:'missing-point'} as any,{reference:'B',point:'735999260731000014',quantity:5,defect:'missing-quantity'} as any]})
 t('S02 två anvisningsfel (U1.2.1)',()=>two,'2026-10-01')
})
