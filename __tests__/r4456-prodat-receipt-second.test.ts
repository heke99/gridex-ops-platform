// r4456: 12.7
import { expect, it } from 'vitest'
import { assessPriorPermissionFlow } from '@/lib/ediel/prodat/prodatPriorPermissionFlow'
import { msg, prior, scopeRecords } from './fixtures/prodat-prior-flow'

const whole = '2026-09-20T00:00:00Z'
const same = '2026-09-20T02:00:00.999999+02:00'
const next = '2026-09-20T00:00:01Z'

it.each(['Z14','Z15'])('%s can follow a dispatch within the whole reception second only',code=>{
  for (const n of [1,2,3]) {
    const company_id = '00000000-0000-4000-8000-00000000000'+n
    const source = {...msg(code), company_id, message_received_at:whole}
    const candidate = {...prior(code==='Z14'?'Z13':'Z18'),company_id,message_sent_at:same}
    const records=scopeRecords(company_id)
    expect(assessPriorPermissionFlow(source,records,[candidate]).kind).toBe('correlated')
    for (const message_sent_at of [next,'not-a-time','2026-02-31T12:00:00Z']) {
      expect(assessPriorPermissionFlow(source,records,[{...candidate,message_sent_at}]).kind).toBe('internal_review')
    }
    expect(assessPriorPermissionFlow(source,records,[{...candidate,company_id:'other'}]).kind).toBe('internal_review')
    expect(assessPriorPermissionFlow(source,records,[candidate,{...candidate,id:'second'}]).reason).toBe('ambiguous')
  }
})

it('preserves finer reception evidence and exact incoming cancellation order',()=>{
  const message_received_at='2026-09-20T00:00:00.123456Z'
  const later='2026-09-20T00:00:00.123457Z'
  const source={...msg(),message_received_at}
  const records=scopeRecords()
  expect(assessPriorPermissionFlow(source,records,[{...prior(),message_sent_at:message_received_at}]).kind).toBe('correlated')
  expect(assessPriorPermissionFlow(source,records,[{...prior(),message_sent_at:later}]).kind).toBe('internal_review')
  const cancellation={...msg('Z15','Z24'),message_received_at:whole}
  const earlier={...msg('Z15'),id:'previous',message_received_at:whole}
  expect(assessPriorPermissionFlow(cancellation,records,[earlier]).kind).toBe('correlated')
  expect(assessPriorPermissionFlow(cancellation,records,[{...earlier,message_received_at:same}]).kind).toBe('internal_review')
})
