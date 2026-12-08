// Egna prov (GR2 område F): samma mutationer som r1-r4 men med kanonisk policy (produktionsväg), datum 2026-11-18.
import {appendFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {resolveCanonicalMessagePolicy} from '@/lib/ediel/core/messagePolicy'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/fp/w3/prov/out_r5.txt'
const D='2026-11-18'
const sum=(r:any)=>({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 iss:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.kind[0]}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const company='11111111-1111-4111-8111-111111111111', sid='22222222-2222-4222-8222-222222222222'
const ctx=(m:any)=>{const raw=fix(m.raw_payload);return {...m,id:sid,company_id:company,raw_payload:raw,message_received_at:D+'T20:00:00Z',created_at:D+'T20:00:00Z',
 execution_context_snapshot:{receivedUtiltsContext:{version:1,contextOrigin:'database_insert',sourceMessageId:sid,companyId:company,environment:m.environment??'test',messageCode:m.message_code,
 sourceReceivedAt:D+'T20:00:00Z',capturedAt:D+'T20:00:00Z',payloadHash:createHash('sha256').update(raw).digest('hex')}}}}
const run=(name:string,m0:any)=>{let out;try{const m=ctx(m0);const p:any=resolveCanonicalMessagePolicy(m as any);if(!p)throw new Error('no policy');
 out={g:p.guide?.guideRevision,...sum(runUtiltsRuntimeForMessage(m as any,{canonicalPolicy:p}))}}catch(e:any){out='THROW '+e.message}
 appendFileSync(OUT,name+' => '+JSON.stringify(out)+'\n')}
const rep=(m:any,a:string,b:string)=>{if(!m.raw_payload.includes(a))throw new Error('missing '+a);return {...m,raw_payload:m.raw_payload.replace(a,b)}}
const rm=(m:any,seg:string)=>({...m,raw_payload:m.raw_payload.split('\n').filter((l:string)=>!l.startsWith(seg)).join('\n')})
const t=(n:string,f:()=>any)=>{try{run(n,f())}catch(x:any){appendFileSync(OUT,n+' => SETUP '+x.message+'\n')}}
const msg=(code:string,bpi:string,mks:string,body:string[])=>({environment:'test',direction:'inbound',message_family:'UTILTS',message_code:code,message_standard:'edifact',
 message_version:'E5SE5A',application_reference:bpi,parsed_payload:{},validation_report:null,metering_point_id:null,business_match_status:'matched',grid_owner_id:'33333333-3333-4333-8333-333333333333',
 raw_payload:["UNA:+.? '",`UNB+UNOC:3+91100:ZZ+21660:ZZ+261118:1811+R5${code}++${bpi}++1'`,"UNH+1+UTILTS:D:02B:UN:E5SE5A'",`BGM+${code}${code.startsWith('S')?':SVK:260':'::260'}+DOC${code}1+9+AB'`,
 "DTM+137:202611181811:203'","DTM+735:?+0100:406'",`MKS+23+${mks}::260'`,"NAD+MS+91100:SVK:260'","NAD+MR+21660:SVK:260'","NAD+DDQ'",...body,"UNT+1+1'","UNZ+1+R5"+code+"'"].join('\n')})
it('r5',()=>{
 writeFileSync(OUT,'')
 const e:any=energyHandoffMessage(D,company)
 const E66:[string,string,string][]=[
  ['BGM 1131=SVK',"BGM+E66::260","BGM+E66:SVK:260"],['DTM735 +0200 (bas)',"DTM+735:?+0200:406","DTM+735:?+0200:406"],['DTM735 +0300',"DTM+735:?+0200:406","DTM+735:?+0300:406"],
  ['LOC172 3055=260',"LOC+172+735999260731000007::9","LOC+172+735999260731000007::260"],['LOC172 felaktig kontrollsiffra',"735999260731000007::9","735999260731000008::9"],
  ['LIN utan 3055',"LIN+++8716867000030:::9","LIN+++8716867000030"],['LIN okänd produkt',"8716867000030","1234567890123"],
  ['DTM354 2379=805',"DTM+354:15:806","DTM+354:15:805"],['STS7 utan 3055',"STS+7++E88::260","STS+7++E88"],['STS7 Z03',"STS+7++E88::260","STS+7++Z03::260"],['STS7 XX9',"STS+7++E88::260","STS+7++XX9::260"],
  ['CCI utan 3055',"CCI+++E12::260","CCI+++E12"],['CCI tom C240',"CCI+++E12::260","CCI+++"],['CCI E99',"CCI+++E12::260","CCI+++E99::260"],['CAV utan 3055',"CAV+E17::260","CAV+E17"],['CAV E99',"CAV+E17::260","CAV+E99::260"],
  ['513 saknas',"CCI+++E12::260'\nCAV+E17::260'\n",""],['SEQ utan C286',"SEQ++1","SEQ+"],['SG11 STS+8+99',"STS+7++21::260","STS+8+99"],['SG11 STS+8+21',"STS+7++21::260","STS+8+21"],
  ['SG11 DTM597 2379=204',"DTM+597:202607010000:203","DTM+597:20260701000000:204"],['SG8 RFF tre st',"SEQ++1'","SEQ++1'\nRFF+MG:M1'\nRFF+AES:901'\nRFF+SE:X'"],['SG8 RFF utan 1154',"SEQ++1'","SEQ++1'\nRFF+MG'"],
  ['negativ energi',"QTY+136:500","QTY+136:-500"],['utan roll-NAD',"NAD+DDQ'\n",""],['MKS E04',"MKS+23+E02","MKS+23+E04"],['4343 NA',"+9+AB'","+9+NA'"],['4343 saknas',"+9+AB'","+9'"],
  ['NAD+DDK medskickad',"LIN+++","NAD+DDK+12345:SVK:260'\nLIN+++"],['DTM368 medskickad',"DTM+354","DTM+368:202610010000:203'\nDTM+354"],
  ['MEA WH',"MEA+AAZ++KWH","MEA+AAZ++WH"],['två DTM735',"DTM+735:?+0200:406'","DTM+735:?+0100:406'\nDTM+735:?+0200:406'"],
 ]
 t('E66 base',()=>e)
 for(const [n,a,b] of E66) t('E66 '+n,()=>rep(e,a,b))
 const st=e.raw_payload.replace("SEQ++1'","SEQ++1'\nRFF+AES:901'\nQTY+220:100'\nDTM+597:202607010000:203'\nCCI+++E22::260'\nCAV+E27::260'\nSEQ++2'")
 t('E66 ställning base',()=>({...e,raw_payload:st}))
 t('E66 ställning utan DTM (530a)',()=>({...e,raw_payload:st.replace("QTY+220:100'\nDTM+597:202607010000:203'","QTY+220:100'")}))
 t('E66 SG12 CCI tom',()=>({...e,raw_payload:st.replace('CCI+++E22::260','CCI+++')}))
 t('E66 SG12 CAV utan 3055',()=>({...e,raw_payload:st.replace('CAV+E27::260','CAV+E27')}))
 t('E66 SG12 CAV E99',()=>({...e,raw_payload:st.replace('CAV+E27::260','CAV+E99::260')}))
 const s:any=s02PlanningFixture({company,transactions:[{reference:'A',point:'735999260731000007',quantity:5}]})
 const s2={...s,raw_payload:s.raw_payload.replace(/202610011811/g,'202611181811').replace('DTM+368:202610011810','DTM+368:202611181810').replace('202610010000202611010000','202612010000202701010000')}
 t('S02 base',()=>s2)
 for(const [n,a,b] of [['BGM utan SVK',"BGM+S02:SVK:260","BGM+S02::260"],['STS7 Z01 utan SVK',"STS+7++Z01:SVK:260","STS+7++Z01::260"],['MKS E02',"MKS+23+E04","MKS+23+E02"],
  ['DTM368 2379=204',"DTM+368:202611181810:203","DTM+368:20261118181000:204"],['tolv månader en QTY',"202612010000202701010000","202612010000202712010000"],['STS8 56',"QTY+135:5'","QTY+135:5'\nSTS+8+56'"],['STS8 99',"QTY+135:5'","QTY+135:5'\nSTS+8+99'"],
  ['negativ 515',"QTY+135:5","QTY+135:-5"]] as [string,string,string][]) t('S02 '+n,()=>rep(s2,a,b))
 t('S02 okänd anläggning',()=>({...s2,business_match_status:'unmatched'}))
 const PIA="PIA+1+Z04:PC:SVK:260+U82:PT:SVK:260+Z06:OT:SVK:260+Z58:LOD:SVK:260+Z01:BAP:SVK:260'"
 const s03=["IDE+24+S03TX1'","LOC+239+TES:SVK:260'","NAD+DDK+11111:SVK:260'","NAD+DDQ+21660:SVK:260'","LIN+++8716867000030:::9'",PIA,
  "DTM+324:202612010000202701010000:719'","DTM+368:202611181800:203'","DTM+354:1:802'","STS+7++Z01:SVK:260'","MEA+AAZ++KWH'","CCI+++E02::260'","CAV+E01::260'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+135:5'"]
 const S=msg('S03','23-DDQ-S03-S','E04',s03)
 t('S03 base',()=>S)
 for(const [n,a,b] of [['PIA PC->XX','Z04:PC:','Z04:XX:'],['PIA ordning','Z04:PC:SVK:260+U82:PT:SVK:260','U82:PT:SVK:260+Z04:PC:SVK:260'],['PIA utan 1131','Z04:PC:SVK:260','Z04:PC::260'],['PIA fyra C212','+Z01:BAP:SVK:260',''],['PIA U99','U82:PT','U99:PT'],
  ['NAD DDK utan C082','NAD+DDK+11111:SVK:260','NAD+DDK'],['NAD DDK utan 3055','NAD+DDK+11111:SVK:260','NAD+DDK+11111:SVK'],['CAV E99','CAV+E01::260','CAV+E99::260'],['CAV utan 3055','CAV+E01::260','CAV+E01'],['STS Z01 utan SVK','STS+7++Z01:SVK:260','STS+7++Z01::260'],
  ['DTM368 204','DTM+368:202611181800:203','DTM+368:20261118180000:204'],['MKS E02','MKS+23+E04','MKS+23+E02'],['LOC172 medskickad','LOC+239',"LOC+172+735999260731000007::9'\nLOC+239"],['negativ',"QTY+135:5","QTY+135:-5"]] as [string,string,string][]) t('S03 '+n,()=>rep(S,a,b))
 t('S03 254 saknas',()=>rep(rm(S,'CAV+E01'),"CCI+++E02::260'\n",''))
 const e31=s03.map(l=>l.replace('S03TX1','E31TX1').replace('QTY+135','QTY+136').replace('202612010000202701010000','202610010000202611010000'))
 const E=msg('E31','23-DDQ-E31-S','E03',e31)
 t('E31 base',()=>E)
 t('E31 negativ',()=>rep(E,'QTY+136:5','QTY+136:-5'))
 t('E31 två månader en QTY',()=>rep(E,'202610010000202611010000','202610010000202612010000'))
 t('E31 BPI E31-T',()=>({...E,application_reference:'23-DDQ-E31-T',raw_payload:E.raw_payload.replace('23-DDQ-E31-S','23-DDQ-E31-T')}))
 t('E31 STS8 113',()=>rep(E,"QTY+136:5'","QTY+136:5'\nSTS+8+113'"))
 t('E31 STS7 E88',()=>rep(E,'STS+7++Z01:SVK:260','STS+7++E88::260'))
 const s05=e31.filter(l=>!l.startsWith('CCI+++E12')&&!l.startsWith('CAV+E17')).map(l=>l.replace('E31TX1','S05TX1').replace('STS+7++Z01:SVK:260','STS+7++E43::260'))
 const S5=msg('S05','23-DDQ-S05-S','E03',s05)
 t('S05 base',()=>S5)
 t('S05 MOA utan valuta',()=>rep(S5,"SEQ++1'","SEQ++1'\nMOA+9:100'"))
 t('S05 PRI utan CUX',()=>rep(S5,"QTY+136:5'","PRI+CAL:1.5'\nQTY+136:5'"))
 t('S05 PRI tom',()=>rep(S5,"QTY+136:5'","PRI'\nCUX+2:SEK'\nQTY+136:5'"))
 t('S05 BPI A06',()=>({...S5,application_reference:'23-DDQ-S05-A06',raw_payload:S5.raw_payload.replace('23-DDQ-S05-S','23-DDQ-S05-A06')}))
 const S07=msg('S07','23-DDQ-S07-S','E03',["IDE+24+S07TX1'","LOC+172+735999260731000007::9'","LIN+++8716867000030:::9'","DTM+324:202610010000202610010015:719'","DTM+597:202610010020:203'","DTM+354:15:806'","STS+7++E23::260'","MEA+AAZ++KWH'","CCI+++E12::260'","CAV+E17::260'","SEQ++1'","QTY+136:500'"])
 t('S07 base',()=>S07)
})
