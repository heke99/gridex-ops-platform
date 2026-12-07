import {buildContrlDraft} from '@/lib/ediel/ack'
import type {EdielMessageRow} from '@/lib/ediel/types'
const src=(raw:string,family='PRODAT',code='Z01')=>({id:'00000000-0000-4000-8000-000000000001',company_id:null,direction:'inbound',message_standard:'edifact',message_family:family,
 message_code:code,raw_payload:raw,environment:'test',test_flag:0,application_reference:'23-DDQ-PRODAT'}) as unknown as EdielMessageRow
const out:Record<string,unknown>={}
const tryb=(k:string,raw:string,o:'positive'|'negative'='positive',fam='PRODAT')=>{try{const d=buildContrlDraft({sourceMessage:src(raw,fam),outcome:o});out[k]={raw:d.rawPayload,req:d.requiresContrl,test:d.testFlag,app:d.applicationReference}}catch(e){out[k]='ERR '+(e as Error).message}}
it('probe',()=>{
 tryb('basic',"UNA:+.? 'UNB+UNOC:3+91100:ZZ:PRODAT+21660:ZZ+250110:1410+125639213++23-DDQ-PRODAT++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+D1+9'UNT+3+1'UNZ+1+125639213'")
 out.negLong=0
 tryb('long',"UNA:+.? 'UNB+UNOC:3+91100:ZZ:PRODAT+21660:ZZ:SUB+250110:1410+ABCDEFGHIJKLM?+OPQ++23-DDQ-PRODAT++1++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+D1+9'UNT+3+1'UNZ+1+ABCDEFGHIJKLM?+OPQ'",'negative')
 tryb('noqual',"UNA:+.? 'UNB+UNOC:3+91100::PRODAT+21660+250110:1410+REF1++23-DDQ-PRODAT++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z01+D1+9'UNT+3+1'UNZ+1+REF1'")
 tryb('aperak',"UNA:+.? 'UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF2++23-DDQ-E66++1'UNH+1+APERAK:D:04A:UN:E5SE5A'BGM+312+D1+9'UNT+3+1'UNZ+1+REF2'",'positive','APERAK')
 tryb('noApp',"UNA:+.? 'UNB+UNOB:2+91100:ZZ+21660:ZZ+250110:1410+REF3'UNH+1+MSCONS:D:96A:UN:EDIEL2'BGM+7+D1+9'UNT+3+1'UNZ+1+REF3'",'positive','MSCONS')
 require('node:fs').writeFileSync('<JMF>/A/probe/contrl.out.json',JSON.stringify(out,null,1))
})
