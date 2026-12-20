// masterplan: TEN-06
import {beforeEach,expect,it,vi} from 'vitest'
const shared=vi.hoisted(()=>({resolve:vi.fn(),from:vi.fn<(table:string)=>unknown>(()=>{throw Error('no outbound lookup expected')}),identity:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:shared.from}}))
vi.mock('@/lib/ediel/tenant/tenantEdielIdentity',()=>({resolveCanonicalTenantEdielIdentityWithEvidence:shared.identity}))
vi.mock('@/lib/ediel/tenant/resolveInboundTenant',async original=>({...await original<typeof import('@/lib/ediel/tenant/resolveInboundTenant')>(),resolveInboundTenantFromIdentifiers:shared.resolve}))
import {resolveTenantForInboundEdiel} from '@/lib/inbound-mail/inboundTenantResolver'
import type {ParsedEdifactEnvelope} from '@/lib/inbound-mail/edielEmailParser'
const tenantA='7300000000001',agent='7300000000009',tenantB='7300000000002'
function parsed(family:'PRODAT'|'UTILTS',nads:string,parties:Record<string,string[]>):ParsedEdifactEnvelope{
 return {rawPayload:`UNB+UNOC:3+${tenantA}:14+${agent}:14+261003:1200+REF'UNH+1+${family}:D:96B:UN:E2SE6A'BGM+Z04+DOC+9'${nads}UNT+3+1'UNZ+1+REF'`,messageFamily:family,messageCode:'Z04',messageFunctionCode:'9',acknowledgementRequestCode:null,interchangeReference:'REF',transactionReference:null,senderEdielId:tenantA,senderSubAddress:null,receiverEdielId:agent,receiverSubAddress:null,applicationReference:null,bgmReference:'DOC',messageTypeVersion:{syntaxIdentifier:null,directoryVersion:null,release:null,controllingAgency:null,associationAssignedCode:null},references:{},parties,dates:{},locations:{},quantities:[],errorCodes:[],freeText:[],segments:[],lineGroups:[]} as ParsedEdifactEnvelope}
beforeEach(()=>{shared.resolve.mockReset().mockResolvedValue({status:'unresolved',companyId:null,reasons:[],candidateCompanyIds:[],evidence:[],warnings:[]})})
it('never takes the sender NAD+MS as legal receiver when the receiver NAD is absent behind a shared transport agent',async()=>{
 await resolveTenantForInboundEdiel({environment:'test',parsed:parsed('PRODAT',`NAD+MS+${tenantA}::260'`,{MS:[tenantA]})})
 expect(shared.resolve).toHaveBeenCalledOnce()
 expect(shared.resolve.mock.calls[0][0].marketActorEdielId).not.toBe(tenantA)
})
it('uses only the family legal receiver qualifier: PRODAT DO and UTILTS MR',async()=>{
 await resolveTenantForInboundEdiel({environment:'test',parsed:parsed('PRODAT',`NAD+MS+${tenantA}::260'NAD+DO+${tenantB}::260'`,{MS:[tenantA],DO:[tenantB]})})
 await resolveTenantForInboundEdiel({environment:'test',parsed:parsed('UTILTS',`NAD+MS+${tenantA}::260'NAD+MR+${tenantB}::260'`,{MS:[tenantA],MR:[tenantB]})})
 expect(shared.resolve.mock.calls.map(call=>call[0].marketActorEdielId)).toEqual([tenantB,tenantB])
})
it('does not accept a DDQ or receiver qualifier from another family as legal receiver',async()=>{
 await resolveTenantForInboundEdiel({environment:'test',parsed:parsed('PRODAT',`NAD+MR+${tenantA}::260'`,{MR:[tenantA],DDQ:[tenantA]})})
 expect(shared.resolve.mock.calls[0][0].marketActorEdielId).not.toBe(tenantA)
})

