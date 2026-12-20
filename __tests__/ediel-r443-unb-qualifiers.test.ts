import {expect,it} from 'vitest'
import {INBOUND_SERVICE_CHECK_MODES,checkInboundInterchangeService,applyInboundServiceCheckModes,withActiveInboundServiceRejections} from '@/lib/ediel/core/inboundServiceChecks'
import {planOmbudContrl} from '@/lib/ediel/ack/ombudContrl'
const active={...INBOUND_SERVICE_CHECK_MODES,'FK-ENV-UNB-S002-0007':'aktiv','FK-ENV-UNB-S003-0007':'aktiv'} as const
const samples=[
 ['91100','ZZ','14'],
 ['7350000000001','14','ZZ'],
 ['7350000000001','14','XX'],
 ['10X1001A1001A450','ZZZ','14'],
] as const
for(const slot of ['sender','receiver']){
 for(const [id,valid,wrong] of samples)for(const qualifier of [valid,wrong,'']){
  it(slot+' '+id+' '+(qualifier||'missing')+' expected '+valid+' vs '+wrong,()=>{
    const party=id+(qualifier?':'+qualifier:'')
    const from=slot==='sender'?party:'91101:ZZ'
    const to=slot==='receiver'?party:'21660:ZZ'
    const raw="UNA:+.? 'UNB+UNOC:3+"+from+"+"+to+"+261210:1000+ICREF1++23-DDQ-PRODAT++++1'UNH+M1+PRODAT:D:96B:UN:E2SE6A'BGM+Z04+DOC1+9'UNT+3+M1'UNZ+1+ICREF1'"
    const findings=checkInboundInterchangeService(raw)
    const field=slot==='sender'?'FK-ENV-UNB-S002-0007':'FK-ENV-UNB-S003-0007'
    const observed=applyInboundServiceCheckModes(findings)
    expect(observed.logged.filter(f=>f.defectId===field)).toHaveLength(qualifier===valid?0:1)
    expect(observed.rejecting).toHaveLength(0)
    const checks=applyInboundServiceCheckModes(findings,active)
    const result=planOmbudContrl({rawPayload:raw,interchangeReference:'ACK1',messageReference:'1',serviceChecks:checks})
    const ok=qualifier===valid
    if(result.status!=='planned')throw Error(result.reason)
    expect(result.outcome).toBe(ok?'positive':'negative')
    expect(result.rawPayload.split("'").filter(x=>x.startsWith('UCI+'))).toEqual(['UCI+ICREF1+'+from+'+'+to+'+'+(ok?'1':'4')])
    expect(withActiveInboundServiceRejections({ok:true,issues:[]},raw,active).ok).toBe(ok)
  })
 }
}

it.each([
  ['UTILTS:D:02B:UN:E5SE5A', true],
  ['APERAK:D:96A:UN:E2SE6A', true],
  ['APERAK:D:04A:UN:E5SE5A', true],
  ['CONTRL:2:2:UN:EDIEL2', false],
] as const)('scopes both 0007 checks to the applicable family %s', (type, applies) => {
  const raw = "UNA:+.? 'UNB+UNOC:3+91101:14+21660:14+261210:1000+ICREF1'UNH+1+" + type + "'UNT+2+1'UNZ+1+ICREF1'"
  const findings = checkInboundInterchangeService(raw).filter(f => f.code === 'unb_party_qualifier_mismatch')
  expect(findings.map(f => f.defectId)).toEqual(applies ? ['FK-ENV-UNB-S002-0007', 'FK-ENV-UNB-S003-0007'] : [])
  expect(findings.every(f => f.syntaxErrorCode === undefined)).toBe(true)
  expect(applyInboundServiceCheckModes(findings).rejecting).toHaveLength(0)
  expect(applyInboundServiceCheckModes(findings, active).rejecting).toHaveLength(applies ? 2 : 0)
})
