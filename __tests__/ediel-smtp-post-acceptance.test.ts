import {transportJournalFixture} from './fixtures/ediel-transport-journal'
import {closureFixture} from './helpers/closureWireFixtures'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendEdielMessageViaSmtp } from '@/lib/ediel/transport/index.part-2'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'
import type { EdielMessageRow } from '@/lib/ediel/types'

const authority = vi.hoisted(() => ({ grant: vi.fn(), contract: vi.fn(), request: vi.fn(), provider: vi.fn() }))
vi.mock('@/lib/onboarding/infoRequestAuthorization', () => ({
  resolveCurrentInfoRequestScopeAuthorization: async () => ({ scopes: [
    {authorization_document_id:'00000000-0000-4000-8000-000000000009', covers_grid_owner_data:true},
  ] }),
}))
vi.mock('@/lib/customer-operations/customerSiteProcessContext', () => ({
  resolveAuthorizationForOperation: authority.grant, isContractOperationallyReadyForSite: authority.contract,
}))

const mocks = vi.hoisted(() => ({ send: vi.fn(), status: vi.fn(), event: vi.fn(), auditError: null as Error | null,repairError:null as Error|null,rpc:vi.fn(),
 snapshot:{profileKey:'PRODAT:Z01:L:26.A:r3',profileVersionId:'00000000-0000-4000-8000-000000000097',version:'26.A:r3',checksum:'a'.repeat(64)} }))
