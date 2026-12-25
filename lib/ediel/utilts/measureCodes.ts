// r4456: NY.05 NY.29 F04 F05 F07 F08 F19
import { createHash } from 'node:crypto'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { utiltsRegelTidpunkt } from './registerKontroll'
import { utiltsReviewLog } from './reviewLog'

// R5.23. A trusted caller may supply a lookup of limits already attested for
// the relevant point or product, period and unit. Never read a limit from a
// message or its parsed metadata. No register is assumed when none is provided.
export type PeakLimitScope = Readonly<{
  companyId: string
  environment: EdielMessageRow['environment']
  messageId: string
  sourceSha256: string
  receivedAt: string
  messageIndex: number
  transactionIndex: number
  observationIndex: number
  segmentIndex: number
}>
export type AttestedPeakLimitLookup = (scope: PeakLimitScope) => (PeakLimitScope & { readonly limit: string }) | null

function scopedPeakLimit(message: EdielMessageRow, receivedAt: string, lookup?: AttestedPeakLimitLookup):
  Parameters<typeof utiltsReviewLog>[0]['peakLimit'] {
  if (typeof lookup !== 'function' || !message.company_id || !message.id || !message.raw_payload
    || receivedAt.startsWith('1970-') || !['test','production'].includes(message.environment)) return undefined
  const source = {
    companyId: message.company_id, environment: message.environment, messageId: message.id, receivedAt,
    sourceSha256: createHash('sha256').update(message.raw_payload, 'utf8').digest('hex'),
  }
  return position => {
    const scope = Object.freeze({ ...source, ...position })
    try {
      const proof = lookup(scope)
      if (!proof || typeof proof.limit !== 'string') return null
      for (const key of Object.keys(scope) as (keyof PeakLimitScope)[]) {
        if (proof[key] !== scope[key]) return null
      }
      return proof.limit
    } catch {
      return null
    }
  }
}

// Independent of validation, persistence and the reply plan. Like the other
// log measurements, a failure here must never cause a transport retry.
export async function measureUtiltsCodes(message:EdielMessageRow, lookup?: AttestedPeakLimitLookup) {
  const measured: {ruleId:string,vidFel:string}[]=[]
  if (!message.company_id || message.direction!=='inbound' || message.message_family!=='UTILTS'
    || message.acknowledged_at || message.ack_outcome || message.status==='acknowledged'
    || [message.contrl_status,message.aperak_status,message.utilts_err_status].includes('sent')) return measured
  try {
    const role=message.application_reference?.match(/^23-(DDQ|DGI)-/)?.[1]
    const instant=utiltsRegelTidpunkt(message)
    const log=utiltsReviewLog({
      rawPayload:message.raw_payload,receiverRole:role==='DDQ'||role==='DGI'?role:null,
      peakLimit: scopedPeakLimit(message, instant, lookup),
      referenceDate:instant.startsWith('1970-')?'':stockholmDateForInstant(instant),
    })
    if (!log?.findings.length) return measured
    for (const f of log.findings) {
      // The measurement table only accepts upper case letters, digits and hyphens.
      if (f.status==='error' && f.response) measured.push({ruleId:'UTILTS-'+f.rule.replace('.','-')+'-V1',vidFel:f.field+' '+f.response})
    }
    // Keep the original key on replay, even when a review precedes the error.
    const requiresAction=log.findings.some(f=>f.status==='error')
    const { recordRuleReview }=await import('@/lib/ediel/reviews/ruleReviewStore')
    await recordRuleReview(message.company_id,null,{
      environment:message.environment,ruleId:log.findings[0].rule,
      subjectType:'utilts_code_review',subjectKey:message.id,status:requiresAction?'action_required':'observed',
      inputRefs:{edielMessageId:message.id},outcome:{result:'utilts_code_review',...log},
    })
  } catch {
    console.warn('[ediel] utilts_code_review_failed',{messageId:message.id})
  }
  return measured
}
