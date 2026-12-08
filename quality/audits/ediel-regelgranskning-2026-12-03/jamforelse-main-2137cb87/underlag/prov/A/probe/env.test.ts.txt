import { validateEdifactEnvelope } from '@/lib/ediel/core/edifactValidation'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
const base = (unb: string, unt = '3') => `UNA:+.? '${unb}'UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+313+X1+9'UNT+${unt}+1'UNZ+1+REF1'`
const msg = (raw: string) => ({ raw_payload: raw, message_family: 'APERAK', message_code: 'APERAK', status: 'received', syntax_check_status: null, validation_report: null, failure_reason: null } as any)
describe('probe', () => {
  it('cases', () => {
    const out: Record<string, unknown> = {}
    out.ok = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1++23-DDQ-PRODAT+++1')).issues.map(i=>i.code)
    out.unt003 = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1', '003')).issues.map(i=>i.code)
    out.unoc2 = validateEdifactEnvelope(base('UNB+UNOC:2+91100:ZZ+21660:ZZ+250110:1410+REF1')).issues.map(i=>i.code)
    out.unob2aperak = validateEdifactEnvelope(base('UNB+UNOB:2+91100:ZZ+21660:ZZ+250110:1410+REF1')).issues.map(i=>i.code)
    out.unoa = validateEdifactEnvelope(base('UNB+UNOA:1+91100:ZZ+21660:ZZ+250110:1410+REF1')).issues.map(i=>i.code)
    out.ref15 = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1234567890AB').replace("UNZ+1+REF1'","UNZ+1+REF1234567890AB'")).issues.map(i=>i.code)
    out.t2400 = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:2400+REF1')).issues.map(i=>i.code)
    out.test0 = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1++++++0')).issues.map(i=>i.code)
    out.crlfInside = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+RE\r\nF1').replace("UNZ+1+REF1","UNZ+1+REF1")).issues.map(i=>i.code)
    out.trailingSpace = validateEdifactSyntax(msg(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1').replace("BGM+313+X1+9","BGM+313+X1 +9"))).issues.map(i=>i.code)
    out.noUna = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1').slice(9)).issues.map(i=>i.code)
    out.badUna = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1').replace("UNA:+.? '","UNA:+,? '")).issues.map(i=>i.code)
    out.unz02 = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1').replace("UNZ+1+","UNZ+01+")).issues.map(i=>i.code)
    out.unzMismatch = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1').replace("UNZ+1+REF1","UNZ+1+REF2")).issues.map(i=>i.code)
    out.unoB_aa = validateEdifactEnvelope(base('UNB+UNOB:2+91100:ZZ+21660:ZZ+250110:1410+REF1').replace("X1","Xå1")).issues.map(i=>i.code)
    out.ctrl = validateEdifactEnvelope(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1').replace("X1","X\u00071")).issues.map(i=>i.code)
    out.syntaxUnt003 = validateEdifactSyntax(msg(base('UNB+UNOC:3+91100:ZZ+21660:ZZ+250110:1410+REF1', '003'))).issues.map(i=>i.code)
    require('node:fs').writeFileSync('<JMF>/A/probe/env.out.json', JSON.stringify(out, null, 1))
  })
})
