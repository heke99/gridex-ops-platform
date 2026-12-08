import {readInboundAckSourceCorrelation, qualifyInboundAckSourceCandidates} from '@/lib/ediel/ack/sourceCorrelation'
const out:Record<string,unknown>={}
const run=(k:string,f:()=>unknown)=>{try{out[k]=f()}catch(e){out[k]='ERR '+(e as Error).message}}
it('p',()=>{
 const noflag="UNA:+.? 'UNB+UNOC:3+91100:ZZ:PRODAT+21660:ZZ+250110:1410+C1++23-DDQ-PRODAT'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+ORIG1+21660:ZZ+91100:ZZ:PRODAT+1'UNT+3+1'UNZ+1+C1'"
 const flag=noflag.replace("23-DDQ-PRODAT'","23-DDQ-PRODAT++++1'")
 run('testEnvNoFlag',()=>readInboundAckSourceCorrelation({id:'a',environment:'test',direction:'inbound',raw_payload:noflag,message_family:'CONTRL'}))
 run('testEnvFlag',()=>readInboundAckSourceCorrelation({id:'a',environment:'test',direction:'inbound',raw_payload:flag,message_family:'CONTRL'}))
 const orig="UNA:+.? 'UNB+UNOC:3+21660:ZZ+91100:ZZ:PRODAT+250110:1400+ORIG1++23-DDQ-PRODAT++1++1'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+D1+9'UNT+3+1'UNZ+1+ORIG1'"
 run('qualTestFlagOrigNoflagAck',()=>qualifyInboundAckSourceCandidates({ackMessage:{id:'a',environment:'test',direction:'inbound',raw_payload:noflag,message_family:'CONTRL'},candidates:[{id:'o',company_id:'c',environment:'test',direction:'outbound',raw_payload:orig,message_sent_at:'x'}]}))
 run('qualTestFlagBoth',()=>qualifyInboundAckSourceCandidates({ackMessage:{id:'a',environment:'test',direction:'inbound',raw_payload:flag,message_family:'CONTRL'},candidates:[{id:'o',company_id:'c',environment:'test',direction:'outbound',raw_payload:orig,message_sent_at:'x'}]}).status)
 require('node:fs').writeFileSync('<JMF>/A/probe/corr.out.json',JSON.stringify(out,null,1))
})
