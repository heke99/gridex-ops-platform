// Egna prov (GR2 område F): mottagna E66/S02 med ett element ändrat i taget.
import {appendFileSync,writeFileSync} from 'node:fs'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {energyHandoffMessage} from '@/__tests__/helpers/utiltsObservationHandoff'
import {s02PlanningFixture} from '@/__tests__/helpers/utiltsS02PlanningFixture'
const OUT='granskning2/F/prov/out_r1b.txt'
const sum=(r:any)=>({cls:r.validation.classification,a:r.ackPlan.aperakOutcome,err:r.ackPlan.utiltsErrCodes,
 iss:r.validation.issues.filter((i:any)=>i.severity==='error').map((i:any)=>`${i.kind[0]}:${i.code}:${i.aperakErcCode??''}/${i.aperakFieldCode??''}/${i.utiltsErrCode??''}`)})
const fix=(raw:string)=>{const l=raw.split('\n');const h=l.findIndex(x=>x.startsWith('UNH+'));const t=l.findIndex(x=>x.startsWith('UNT+'));l[t]=`UNT+${t-h+1}+1'`;return l.join('\n')}
const run=(name:string,m:any,date='2026-10-20')=>{let out;try{out=sum(runUtiltsRuntimeForMessage({...m,raw_payload:fix(m.raw_payload)},{referenceDate:date}))}catch(e:any){out='THROW '+e.message}
 appendFileSync(OUT,name+' => '+JSON.stringify(out)+'\n')}
