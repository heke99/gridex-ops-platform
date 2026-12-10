import { it } from 'vitest'
import { appendFileSync } from 'node:fs'
const out=(...a:unknown[])=>appendFileSync('/tmp/claude-0/-home-user-gridex-ops-platform/9a9c0e2d-0b63-5e94-bb7b-5029b433a133/scratchpad/s4-probe.out',a.map(String).join(' ')+'\n')
import { buildProfiledProdatSegments } from '@/lib/ediel/prodat/builders/profileRenderer'
import { selectedInvoiceeFact } from './fixtures/prodat-ud'
import { validateRulebookMessage } from '@/lib/ediel/rulebook/validator'

it('probe', () => {
  for (const [variant, reason] of [['F', 'E64'], ['G', 'E32']] as const) {
    try {
      const facts = { invoiceeObjects: ['A', 'B'].map((id) => selectedInvoiceeFact(id, 'tenant', '9', '199001011234', ['Street'], 'SE2', '12345', 'Town')), registerObjects: ['A', 'B'].map((id) => ({ meteringPointId: id, identityAgency: '9', expectedRegisterCount: 1, meterReadingsSentInUtilts: false })) }
      const r = buildProfiledProdatSegments({ context: { code: 'Z06', senderEdielId: '54321', legalSenderId: '54321', receiverEdielId: '12345', bgmReference: 'DOC', transactionReference: 'LI', customerName: 'Synthetic', meterPointId: 'A', meterPointIdAgency: '9', dependentConditionFacts: facts } as never, variant, mode: 'test' })
      out(variant, reason, Object.keys(r), JSON.stringify(r.issues.map((i) => i.code)), JSON.stringify((r as { segments?: unknown }).segments).slice(0, 1500))
      const body=[...(r.segments as string[]).slice(0,-1),'NAD+IV+BILL-A::89++Invoicee+BOX A+Other++99999+NO',(r.segments as string[]).at(-1)!]
      const raw=["UNB+UNOC:3+54321:ZZ+12345:ZZ+261210:1943+REF1++23-DDQ-PRODAT'","UNH+1+PRODAT:D:96B:UN:E2SE6A'",...body.map(x=>x+"'"),`UNT+${body.length+2}+1'`,"UNZ+1+REF1'"].join('')
      const v=validateRulebookMessage({family:'PRODAT',code:'Z06',direction:'inbound',rawPayload:raw,referenceDate:'2026-12-10'} as never)
      out('VALID',JSON.stringify(v.issues.map(i=>i.code)))
    } catch (e) { out(variant, 'THROW', String(e).slice(0, 300)) }
  }
})