vi.mock('@/lib/ediel/db', () => ({ updateEdielMessageStatus: mocks.status, createEdielMessageEvent: mocks.event, getEdielRouteProfileByCommunicationRouteId: vi.fn().mockResolvedValue(null) }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: mocks.send }))
vi.mock('@/lib/ediel/mailReadiness', () => ({ assertEdielSmtpReadiness: () => ({ from: 'sender@example.test' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {rpc:mocks.rpc, from: (table: string) => {
  if (table === 'grid_owner_data_requests' || table === 'grid_owner_information_requests') {
    const filters: Record<string, string> = {}
    return { select() { return this }, eq(key: string, value: string) { filters[key] = value; return this },
      maybeSingle: () => authority.request(filters) }
  }
  const q={update:()=>q,eq:()=>q,then:(resolve:(r:{error:Error|null})=>unknown)=>Promise.resolve({error:mocks.auditError}).then(resolve)};return q} } }))
vi.mock('@/lib/ediel/transport/index.part-1', () => ({
  requireActorUserId: () => '00000000-0000-4000-8000-000000000003', assertTransportFamily: vi.fn(),
  encryptionModeFromMimeMode: () => 'none', applyMessageFamilyEncryptionPolicy: () => 'none', assertRouteTransportSecurity: vi.fn(),
  inferAttachmentExtension: () => 'edi', inferBodyText: () => "UNB+original'", resolveSmtpMimeMode: () => 'nodemailer-attachment',
  isEdifactMessage: () => true, normalizeEdifactForSmtp: (s: string) => s, extractEdielSubjectFromPayload: () => 'TEST',
  safePreview: (s: string) => s, storeTransportPayloadSnapshot: vi.fn().mockResolvedValue(undefined),
}))

// Admission is mocked for this persistence-only unit; the shared canonical
// policy still builds/seals/registers the real Z01 expectation plan.
vi.mock('@/lib/ediel/rulebook/sendGuards',async()=>{
 const {resolveCanonicalEdielPolicy}=await import('@/lib/ediel/rulebook/canonicalEdielPolicy')
 const admission=(message:EdielMessageRow)=>{
  expect(message).toMatchObject({id:'00000000-0000-4000-8000-000000000001',company_id:'00000000-0000-4000-8000-000000000002',environment:'test',direction:'outbound',message_family:'PRODAT',message_code:'Z01'})
  expect(message.raw_payload).toBe(raw)
  return{rulePackSnapshot:mocks.snapshot,canonicalPolicy:resolveCanonicalEdielPolicy({family:'PRODAT',messageCode:'Z01',subtypeOrReasonCode:'Z22',direction:'outbound',referenceDate:'2026-09-30',applicationReference:'23-DDQ-PRODAT'})}
 }
 return{assertRulebookAllowsSend:admission,assertRegistryRulebookAllowsSend:async(message:EdielMessageRow)=>admission(message)}
})
let journal:ReturnType<typeof transportJournalFixture>
const uid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const raw=closureFixture({reason:'Z22'}).wire.replace('BGM+Z05','BGM+Z01')

afterEach(() => vi.useRealTimers())

describe('SMTP acceptance followed by persistence failure', () => {
  beforeEach(() => {
    vi.useFakeTimers().setSystemTime(new Date('2026-09-30T12:00:00Z'))
    vi.clearAllMocks()
    mocks.auditError = null
    mocks.repairError=null
    journal=transportJournalFixture({repairFailure:()=>mocks.repairError,original:{companyId:uid(2),actorUserId:uid(3),messageId:uid(1),rawPayload:raw,rulePackSnapshot:mocks.snapshot}});mocks.rpc.mockImplementation(journal.rpc)
    mocks.send.mockImplementation(async(input,entry)=>{await journal.beforeProvider(input,entry);authority.provider();return{ accepted: ['recipient@example.test'], rejected: [], messageId: '<smtp1@example.test>' };})
    mocks.status.mockResolvedValue(undefined)
    mocks.event.mockResolvedValue(undefined)
  })
  const send = (extra: Partial<EdielMessageRow> = {}) => sendEdielMessageViaSmtp({ id: uid(1),company_id:uid(2),environment:'test',direction:'outbound',status:'queued',message_standard:'edifact',raw_payload:raw, message_family: 'PRODAT', message_code: 'Z01', receiver_email: 'recipient@example.test', file_name: 'message.edi', ...extra } as EdielMessageRow, { actorUserId: uid(3) })
  describe('Z01 dispatch authority', () => {
    const row = { id: uid(4), company_id: uid(2), customer_id: uid(5), site_id: uid(6), grid_owner_id: uid(7),
      metering_point_id: uid(8), authorization_document_id: uid(9), status: 'pending', response_payload: {edielMessageId:uid(1),intentId:uid(21),outboundRequestId:uid(22),routeId:uid(23)}, request_scope: 'customer_masterdata' }
    const original = () => ({
      intent_id:uid(21),outbound_request_id:uid(22),communication_route_id:uid(23),grid_owner_data_request_id: row.id, customer_id: row.customer_id, site_id: row.site_id,
      grid_owner_id: row.grid_owner_id, metering_point_id: row.metering_point_id,
      parsed_payload: { draftType: 'prodat_customer_masterdata_outbound', gridOwnerDataRequestId: row.id,
        authorization_document_id: uid(9), power_of_attorney_id: uid(10), customer_contract_id: uid(11) },
    })
    const grant = { allowed: true, authorizationId: uid(9), powerOfAttorneyId: uid(10) }
    beforeEach(() => {
      authority.request.mockReset().mockResolvedValue({ data: row, error: null })
      authority.grant.mockReset().mockResolvedValue(grant)
      authority.contract.mockReset().mockResolvedValue({ ready: true, contractId: uid(11) })
    })
    it('rechecks the same grid-owner grant after journal entry', async () => {
      await send(original())
      expect(authority.provider).toHaveBeenCalledTimes(1)
      expect(authority.grant).toHaveBeenCalledTimes(2)
      expect(authority.grant).toHaveBeenLastCalledWith({companyId:uid(2),customerId:uid(5),siteId:uid(6),contractId:uid(11),requiredScope:'facility_information'})
      expect(authority.request).toHaveBeenLastCalledWith({company_id:uid(2),id:uid(4),customer_id:uid(5),site_id:uid(6)})
    })
    it.each([{allowed:false}, {authorizationId:uid(12)}, {powerOfAttorneyId:uid(13)}])('holds a changed grant %j', async patch => {
      authority.grant.mockResolvedValueOnce(grant).mockResolvedValueOnce({...grant,...patch})
      await expect(send(original())).rejects.toThrow()
      expect(authority.grant).toHaveBeenCalledTimes(2)
      expect(authority.provider).not.toHaveBeenCalled()
    })
    it.each(['company_id','customer_id','site_id','grid_owner_id','metering_point_id','authorization_document_id','id','status'])('holds changed request %s', async key => {
      authority.request.mockResolvedValueOnce({data:row,error:null}).mockResolvedValueOnce({data:{...row,[key]:uid(15)},error:null})
      await expect(send(original())).rejects.toThrow()
      expect(authority.request).toHaveBeenCalledTimes(2)
      expect(authority.provider).not.toHaveBeenCalled()
    })
    it('holds a changed POA reference in the request payload', async () => {
      authority.request.mockResolvedValueOnce({data:row,error:null}).mockResolvedValueOnce({
        data:{...row,request_payload:{power_of_attorney_id:uid(17)}},error:null})
      await expect(send(original())).rejects.toThrow()
      expect(authority.provider).not.toHaveBeenCalled()
    })
    it('holds a production Z01 without an identifiable source', async () => {
      await expect(send({environment:'production'})).rejects.toThrow('Z01 stoppades')
      expect(authority.provider).not.toHaveBeenCalled()
    })
    const lookupRow = {id:uid(4),company_id:uid(2),customer_id:uid(5),customer_site_id:uid(6),grid_owner_id:uid(7),
      status:'waiting_response',request_type:'facility_lookup',channel:'ediel',dispatch_status:'queued',ediel_message_id:uid(1),
      outbound_request_id:uid(22),communication_route_id:uid(23),operation_id:uid(24),requires_poa:true,poa_id:uid(10),customer_contract_id:uid(11)}
    const lookup = () => ({...original(),grid_owner_data_request_id:null,metering_point_id:null,source_operation_id:uid(24),
      parsed_payload:{draftType:'facility_lookup_prodat_z01_outbound',grid_owner_information_request_id:uid(4),
        operation_id:uid(24),intent_id:uid(21),requested_poa_id:uid(10),requested_contract_id:uid(11),requires_poa:true,authorization_document_id:uid(9),power_of_attorney_id:uid(10)}})
    it('rechecks the original facility permission at delivery', async () => {
      authority.request.mockResolvedValue({data:lookupRow,error:null})
      await send(lookup())
      expect(authority.grant).toHaveBeenLastCalledWith(expect.objectContaining({contractId:uid(11)}))
      expect(authority.grant).toHaveBeenCalledTimes(2)
      expect(authority.provider).toHaveBeenCalledTimes(1)
    })
    it.each([{poa_id:null}, {customer_contract_id:null}, {customer_contract_id:uid(15)}, {poa_id:uid(14)}, {operation_id:uid(15)}, {requires_poa:false}, {customer_site_id:uid(16)},
      {status:'cancelled'}, {communication_route_id:uid(18)}, {ediel_message_id:uid(19)}])('blocks changed lookup %j',async patch=>{
      authority.request.mockResolvedValueOnce({data:lookupRow,error:null}).mockResolvedValueOnce({data:{...lookupRow,...patch},error:null})
      await expect(send(lookup())).rejects.toThrow()
      expect(authority.provider).not.toHaveBeenCalled()
    })
    it('holds a facility grant revoked after preparation',async()=>{
      authority.request.mockResolvedValue({data:lookupRow,error:null})
      authority.grant.mockResolvedValueOnce(grant).mockResolvedValueOnce({...grant, allowed:false})
      await expect(send(lookup())).rejects.toThrow()
      expect(authority.provider).not.toHaveBeenCalled()
    })
    it('holds a facility request when the recorded contract is no longer ready',async()=>{
      authority.request.mockResolvedValue({data:{...lookupRow,requires_poa:false,poa_id:null},error:null})
      const input = lookup()
      authority.contract.mockResolvedValueOnce({ready:true,contractId:uid(11)}).mockResolvedValueOnce({ready:false})
      await expect(send({...input,parsed_payload:{...input.parsed_payload,requested_poa_id:null,requires_poa:false,authorization_document_id:null,
        power_of_attorney_id:null,customer_contract_id:uid(11)}})).rejects.toThrow()
      expect(authority.contract).toHaveBeenCalledTimes(2)
      expect(authority.provider).not.toHaveBeenCalled()
    })
    it('holds a revoked contract when there is no document', async () => {
      const input = original()
      authority.request.mockResolvedValue({data:{...row,authorization_document_id:null},error:null})
      authority.contract.mockResolvedValueOnce({ready:true,contractId:uid(11)}).mockResolvedValueOnce({ready:false})
      await expect(send({...input, parsed_payload:{...input.parsed_payload,authorization_document_id:null,power_of_attorney_id:null}})).rejects.toThrow()
      expect(authority.contract).toHaveBeenCalledTimes(2)
      expect(authority.provider).not.toHaveBeenCalled()
    })
  })
  it.each(['atomic projection', 'event'])('preserves acceptance evidence when the %s write throws', async (failure) => {
    if (failure === 'atomic projection') mocks.repairError=new Error('DB unavailable')
    else mocks.event.mockImplementation(async (event) => { if (event.eventType === 'sent') throw new Error('DB unavailable') })
    await expect(send()).rejects.toMatchObject({ code: 'ediel_delivery_uncertain', smtpMessageId: '<smtp1@example.test>' })
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(journal.actions).toContain('observe')
    mocks.repairError=null
    await expect(send()).resolves.toMatchObject({messageId:'<smtp1@example.test>'})
    expect(mocks.send).toHaveBeenCalledTimes(1)
  })
  it('preserves successful SMTP results when persistence succeeds', async () => {
    await expect(send()).resolves.toMatchObject({ messageId: '<smtp1@example.test>' })
    expect(journal.actions).toEqual(['prepare','enter','observe','repair','register'])
  })
  it('treats a returned audit persistence error as reconciliation-required', async () => {
    mocks.auditError = new Error('Audit update rejected')
    await expect(send()).rejects.toMatchObject({ code: 'ediel_delivery_uncertain', smtpMessageId: '<smtp1@example.test>' })
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(journal.actions).toContain('observe')
  })
  it('does not relabel a pre-send failure as uncertain', async () => {
    mocks.event.mockRejectedValue(new Error('Pre-send event failed'))
    await expect(send()).rejects.not.toBeInstanceOf(SmtpDeliveryUncertainError)
    expect(mocks.send).not.toHaveBeenCalled()
  })
})
