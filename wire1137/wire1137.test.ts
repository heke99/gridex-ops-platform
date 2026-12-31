// masterplan: AT-Z13V-ESCO
// Bounded profile/source projection: the origin and actor below are
// explicit synthetic inputs. No persisted request, native grant or send proof.
import { beforeEach, describe, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
import {resolveCanonicalOutboundVersion} from '@/lib/ediel/core/versionRegistry'
import {prodatMessageTypeToken} from '@/lib/ediel/prodat/registry'
import { buildServicePermissionDraft } from '@/lib/ediel/intent/renderers/servicePermission'
import { buildServiceReportingContext } from '@/lib/ediel/services/reporting'
import { assertReportingAuthority } from '@/lib/ediel/prodat/prodatReportingPermissionAuthority'
import { validateProdatReportingPermission } from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import { resolveCanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import { tokenizeEdifact, segmentComposite } from '@/lib/ediel/core/edifactTokenizer'
import { applyPermissionEvent } from '@/lib/ediel/permissions/permissionEngine'
import type { ServicePermissionOriginBasis } from '@/lib/ediel/services/permissionOrigin'
import type { EdielMessageIntent } from '@/lib/ediel/intent/types'
import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import type { ProdatDateEventRow } from '@/lib/ediel/prodat/prodatDateEventAuthority'

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function supplied<T>(value: T | undefined): T {
  if (value === undefined) throw Error('rendered authority row field required')
  return value
}
function fixture() {
  // Same declared input contract used by the existing service-origin suite;
  // these values do not stand in for the private origin RPC's authorization.
  const basis: ServicePermissionOriginBasis = {
    status: 'authorized', companyId: uid(1), assignmentId: uid(2), assignmentVersion: 1,
    scopeBasisVersion: 1, permissionId: uid(3), permissionStateVersion: 0, code: 'Z13',
    environment: 'test', providerActorId: uid(4), dsoActorId: uid(5), legalSenderId: '21660',
    legalReceiverId: '54321', customerId: uid(6),
    customer: { org_number: '5560360793', company_name: 'Synthetic Customer', country: 'SE', birth_date: '1990-01-01' },
    mode: 'V', requestedMethod: 'Z04', agreementReference: 'SOURCE-AGREEMENT', purposeCode: 'B72',
    frequency: 'D', reportingTerm: 'bounded', customerClassification: 'nonprivate', terminationReason: null,
    evidenceId: uid(7), evidenceSha256: 'a'.repeat(64), evidenceVersion: 'DECLARED-FIXTURE', li: null,
    objects: [{ point: null, permissionId: null, product: '8716867000030', gridArea: 'TES',
      reportStart: '2026-09-01T00:00:00+01:00', reportEnd: '2027-01-01T00:00:00+01:00' }],
  }
  const intent: EdielMessageIntent = {
    market: 'electricity', messageFamily: 'PRODAT', businessProcess: 'metering_permission', direction: 'outbound',
    senderEdielId: '99111', receiverEdielId: '54321', idempotencyKey: 'DECLARED-INTENT',
    validationStatus: 'validated', renderStatus: 'not_rendered', outboxStatus: 'not_queued',
    id: uid(8), routeProfileId: uid(9), companyId: uid(1), environment: 'test', messageCode: 'Z13',
    transactionReference: 'OWN-Z13-LI', interchangeReference: 'OWN-UNB', messageReference: '1',
    applicationReference: '23-DGI-PRODAT', payload: { externalReference: 'OWN-DOCUMENT', authorizationReference: 'SOURCE-AGREEMENT' },
  }
  const routeContext = {
    companyId: uid(1), environment: 'test', actor: { tenantIdentity: { legalActorId: uid(4) }, legalActorEdielId: '21660' },
    senderEdielId: '99111', receiverEdielId: '54321', senderSubAddress: null, receiverSubAddress: null,
    receiverMessageSubAddress: null, applicationReference: '23-DGI-PRODAT', route: { id: uid(10) },
    routeRuntime: { route_profile_id: uid(9) }, mailbox: null, receiverEmail: 'dso@example.invalid',
  } as Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>
  return { basis, intent, routeContext, actorUserId: uid(11), outboundRequestId: uid(12) }
}
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { validateEdifactSyntax } from '@/lib/ediel/core/syntaxValidator'
import { resolveCanonicalRuntimeDecision } from '@/lib/ediel/core/runtimeDecision'
import { getVerifiedSupplierSwitchActivationReadiness } from '@/lib/operations/supplierSwitchActivation'
import { renderProdat } from '@/lib/ediel/prodat/engine'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { parseInboundEmailContent } from '@/lib/inbound-mail/edielEmailParser'
import { selectedAddressFact, selectedInvoiceeFact } from '@/__tests__/fixtures/prodat-ud'
import { buildCancellationProspectiveZ04 } from '@/scripts/helpers/ediel-cancellation-prospective-source-2ea'

export const month = '2026-11'
export const start = month + '-01'
export const end = '2026-12-01'
const brp = '48800'
const identity = 'REDACTED_NUMBER' // same synthetic subject as the isolated agentSupplyChain fixture
export const sha = x => createHash('sha256').update(x).digest('hex')
export function must(ok, code) {
  if (!ok) throw new Error('A4_' + code)
}
async function switch887(companyId, run, poa, network, sub) {
  must(/^[0-9a-f]{32}$/.test(run) && /^[A-Z0-9-]{1,35}$/i.test(poa), 'scope')
  const ref = sha(run).slice(0, 10).toUpperCase()
  const sender = '21660'
  const first = '735999' + BigInt('0x' + sha(run).slice(0, 10)).toString().padStart(11, '0').slice(-11)
  const check = [...first].reduce((n, d, i) => n + Number(d) * (i % 2 ? 1 : 3), 0)
  const point = first + ((10 - check % 10) % 10)
  const document = 'DOC' + ref, transaction = 'LI' + ref, interchange = 'IN' + ref
  const applicationReference = '23-DDQ-PRODAT'
  const selectedVersion=await resolveCanonicalOutboundVersion({family:'PRODAT',code:'Z03',environment:'test'})
  if(!selectedVersion) throw Error('version required')
  const messageTypeToken=prodatMessageTypeToken(selectedVersion)
  expect(messageTypeToken).toBe('PRODAT:D:97A:UN:E2SE6A')
  const generatedAt = new Date('2026-09-16T10:00:00Z')
  const rendered = renderProdat({ generatedAt,
    code: 'Z03', mode: 'test', variant: 'L', portalSnapshot: { reasonForTransaction: 'Z22', meteringMethod: 'Z03' },
    actor: { senderEdielId: sender, receiverEdielId: network }, route: { applicationReference, receiverSubAddress:sub },
    version: { selectedVersion, messageTypeToken },
    context: {
      code: 'Z03', bgmReference: document, transactionReference: transaction,
      senderEdielId: sender, receiverEdielId: network, legalSenderId: sender, legalReceiverId: network,
      customerName: 'Syntetisk Kund', customerId: identity, customerIdCodeListQualifier: 'SE2', customerIdAgency: '260',
      meterPointId: point, meterPointIdAgency: '9', gridAreaId: 'TES', startDate: start,
      customerAddress: 'Street', customerCity: 'Town', customerPostalCode: '12345', customerCountry: 'SE',
      siteAddress: 'Street', siteCity: 'Town', sitePostalCode: '12345', siteCountry: 'SE',
      reasonForTransaction: 'Z22', meteringMethod: 'Z03', powerOfAttorneyReference: poa, balanceResponsibleId: brp,
      dependentConditionFacts: {
        market: 'electricity', endUserAddressObjects: [selectedAddressFact(point, companyId, '9', identity, ['Street'], 'SE2')],
        invoiceeObjects: [selectedInvoiceeFact(point, companyId, '9', identity, ['Street'], 'SE2', '12345', 'Town')],
      },
    },
  })
  must(rendered.issues.every(issue => issue.severity !== 'error'), 'render')
  const z03 = EdifactEnvelopeCodec.encode({ createdAt: generatedAt,
    sender, receiver: network, senderQualifier:'ZZ',receiverQualifier:'ZZ',receiverSubAddress:sub,
    interchangeReference: interchange, applicationReference, acknowledgementRequest: true, environment: 'test',
    messages: [{ messageReference: 'M1', messageTypeToken, businessSegments: rendered.segments }],
  })
  return z03
}
import {readFileSync,writeFileSync} from 'node:fs'
const targets=JSON.parse(readFileSync('../candidates893.json','utf8'))
vi.mock('server-only',()=>({}))
it('recipient and role projection with no network', async()=>{
 vi.useFakeTimers({toFake:['Date']})
 vi.setSystemTime(new Date('2026-09-16T10:00:00Z'))
 const fingerprints:string[]=[]
 try{
 for (const date of ['2026-09-16','2026-12-31','2027-01-01']){
  for (const code of ['Z03','Z13']) {
   for(const environment of ['test','production'] as const){
    const v=await resolveCanonicalOutboundVersion({family:'PRODAT',code,environment,date})
    if(!v) throw Error('missing '+code)
    expect(prodatMessageTypeToken(v)).toBe('PRODAT:D:97A:UN:E2SE6A')
    console.log(date,code,environment,v)
   }
  }
 }
 expect(targets.length).toBe(167)
 for(const target of targets){
   const f=fixture()
   f.basis.legalReceiverId=target.id
   f.intent.senderEdielId=f.routeContext.senderEdielId='21660'
   f.intent.receiverEdielId=f.routeContext.receiverEdielId=target.id
   f.routeContext.receiverSubAddress=target.sub
   f.routeContext.receiverEmail=target.address
   const draft=await buildServicePermissionDraft(f)
   expect(draft.receiverEmail===target.address).toBe(true)
   const z03=await switch887(uid(1),'0123456789abcdef0123456789abcdef','POA1234',target.id,target.sub)
   for(const [code,role,wire] of [['Z03','DDQ',z03],['Z13','DGI',draft.rawPayload!]]){
     const x=EdifactEnvelopeCodec.decode(wire)
     expect([x.environment,x.sender,x.senderQualifier,x.senderSubAddress,x.receiver,x.receiverSubAddress,x.applicationReference,x.messageCount]).toEqual(['test','21660','ZZ',null,target.id,target.sub,'23-'+role+'-PRODAT',1])
     expect(wire.includes('BGM+'+code)).toBe(true)
     expect(wire.includes('NAD+FR+21660:160:SVK')).toBe(true)
     expect(wire.includes('NAD+DO+'+target.id+':160:SVK')).toBe(true)
     fingerprints.push(sha(wire))
   }
 }
 expect(io.rpc).not.toHaveBeenCalled();expect(io.from).not.toHaveBeenCalled()
 expect(new Set(fingerprints).size).toBe(334)
 const all=fingerprints.join('\n')+'\n'
 const prior=readFileSync('./projection887.sha256','utf8')
 expect(sha(prior)).toBe('9b222d5022069aee07fa180767b94ece763eb934af0063bb415b2bbea3514a2a')
 expect(fingerprints.filter((x,i)=>x!==prior.split('\n')[i]).length).toBe(0)
 expect(sha(all)).toBe(sha(prior))
 }finally{vi.useRealTimers()}
},30000)
