import {segmentComposite} from '@/lib/ediel/core/edifactTokenizer'
import type {EdifactServiceStringAdvice} from '@/lib/ediel/core/una'
import {rememberMessageReading} from './prodatLargeMessage'
import {prodatRegisterGroups} from './prodatRegisterGroups'
import {evaluateProdatTransactionReason} from './prodatTransactionReason'

/** NY.02: the lines of a received Z04, Z06 or Z10 whose own installation (209) is missing, or whose own subtype (223) is missing
 * or unknown. They are always rejected for that. What only our own records could tell about them decides nothing, so it
 * must not hold the correct installations of the same message. No line is accepted here. */
export const prodatRejectedOwnLines=rememberMessageReading((source,una:EdifactServiceStringAdvice,code:string):ReadonlySet<number>=>{
 const rawSegments=source as readonly string[],rejected=new Set<number>()
 if(!['Z04','Z06','Z10'].includes(code))return rejected
 const {groups,tokens}=prodatRegisterGroups(rawSegments,una,code)
 if(tokens.filter(token=>token.tag==='BGM').some(token=>segmentComposite(token,1,una)[0]!==code))return rejected
 for(const group of groups)if(!group.itemId?.trim())rejected.add(group.lineIndex)
 for(const issue of evaluateProdatTransactionReason({rawSegments,una,code}).issues)
  if(issue.prodatDiagnostic?.kind==='field'&&issue.prodatDiagnostic.occurrence.lineIndex!==null)rejected.add(issue.prodatDiagnostic.occurrence.lineIndex)
 for(const group of groups)if(group.firstLineIndex!==null&&rejected.has(group.firstLineIndex))rejected.add(group.lineIndex)
 return rejected
})
