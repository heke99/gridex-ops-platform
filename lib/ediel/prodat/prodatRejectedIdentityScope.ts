import {segmentComposite,segmentElementCount,segmentUntrimmedRaw} from '@/lib/ediel/core/edifactTokenizer'
import type {EdifactServiceStringAdvice} from '@/lib/ediel/core/una'
import {prodatRegisterGroups, type ProdatRegisterGroup} from './prodatRegisterGroups'
import {rememberMessageReading} from './prodatLargeMessage'
import {prodatRegisterFieldState} from './prodatRegisterFields'
import {prodatCharacteristicValues} from './prodatCharacteristicFields'
import {evaluateProdatTransactionReason} from './prodatTransactionReason'
import {edifactInterchangeIsoDate,prodatInboundUnhAccepted} from '@/lib/ediel/rulebook/versionSelector'
import {prodatIdentityOmissionCases} from './prodatIdentityOmissionScope'
import {canonicalProdatApplicationReferenceForProcessGroup} from '@/lib/ediel/rulebook/prodatApplicationReference'
import {findProdatSubtypeRule} from '@/lib/ediel/rulebook/prodatSubtypeRegistry'
import {prodatErrorOccurrence, validProdatWireDiagnostic, type ProdatDiagnostic} from './prodatFieldDiagnostic'

type Input = {code: string; group: ProdatRegisterGroup; rawSegments: readonly string[]; una: EdifactServiceStringAdvice}
const reference = (group: ProdatRegisterGroup, una: EdifactServiceStringAdvice) => {
  const party = group.segments.findIndex(token => token.tag === 'NAD')
  const refs = group.segments.slice(0, party < 0 ? undefined : party)
    .filter(token => token.tag === 'RFF' && segmentComposite(token, 1, una)[0] === 'LI')
  const parts = refs.length === 1 ? segmentComposite(refs[0], 1, una) : []
  return parts.length === 2 && /^[^\x00-\x1f\x7f]{1,128}$/.test(parts[1]) && parts[1] === parts[1].trim() ? parts[1] : null
}

/** Physical serialization boundary for an original whose installation (209) is required but missing or malformed: any code
 * and subtype that requires it (FK-PF-Z02L-209, FK-PF-Z04C-209, FK-PF-Z05L-209, FK-PF-Z15C-209 and the same rows for the other
 * subtypes). A register index (C829) without an installation changes nothing (GR.15).
 * This is not lawful identity omission, a field decision or accepted authority.
 * Keep each null identity keyed by its exact first LIN and unique own LI.
 */
export function isProdatRejectedIdentityScope(input: Input): boolean {
  if (input.group.itemId !== null) return false
  if (input.code === 'Z04' && isRejectedZ04HIdentityScope(input)) return true
  const message = messageWithoutIdentity(input.rawSegments, input.una, input.code)
  const own = message.groups[input.group.lineIndex]
  if (!message.references || !own || own.segments[0].index !== input.group.segments[0]?.index || own.segments[0].raw !== input.group.segments[0]?.raw) return false
  if (own.messageIndex !== 0 || own.itemId !== null || own.identityAgency !== input.group.identityAgency
    || own.lineNumber !== input.group.lineNumber || own.registerCount !== 1 || own.registerPosition !== 1) return false
  const state = prodatRegisterFieldState('209', own.segments, input.una)
  if (!state || state.value !== null || state.present && !state.malformed) return false
  if (input.code !== 'Z05' && !isPlainOriginal(own, input.una)) return false
  const li = reference(own, input.una)
  return li !== null && message.references.get(li) === 1
}

