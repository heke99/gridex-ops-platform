// r4456: NY.05 NY.29 F04 F05 F07 F08 F19
import { after } from 'next/server'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { recordRuntimeRuleLog } from '@/lib/ediel/measurement/loggMatning'
import { measureUtiltsCodes, type AttestedPeakLimitLookup } from './measureCodes'

// A separate post-response job keeps the entire diagnostic (including parsing
// and both writes) outside the acknowledgement path. Non-Next workers have
// their own event loop. Their caller must not await the review either.
export function scheduleUtiltsCodeReview(source:EdielMessageRow, lookup?: AttestedPeakLimitLookup) {
  const message={...source}
  const run=async()=>{
    try {
      const underkanda=await measureUtiltsCodes(message, lookup)
      if (underkanda.length) await recordRuntimeRuleLog(message,{}, {underkanda})
    } catch {
      console.warn('[ediel] utilts_code_measurement_failed',{messageId:message.id})
    }
  }
  try { after(run) } catch { setImmediate(()=>{ void run() }) }
}
