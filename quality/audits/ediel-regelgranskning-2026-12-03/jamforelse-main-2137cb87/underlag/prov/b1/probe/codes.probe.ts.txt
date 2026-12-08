import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { validateCanonicalPolicyFields } from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'
import { raw, line, characteristic, input, type Parts } from '@/__tests__/fixtures/prodat-register'

function sel(code: string, subtype: string, body: Parts[], fields: string[], direction: 'inbound'|'outbound'='inbound', payload?: string) {
  const wire = input(payload ?? raw(body, code), code)
  const policy = resolveCanonicalEdielPolicy({ family: 'PRODAT', messageCode: code, subtypeOrReasonCode: subtype,
    direction, referenceDate: '2026-09-30', mode: direction === 'inbound' ? 'parse' : 'catalog_evidence',
    applicationReference: ['Z13','Z14','Z15','Z18'].includes(code) ? '23-DGI-PRODAT' : '23-DDQ-PRODAT' })
  return validateCanonicalPolicyFields({ policy: { ...policy, fieldRules: policy.fieldRules.filter(rule => fields.includes(String('fieldNumber' in rule ? rule.fieldNumber : null))) },
    rawSegments: wire.rawSegments, una: wire.una })
}
const summary = (issues: any[]) => issues.map(i => `${i.code}|${i.blocking}|${i.prodatDiagnostic?.fieldNumber ?? ''}`)
const L = line('1', '735123456789012345')
const cases: [string, string, string, Parts[], string[]][] = [
  ['Z04 222 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z12','X',3)], ['222']],
  ['Z04 222 ok', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z12','M',3)], ['222']],
  ['Z04 217 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z04','Z99')], ['217']],
  ['Z04 254 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z15','Z99')], ['254']],
  ['Z04 242 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z14','XXXX',3)], ['242']],
  ['Z04 220 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z09','Q')], ['220']],
  ['Z04 306 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z07','Z99')], ['306']],
  ['Z04 259 bad', 'Z04', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z16','ZZZZ',3)], ['259']],
  ['Z14V 513 bad', 'Z14', 'V', [L, ...characteristic('Z13','S17'), ...characteristic('Z22','E99')], ['513']],
  ['Z14V 222 bad', 'Z14', 'V', [L, ...characteristic('Z13','S17'), ...characteristic('Z12','X',3)], ['222']],
  ['Z14V 217 Z02', 'Z14', 'V', [L, ...characteristic('Z13','S17'), ...characteristic('Z04','Z02')], ['217']],
  ['Z14V 506 bad', 'Z14', 'V', [L, ...characteristic('Z13','S17'), ...characteristic('Z14','123',4)], ['506']],
  ['Z06E 231 missing', 'Z06', 'E', [L, ...characteristic('Z13','E34'), ['RFF',['LI','X']], ['NAD','UD',['CUST','','89'],'','Name','Street','City','','','SE']], ['231']],
  ['Z06E 231 missing noaddr', 'Z06', 'E', [L, ...characteristic('Z13','E34'), ['RFF',['LI','X']], ['NAD','UD',['CUST','','89'],'','Name','','','','','SE']], ['231','232']],
  ['Z05L 240 present', 'Z05', 'L', [L, ...characteristic('Z13','Z22'), ['RFF',['Z06','SER']]], ['240']],
  ['Z05L 240 empty', 'Z05', 'L', [L, ...characteristic('Z13','Z22'), ['RFF',['Z06','']]], ['240']],
  ['Z02L 217 bad', 'Z02', 'L', [L, ...characteristic('Z13','Z22'), ...characteristic('Z04','Z99')], ['217']],
  ['Z10M 222 bad', 'Z10', 'M', [L, ...characteristic('Z13','E58'), ...characteristic('Z12','X',3)], ['222']],
  ['Z06F 222 bad', 'Z06', 'F', [L, ...characteristic('Z13','E64'), ...characteristic('Z12','X',3)], ['222']],
  ['Z15V 322 bad', 'Z15', 'V', [L, ...characteristic('Z13','S17'), ...characteristic('Z23','A99')], ['322']],
  ['Z15V 324 bad', 'Z15', 'V', [L, ...characteristic('Z13','S17'), ...characteristic('Z25','B99')], ['324']],
]
describe('probe', () => {
  for (const [name, code, sub, body, fields] of cases) it(name, () => { console.log('PROBE', name, JSON.stringify(summary(sel(code, sub, body, fields)))) })
  it('Z04L 313 missing', () => {
    const p = raw([L, ...characteristic('Z13','Z22')], 'Z04').replace("BGM+Z04+D+9+AB'", "BGM+Z04+D+9'")
    console.log('PROBE 313missing', p.includes("BGM+Z04+D+9'"), JSON.stringify(summary(sel('Z04','L',[], ['313'],'inbound',p))))
  })
})