const rep=(m:any,a:string,b:string)=>{if(!m.raw_payload.includes(a))throw new Error('missing '+a);return {...m,raw_payload:m.raw_payload.replace(a,b)}}
it('r1b',()=>{
 writeFileSync(OUT,'')
 const e=energyHandoffMessage('2026-10-20')
 appendFileSync(OUT,'E66 RAW: '+e.raw_payload!.replace(/\n/g,'')+'\n')
 const C:[string,string,string][]=[
  ['BGM 1131=SVK i E66',"BGM+E66::260","BGM+E66:SVK:260"],
  ['BGM 3055=9',"BGM+E66::260","BGM+E66::9"],
  ['DTM137 format 102',"DTM+137:202610201811:203","DTM+137:20261005:102"],
  ['DTM735 +0100',"DTM+735:?+0200:406","DTM+735:?+0100:406"],
  ['DTM735 +0300',"DTM+735:?+0200:406","DTM+735:?+0300:406"],
  ['DTM735 format 405',"DTM+735:?+0200:406","DTM+735:?+0200:405"],
  ['MKS utan 3055',"MKS+23+E02::260","MKS+23+E02"],
  ['MKS 3055=9',"MKS+23+E02::260","MKS+23+E02::9"],
  ['MKS 1131=SVK',"MKS+23+E02::260","MKS+23+E02:SVK:260"],
  ['NAD MS 3055=9',"NAD+MS+91100:SVK:260","NAD+MS+91100:SVK:9"],
  ['NAD MS utan 1131',"NAD+MS+91100:SVK:260","NAD+MS+91100::260"],
  ['NAD MS utan 3055',"NAD+MS+91100:SVK:260","NAD+MS+91100:SVK"],
  ['NAD MR 3055=9 GLN',"NAD+MR+21660:SVK:260","NAD+MR+7350000000000::9"],
  ['LOC172 3055=260',"LOC+172+735999260731000007::9","LOC+172+735999260731000007::260"],
  ['LOC172 3055=89',"LOC+172+735999260731000007::9","LOC+172+735999260731000007::89"],
  ['LOC172 utan 3055',"LOC+172+735999260731000007::9","LOC+172+735999260731000007"],
  ['LOC172 1131=SVK',"LOC+172+735999260731000007::9","LOC+172+735999260731000007:SVK:9"],
  ['LOC239 utan 1131',"LOC+239+TES:SVK:260","LOC+239+TES::260"],
  ['LOC239 utan 3055',"LOC+239+TES:SVK:260","LOC+239+TES:SVK"],
  ['LOC239 3055=9',"LOC+239+TES:SVK:260","LOC+239+TES:SVK:9"],
  ['LIN utan 3055',"LIN+++8716867000030:::9","LIN+++8716867000030"],
  ['LIN 3055=260',"LIN+++8716867000030:::9","LIN+++8716867000030:::260"],
  ['DTM324 2379=718',"DTM+324:202607010000202607010015:719","DTM+324:202607010000202607010015:718"],
  ['DTM354 2379=805',"DTM+354:15:806","DTM+354:15:805"],
  ['DTM597 trans 2379=204',"DTM+597:202607010020:203","DTM+597:20260701002000:204"],
  ['STS7 utan 3055',"STS+7++E88::260","STS+7++E88"],
  ['STS7 1131=SVK',"STS+7++E88::260","STS+7++E88:SVK:260"],
  ['STS7 C601 1131/3055 (X)',"STS+7++E88::260","STS+7:SVK:260++E88::260"],
  ['STS7 C555 satt',"STS+7++E88::260","STS+7+21+E88::260"],
  ['MEA 6311=AAA',"MEA+AAZ++KWH","MEA+AAA++KWH"],
  ['MEA utan C174',"MEA+AAZ++KWH","MEA+AAZ"],
  ['CCI utan 3055',"CCI+++E12::260","CCI+++E12"],
  ['CCI 1131=SVK',"CCI+++E12::260","CCI+++E12:SVK:260"],
  ['CAV utan 3055',"CAV+E17::260","CAV+E17"],
  ['CAV 3055=9',"CAV+E17::260","CAV+E17::9"],
  ['SEQ utan C286',"SEQ++1","SEQ+"],
  ['SG11 STS+8+21',"STS+7++21::260","STS+8+21"],
  ['SG11 STS+8 C601 1131/3055 (X)',"STS+7++21::260","STS+8:SVK:260+21"],
  ['SG11 STS+8+56',"STS+7++21::260","STS+8+56"],
  ['SG11 STS+8+99 (okänd kod)',"STS+7++21::260","STS+8+99"],
  ['SG11 DTM597 2379=204',"DTM+597:202607010000:203","DTM+597:20260701000000:204"],
  ['UNB 0029=A (X)',"++23-DDQ-E66-T++1'","++23-DDQ-E66-T+A+1'"],
  ['UNB S005 satt (X)',"+260831181101++23-DDQ-E66-T","+260831181101+PW:AA+23-DDQ-E66-T"],
  ['UNB 0032 satt (X)',"++23-DDQ-E66-T++1'","++23-DDQ-E66-T++1+X'"],
  ['UNB 0035=1',"++23-DDQ-E66-T++1'","++23-DDQ-E66-T++1++1'"],
  ['UNB S002/0008 subadress',"UNB+UNOC:3+91100:ZZ+","UNB+UNOC:3+91100:ZZ:SUB+"],
  ['UNB S002/0007=14',"UNB+UNOC:3+91100:ZZ+","UNB+UNOC:3+91100:14+"],
  ['UNB utan 0031',"++23-DDQ-E66-T++1'","++23-DDQ-E66-T'"],
  ['UNH 0051=XX',"UNH+1+UTILTS:D:02B:UN:E5SE5A","UNH+1+UTILTS:D:02B:XX:E5SE5A"],
  ['UNH 0054=01B',"UNH+1+UTILTS:D:02B:UN:E5SE5A","UNH+1+UTILTS:D:01B:UN:E5SE5A"],
  ['UNH 0052=S',"UNH+1+UTILTS:D:02B:UN:E5SE5A","UNH+1+UTILTS:S:02B:UN:E5SE5A"],
  ['RFF+TN:P i E66',"CCI+++E12::260","RFF+TN:P'\nCCI+++E12::260"],
  ['RFF+TN:123 i E66',"CCI+++E12::260","RFF+TN:123'\nCCI+++E12::260"],
  ['SG8 RFF MG+AES',"SEQ++1'","SEQ++1'\nRFF+MG:M1'\nRFF+AES:901'"],
  ['SG8 RFF tre st',"SEQ++1'","SEQ++1'\nRFF+MG:M1'\nRFF+AES:901'\nRFF+SE:X'"],
  ['SG8 RFF utan 1154',"SEQ++1'","SEQ++1'\nRFF+MG'"],
  ['QTY 136 NULL utan STS46',"QTY+136:500","QTY+136:NULL"],
  ['E66 NA',"+9+AB'","+9+NA'"],
 ]
 run('E66 base',e)
 for(const [n,a,b] of C){try{run('E66 '+n,rep(e,a,b))}catch(x:any){appendFileSync(OUT,'E66 '+n+' => SETUP '+x.message+'\n')}}
 run('E66 NULL med STS46',rep(rep(e,"QTY+136:500","QTY+136:NULL"),"STS+7++21::260","STS+8+46"))
 const s=s02PlanningFixture({company:'t',transactions:[{reference:'A',point:'735999260731000007',quantity:5}]})
 appendFileSync(OUT,'S02 RAW: '+s.raw_payload!.replace(/\n/g,'')+'\n')
 run('S02 base',s,'2026-10-01')
 const S:[string,string,string][]=[
  ['BGM utan SVK',"BGM+S02:SVK:260","BGM+S02::260"],
  ['STS7 Z01 utan SVK',"STS+7++Z01:SVK:260","STS+7++Z01::260"],
  ['STS7 E23',"STS+7++Z01:SVK:260","STS+7++E23::260"],
  ['STS8 56',"QTY+135:5'","QTY+135:5'\nSTS+8+56'"],
  ['STS8 21',"QTY+135:5'","QTY+135:5'\nSTS+8+21'"],
  ['MKS E02',"MKS+23+E04::260","MKS+23+E02::260"],
  ['LOC172 saknas',"LOC+172+735999260731000007::9'\n",""],
  ['LOC239 saknas',"LOC+239+TES:SVK:260'\n",""],
  ['DTM368 efter period',"DTM+368:202610011810:203","DTM+368:202612011810:203"],
  ['tolv månader en QTY',"202610010000202611010000","202610010000202710010000"],
  ['QTY 213 årsenergi',"QTY+135:5'","QTY+135:5'\nQTY+31:1000'"],
  ['QTY decimal',"QTY+135:5'","QTY+135:5.5'"],
 ]
 for(const [n,a,b] of S){try{run('S02 '+n,rep(s,a,b),'2026-10-01')}catch(x:any){appendFileSync(OUT,'S02 '+n+' => SETUP '+x.message+'\n')}}
})
