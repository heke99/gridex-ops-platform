import {it,vi} from 'vitest'
import fs from 'node:fs'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {buildAperakDraft} from '@/lib/ediel/ack'
import {validateEdifactSyntax} from '@/lib/ediel/core/syntaxValidator'
import {raw} from '<WT>/__tests__/fixtures/prodat-register'
import {source,z10} from '<WT>/__tests__/fixtures/prodat-identity'
import {recountEdifactUnt} from '<WT>/__tests__/helpers/recountEdifactUnt'
const OUT='<JMF>/fp/v1/probe/ae.out.txt'
const out:string[]=[]
const syn=(name:string,p:string)=>{const m=source(p,'Z10');const r=validateEdifactSyntax({...m,status:'received',syntax_check_status:'not_checked',validation_report:{},failure_reason:null} as any);out.push('SYN '+name+' ok='+r.ok+' '+r.issues.filter(i=>i.severity==='error').map(i=>i.code).join(','))}
const run=(name:string,p:string)=>{const m=source(p,'Z10')
 try{const d=resolveCanonicalRuntimeDecision(m);const pl=d.responsePlan.find((x:any)=>x.family==='APERAK')
  out.push('RUN '+name+' app='+d.applicationDecision+' syn='+d.syntaxDecision+' plan='+JSON.stringify(pl?{o:pl.outcome,e:(pl.applicationErrors??[]).map((e:any)=>[e.ercCode,e.fieldCode,e.text])}:null))
  if(pl){try{const w=buildAperakDraft({sourceMessage:m,outcome:pl.outcome==='negative'?'negative':'positive',applicationErrors:pl.applicationErrors}).rawPayload!;out.push('   WIRE '+w.split("'").filter((s:string)=>/^(UNH|BGM|DTM|ERC|FTX)/.test(s)).join(' | '))}catch(e){out.push('   BUILD THROW '+(e as Error).message)}}
 }catch(e){out.push('RUN '+name+' THROW '+(e as Error).message)}}
it('v1 probe',()=>{
 const base=raw(z10(),'Z10')
 out.push(base)
 syn('base',base)
 syn('UNOB2',base.replace('UNB+UNOC:3','UNB+UNOB:2'))
 syn('UNOA1',base.replace('UNB+UNOC:3','UNB+UNOA:1'))
 syn('UNOC2',base.replace('UNB+UNOC:3','UNB+UNOC:2'))
 const unt=base.match(/UNT\+(\d+)\+M/)![1]
 syn('UNT0n',base.replace('UNT+'+unt+'+M','UNT+0'+unt+'+M'))
 syn('UNZ01',base.replace("UNZ+1+I'","UNZ+01+I'"))
 syn('ref15',base.replace('+I++23-DDQ','+ABCDEFGHIJKLMNO++23-DDQ').replace("UNZ+1+I'","UNZ+1+ABCDEFGHIJKLMNO'"))
 syn('S002len40',base.replace('+S+R+','+'+'S'.repeat(40)+'+R+'))
 syn('0026len22',base.replace('23-DDQ-PRODAT','23-DDQ-PRODAT-XXXXXXXXX'))
 syn('trailSpace',base.replace('BGM+Z10+D+','BGM+Z10+D +'))
 syn('nbsp',base.replace('BGM+Z10+D+','BGM+Z10+D +'))
 syn('crlfInside',base.replace('BGM+Z10+D+','BGM+Z10+D\r\nX+'))
 syn('ctrl7',base.replace('BGM+Z10+D+','BGM+Z10+D\u0007+'))
 run('base',base)
 run('DOwrong',base.replace('NAD+DO+54321','NAD+DO+99999'))
 run('205future',base.replace('DTM+137:202609171200:203','DTM+137:209909171200:203'))
 run('224eq225',base.replace('RFF+Z02:OLD','RFF+Z02:NEW'))
 run('Z08',raw(z10(),'Z08'))
 run('no313',base.replace('BGM+Z10+D+9+AB','BGM+Z10+D+9'))
 vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-01T10:00:00Z'))
 run('summer',base)
 vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
 run('winter',base)
 vi.useRealTimers()
 fs.writeFileSync(OUT,out.join('\n'))
})