/** What the whole message must fulfil, read once for all its installations: how many carry each own reference, or null. */
const messageWithoutIdentity = rememberMessageReading((source, una, code: string) => {
  const rawSegments = source as readonly string[], all = prodatRegisterGroups(rawSegments, una, code), {groups} = all
  const held = {groups, references: null as ReadonlyMap<string, number> | null}
  const bgms = all.tokens.filter(token => token.tag === 'BGM'), unhs = all.tokens.filter(token => token.tag === 'UNH')
  const unb = all.tokens.find(token => token.tag === 'UNB')
  if (unhs.length !== 1 || bgms.length !== 1
    || unb && !prodatInboundUnhAccepted(segmentComposite(unhs[0], 2, una), edifactInterchangeIsoDate(segmentComposite(unb, 4, una)[0]))
    || segmentComposite(bgms[0], 1, una)[0] !== code
    || all.problems.some(problem => problem.fieldNumber === '314')) return held
  // Only the first register of an installation carries the subtype.
  const owners = groups.filter(group => group.registerPosition === 1)
  const own = owners.map(group => prodatCharacteristicValues('223', group.segments, una))
  // An installation whose own subtype is missing or unknown is rejected for that too (NY.02). It does not stop the others,
  // and the subtype of the message is the one the others carry.
  const known = (value: string | undefined) => value !== undefined && findProdatSubtypeRule(value, code)?.transactionReasonCode === value
  const wrongSubtypes = owners.filter((_, index) => !known(own[index][0])).length
  const [reason, ...others] = new Set(own.flat().filter(known)), {issues} = evaluateProdatTransactionReason({rawSegments, una, code})
  if (reason === undefined || others.length || own.some(values => values.length > 1) || own.flat().length !== prodatCharacteristicValues('223', all.tokens, una).length
    || prodatIdentityOmissionCases().some(entry => entry.messageCode === code && entry.transactionReason === reason)
    || issues.length !== wrongSubtypes || issues.some(issue => issue.code !== 'PRODAT_TRANSACTION_REASON_INVALID')
    || code !== 'Z05' && !isPlainMessage(code, all.tokens, una, unb)) return held
  const references = new Map<string, number>()
  for (const li of owners.map(group => reference(group, una))) if (li !== null) references.set(li, (references.get(li) ?? 0) + 1)
  return {groups, references}
})

/** No foreign value in the installation's place. An original that differs there is held for a person. */
function isPlainOriginal(own: ProdatRegisterGroup, una: EdifactServiceStringAdvice): boolean {
  const item = segmentComposite(own.segments[0], 3, una)
  return item.length <= 4 && !item.slice(0, 3).some(value => value !== '') && [null, '9', '89'].includes(own.identityAgency)
}

/** The application of the code, and field 223 written exactly as the guide writes it. */
function isPlainMessage(code: string, tokens: ReturnType<typeof prodatRegisterGroups>['tokens'], una: EdifactServiceStringAdvice, unb: (typeof tokens)[number] | undefined): boolean {
  const element = una.dataElementSeparator
  const application = canonicalProdatApplicationReferenceForProcessGroup(code === 'Z14' || code === 'Z15' ? 'metering_access' : 'masterdata')
  if (!unb || segmentComposite(unb, 7, una).join() !== application) return false
  return tokens.every((token, index) => {
    if (token.tag !== 'CCI' || segmentComposite(token, 2, una)[0]?.trim().toUpperCase() !== 'Z13') return true
    const value = tokens[index + 1], parts = value ? segmentComposite(value, 1, una) : []
    return segmentUntrimmedRaw(token) === `CCI${element}${element}Z13` && (value?.tag !== 'CAV' || segmentUntrimmedRaw(value) === `CAV${element}${parts[0]}${una.componentDataElementSeparator.repeat(parts.length - 1)}`)
  })
}

/** The evidence with its keys in one order: a diagnostic that has been stored comes back with them in another. */
const evidenceText = (evidence: unknown) => JSON.stringify(evidence, (_, value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : 1)) : value)

/** The projection/negative-response edge additionally needs the real typed209
 * finding, its exact physical occurrence and submitted failure evidence.
 */
