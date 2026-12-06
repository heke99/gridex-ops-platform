import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
const msg=(raw:string)=>({raw_payload:raw,message_family:'APERAK',message_code:'APERAK',status:'received',syntax_check_status:null,validation_report:null,failure_reason:null} as any)
const ap=(unb:string)=>"UNA:+.? '"+unb+"'UNH+1+APERAK:D:04A:UN:E5SE5A'BGM+312+DOC1+9'DTM+137:202601011200?+01:303'RFF+ACW:X'NAD+FR+21660::260'NAD+DO+91100::260'ERC+100'UNT+8+1'UNZ+1+R1'"
const out:Record<string,unknown>={}
it('p',()=>{
 out.base=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1"))).issues.map(i=>i.code)
 out.long0004=validateEdifactSyntax(msg(ap("UNB+UNOC:3+"+"9".repeat(40)+":ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1"))).issues.map(i=>i.code)
 out.long0026=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66-ABCDEFGH++1"))).issues.map(i=>i.code)
 out.ack2=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++7"))).issues.map(i=>i.code)
 out.extraUnbElem=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1++1+X"))).issues.map(i=>i.code)
 out.qual5=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZZZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1"))).issues.map(i=>i.code)
 out.nbspTrail=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1").replace("DOC1","DOC1 "))).issues.map(i=>i.code)
 out.unhExtra=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1").replace("E5SE5A'","E5SE5A+CAR'"))).issues.map(i=>i.code)
 out.bgmExtraComp=validateEdifactSyntax(msg(ap("UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+R1++23-DDQ-E66++1").replace("BGM+312+DOC1+9","BGM+312:::::::x+DOC1+9"))).issues.map(i=>i.code)
 require('node:fs').writeFileSync('<JMF>/A/probe/env2.out.json',JSON.stringify(out,null,1))
})