it('R07 holds a conflicting PRODAT subaddress without redirecting the legal receiver or inventing a CONTRL', async () => {
  const { resolveInboundTenantFromIdentifiers } = await vi.importActual<typeof import('@/lib/ediel/tenant/resolveInboundTenant')>('@/lib/ediel/tenant/resolveInboundTenant')
  const profile = { id: 'p', company_id: 'B', environment: 'test', mailbox_id: 'mail', direction: 'inbound',
    is_enabled: true, is_active: true, message_family: 'PRODAT', message_code: 'Z04', application_reference: '23-DDQ-PRODAT',
    own_ediel_id: agent, own_subaddress: 'PRODAT', subaddress_required: true, counterparty_ediel_id: tenantA }
  const route = { ...profile, id: 'alternative', own_subaddress: 'OTHER' }
  let truncated = false
  const profiles: Array<Record<string, unknown>> = [profile, { ...route, company_id: 'A' }]
  shared.identity.mockResolvedValue({ identity: { legalEdielId: tenantB, transportEdielId: agent, roleCodes: ['electricity_supplier'] }, evidence: {} })
  shared.from.mockImplementation(table => {
    const data = table === 'ediel_route_profiles' ? profiles : table === 'tenant_actor_identifiers'
      ? [{ company_id: 'B', valid_from: '2020-01-01T00:00:00Z' }] : []
    const q = { select: () => q, eq: () => q, limit: () => q, abortSignal: () => q,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data, count: truncated && table === 'ediel_route_profiles' ? data.length + 1 : data.length, error: null }).then(resolve) }
    return q
  })
  const run = (receiverSubaddress: string) => resolveInboundTenantFromIdentifiers({
    environment: 'test', mailboxId: 'mail', senderEdielId: tenantA, receiverEdielId: agent, marketActorEdielId: tenantB,
    receiverSubaddress, applicationReference: '23-DDQ-PRODAT', messageFamily: 'PRODAT', messageCode: 'Z04',
  })
  try {
    expect(await run('PRODAT')).toMatchObject({ status: 'resolved', companyId: 'B' })
    const held = await run('OTHER')
    expect(held).toMatchObject({ status: 'unresolved', companyId: null, reasons: [expect.stringMatching(/B.Q22.*CONTRL/)] })
    expect(held.legalReceiverUnknown).toBeUndefined()
    profiles.push({ ...route, counterparty_ediel_id: tenantB, sender_ediel_id: tenantA })
    expect.soft(await run('OTHER')).toMatchObject({ status: 'unresolved', companyId: null })
    profiles.pop()
    for (const patch of [
      { mailbox_id: 'other' }, { environment: 'production' }, { is_enabled: false }, { is_active: false },
      { direction: 'outbound' }, { valid_from: '2099-01-01T00:00:00Z' }, { valid_to: '2020-01-01T00:00:00Z' },
      { message_code: 'Z14' }, { application_reference: '23-DGI-PRODAT' },
    ]) {
      profiles.push({ ...route, ...patch })
      expect(await run('OTHER'), JSON.stringify(patch)).toMatchObject({ status: 'unresolved', companyId: null })
      profiles.pop()
    }
    profiles.push(route)
    expect(await run('OTHER')).toMatchObject({ status: 'resolved', companyId: 'B' })
    profiles.pop()
    profiles.push({ ...route, message_code: null })
    expect(await run('OTHER')).toMatchObject({ status: 'resolved', companyId: 'B' })
    for (const fields of [
      { own_subaddress: 'OTHER', receiver_message_subaddress: 'PRODAT' },
      { own_subaddress: null, receiver_message_subaddress: 'PRODAT' },
      { own_subaddress: null, receiver_subaddress: 'PRODAT' },
      { own_subaddress: null, receiver_sub_address: 'PRODAT' },
    ]) {
      profiles.splice(0, profiles.length, { ...profile, ...fields })
      expect.soft(await run('OTHER'), JSON.stringify(fields)).toMatchObject({ status: 'unresolved', companyId: null })
      expect(await run('PRODAT')).toMatchObject({ status: 'resolved', companyId: 'B' })
    }
    truncated = true
    expect(await run('PRODAT')).toMatchObject({ status: 'unresolved', companyId: null, reasons: [expect.stringMatching(/ofullständig/i)] })
    truncated = false
    profiles.splice(0, profiles.length, { ...profile, direction: 'outbound' }, { ...profile, valid_to: '2020-01-01T00:00:00Z' })
    expect(await run('OTHER')).toMatchObject({ status: 'resolved', companyId: 'B' })
  } finally { shared.from.mockReset(); shared.identity.mockReset() }
})