export function hasProdatRejectedIdentityDiagnostic(input: Input, diagnostic: ProdatDiagnostic | undefined): boolean {
  if (!validProdatWireDiagnostic(diagnostic) || diagnostic.kind !== 'field' || diagnostic.fieldNumber !== '209'
    || diagnostic.occurrence.scope === 'header' || diagnostic.occurrence.lineIndex !== input.group.lineIndex || !isProdatRejectedIdentityScope(input)) return false
  const state = prodatRegisterFieldState('209', input.group.segments, input.una)!
  // An agency without an identity is a missing installation in the code registry of Z02, and an invalid one in the field matrix.
  const missing = !state.malformed || !segmentComposite(input.group.segments[0], 3, input.una)[0]
  if (diagnostic.errorKind !== 'invalid' && !(diagnostic.errorKind === 'missing' && missing) || diagnostic.errorKind === 'invalid' && !state.malformed
    || diagnostic.errorKind === 'invalid' && evidenceText(diagnostic.failureEvidence) !== evidenceText(state.failureEvidence)) return false
  const actual = prodatErrorOccurrence({code: input.code, rawSegments: input.rawSegments, una: input.una},
    [], diagnostic.occurrence.scope, input.group.lineIndex)
  return !!actual && (['scope', 'messageReference', 'lineIndex', 'lineNumber', 'registerPosition', 'objectId', 'identityAgency', 'lineItemReference'] as const)
    .every(key => diagnostic.occurrence[key] === actual[key])
    && (['objectId', 'lineItemReference', 'customerId'] as const).every(key => {
      const submitted = diagnostic.occurrence.ownReferences?.[key], physical = actual.ownReferences?.[key]
      return !!submitted && !!physical && submitted.kind === physical.kind
        && (submitted.kind !== 'present' || physical.kind === 'present' && submitted.value === physical.value)
    })
}

/** Rejected-only serialization of an exact recognizable original Z04 H LIN.
 * No lawful identity omission or accepted source/object is supplied. */
function isRejectedZ04HIdentityScope(input:Input):boolean {
 const all=prodatRegisterGroups(input.rawSegments,input.una,'Z04')
 if(all.groups.length!==1||all.problems.length)return false
 const own=all.groups[0],lin=own.segments[0]
 const unb=all.tokens.filter(token=>token.tag==='UNB'),unh=all.tokens.filter(token=>token.tag==='UNH'),bgm=all.tokens.filter(token=>token.tag==='BGM')
 if(unb.length!==1||unh.length!==1||bgm.length!==1
  ||segmentComposite(unb[0],7,input.una).join(':')!=='23-DDQ-PRODAT'
  ||!prodatInboundUnhAccepted(segmentComposite(unh[0],2,input.una),edifactInterchangeIsoDate(segmentComposite(unb[0],4,input.una)[0]))
  ||segmentComposite(bgm[0],1,input.una).join(':')!=='Z04'||bgm[0].index>=lin.index
  ||own.messageIndex!==0||own.itemId!==null||own.identityAgency!==input.group.identityAgency
  ||own.lineIndex!==input.group.lineIndex||own.segments[0].index!==input.group.segments[0]?.index
  ||own.segments[0].raw!==input.group.segments[0]?.raw||own.lineNumber!=='1'
  ||!own.validRegisterChain||own.registerCount!==1||own.registerPosition!==1||own.registerIndex!==null)return false
 const item=segmentComposite(lin,3,input.una),number=segmentComposite(lin,1,input.una),state=prodatRegisterFieldState('209',own.segments,input.una)
 if(segmentElementCount(lin,input.una)!==3||number.length!==1||number[0]!=='1'||item.length!==4
  ||item.slice(0,3).some(component=>component!=='')||!['9','89'].includes(item[3])
  ||!state?.present||state.value!==null||!state.malformed)return false
 const selectors=all.tokens.filter(token=>token.tag==='CCI'&&(segmentComposite(token,2,input.una)[0]??'').trim().toUpperCase()==='Z13')
 if(selectors.length!==1)return false
 const cci=selectors[0],index=own.segments.indexOf(cci),cav=own.segments[index+1],parent=own.segments.findIndex(token=>token.tag==='RFF'||token.tag==='NAD')
 if(index<0||parent>=0&&index>=parent||segmentUntrimmedRaw(cci)!==`CCI${input.una.dataElementSeparator}${input.una.dataElementSeparator}Z13`
  ||!cav||cav.tag!=='CAV'||own.segments[index+2]?.tag==='CAV'
   )return false
 const reason=segmentComposite(cav,1,input.una)
 if(segmentElementCount(cav,input.una)!==1||reason.length>5||reason[0]!=='Z25'||reason.slice(1).some(value=>value!=='')
  ||segmentUntrimmedRaw(cav)!==`CAV${input.una.dataElementSeparator}Z25${input.una.componentDataElementSeparator.repeat(reason.length-1)}`)return false
 return reference(own,input.una)!==null
}