it('keeps other companies out of the legal receiver’s routing evidence and stored diagnostics', async () => {
  const { resolveInboundTenantFromIdentifiers, tenantResolutionForStorage } = await vi.importActual<typeof import('@/lib/ediel/tenant/resolveInboundTenant')>('@/lib/ediel/tenant/resolveInboundTenant')
  const profile = { id: 'profile-B', company_id: 'B', environment: 'test', mailbox_id: 'mail', direction: 'inbound',
    is_enabled: true, is_active: true, message_family: 'PRODAT', message_code: 'Z04', application_reference: '23-DDQ-PRODAT',
    own_ediel_id: agent, own_subaddress: 'PRODAT', subaddress_required: true, counterparty_ediel_id: tenantA }
  const foreign = { ...profile, id: 'profile-A', company_id: 'A' }
  const profiles = [profile, foreign]
  shared.identity.mockResolvedValue({ identity: { legalEdielId: tenantB, transportEdielId: agent, roleCodes: ['electricity_supplier'] }, evidence: {} })
  shared.from.mockImplementation(table => {
    let data: Array<Record<string, unknown>> = table === 'ediel_route_profiles' ? profiles : table === 'tenant_actor_identifiers'
      ? [{ company_id: 'B', valid_from: '2020-01-01T00:00:00Z' }] : []
    let limit = Infinity
    const q = { select: () => q, eq: (key: string, value: string) => {
      if (key === 'company_id') data = data.filter(row => row.company_id === value)
      return q
    }, limit: (n: number) => { limit = n; return q }, abortSignal: () => q,
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: data.slice(0, limit), count: data.length, error: null }).then(resolve) }
    return q
  })
  const run = () => resolveInboundTenantFromIdentifiers({ environment: 'test', mailboxId: 'mail', senderEdielId: tenantA,
    receiverEdielId: agent, marketActorEdielId: tenantB, receiverSubaddress: 'PRODAT',
    applicationReference: '23-DDQ-PRODAT', messageFamily: 'PRODAT', messageCode: 'Z04' })
  try {
    const result = await run()
    expect(result).toMatchObject({ companyId: 'B', status: 'resolved', candidateCompanyIds: ['B'] })
    expect(result.evidence).toContainEqual(expect.objectContaining({ companyId: 'B', details: expect.objectContaining({ routeProfileId: 'profile-B' }) }))
    expect.soft(result.evidence.every(item => item.companyId === 'B')).toBe(true)
    const mixed = { ...result, candidateCompanyIds: ['B', 'A'], evidence: [...result.evidence,
      { ...result.evidence[0], companyId: 'A', details: { routeProfileId: 'profile-A' } }] }
    const stored = tenantResolutionForStorage(mixed)
    expect.soft(stored.candidateCompanyIds).toEqual(['B'])
    expect.soft(JSON.stringify(stored)).not.toContain('profile-A')
    profiles.push(...Array.from({ length: 999 }, (_, i) => ({ ...foreign, id: 'other-' + i, is_active: false })))
    expect.soft(await run()).toMatchObject({ companyId: 'B', status: 'resolved' })
    profiles.splice(1, 1000, ...Array.from({ length: 1000 }, (_, i) => ({ ...profile, id: 'own-' + i })))
    expect(await run()).toMatchObject({ companyId: null, status: 'unresolved' })
  } finally {
    shared.from.mockReset()
    shared.identity.mockReset()
  }
})
