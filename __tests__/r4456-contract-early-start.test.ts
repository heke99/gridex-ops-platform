// r4456: NY.12
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  offer: vi.fn(), save: vi.fn(), read: vi.fn(), finalize: vi.fn(), wait: vi.fn(),
  consent: vi.fn(), confirmation: vi.fn(), scope: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: () => { throw new Error('redirect') }, unstable_rethrow: () => undefined,
}))
vi.mock('@/lib/customer-legal/earlyStartRequest', () => ({
  hasWithdrawalInformation: (key:string) => key === 'withdrawal_right',
  getEarlyStartOffer: io.offer, recordEarlyStartRequest: io.save,
}))
vi.mock('@/lib/customer-contracts/waitingNewBusiness', () => ({ getNewBusinessWait: io.wait }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({
  attemptContractConfirmationDelivery: io.confirmation, loadContractConfirmationState: async () => 'pending',
}))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', () => ({
  ensureDynamicPriceConsentForSigning: io.consent, DYNAMIC_PRICE_RISK_VERSION: 'test', DYNAMIC_PRICE_RISK_INFORMATION: [],
}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn() }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: vi.fn() }))
vi.mock('@/lib/email/emailOutbox', () => ({ sendContractSignatureEmailNow: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc(name: string, args: Record<string, unknown>) {
    if (name === 'gridex_get_customer_contract_signature_receipt_v1') return io.read()
    if (name === 'gridex_finalize_customer_contract_signature_v2') return io.finalize()
    if (name === 'gridex_finalize_customer_contract_signature_v4') return io.finalize(args)
    throw new Error('unexpected port')
  },
} }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (company:string, table:string, columns:string) => {
  const filters: Record<string,unknown> = {}
  const q = {
    eq: (k:string,v:string) => { filters[k] = v; return q },
    is: (k:string,v:null) => { filters[k] = v; return q },
    maybeSingle: async () => columns === 'contract_product_version_id,customer_site_id,site_id'
      ? { data: { contract_product_version_id: 'p' } }
      : table === 'customers' && columns === 'customer_type' ? { data: { customer_type: 'private' } }
      : io.scope(company, table, columns, filters),
  }
  return q
} }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => {
  const q = { unscoped: () => q, from: () => q, select: () => q, eq: () => q,
    maybeSingle: async () => ({ data: { power_of_attorney_required: false } }) }
  return q
} }))

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { signContractAction } from '@/app/sign/contract/[token]/actions'
import { finalizeOnlineContractSignature } from '@/lib/customer-contracts/onlineSigning'

const token = 'a'.repeat(64)
const text = 'Testtext från den godkända versionen.'
const obligation = {
  version: 'payment_obligation_v1',
  text: 'Jag godkänner att beställningen av el innebär att jag blir betalningsskyldig enligt avtalet.',
  button: 'Beställ el med betalningsskyldighet',
}
const orderConfirmation = { payment_obligation: { version: obligation.version, accepted: true } }
const pending = (company: string) => ({
  order_terms: { payment_obligation: obligation }, used_at: null, signed_at: null,
  company_id: company, customer_id: 'customer', contract_id: 'contract', request_id: 'request',
  company_name: 'Test', customer_name: 'Test', contract_name: 'Test', contract_type: 'fixed', status: 'pending_signature',
  expires_at: '2031-02-01T10:00:00Z', channel: 'internal', offer_reference: 'offer',
  legal_versions: [{ module_key: 'withdrawal_right' }], pricing_snapshot: {}, pricing_snapshot_sha256: 'b'.repeat(64),
  legal_bundle_version_id: 'bundle', contract_publication_version_id: 'pub', price_plan_version_id: 'plan',
})
const accepted = '2031-01-02T10:00:00Z'
const signed = (company: string) => ({
  ...pending(company), status: 'signed', order_terms: null, signed_at: accepted, used_at: accepted, already_signed: false,
})
const waiting = (company: string) => ({
  ...pending(company), waiting: true, waiting_id: 'wait', action: 'contract_sign', requested_at: accepted,
})
const render = async () => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token }) }))
async function submit(...values: string[]) {
  const form = new FormData()
  form.set('token', token)
  form.set('payment_obligation', obligation.version)
  form.set('company_id', 'untrusted')
  form.set('contract_id', 'untrusted')
  form.set('request_id', 'untrusted')
  for (const value of values) form.append('early_start_request', value)
  await expect(signContractAction(form)).rejects.toThrow('redirect')
}

beforeEach(() => {
  vi.resetAllMocks()
  io.read.mockResolvedValue({ data: pending('own') })
  io.finalize.mockResolvedValue({ data: signed('own') })
  io.wait.mockResolvedValue({ held: false, waiting: null })
  io.offer.mockResolvedValue({ text, version: 1 })
  io.save.mockResolvedValue(true)
  io.confirmation.mockResolvedValue({ state: 'pending', error: null })
})

it.each(['own', 'agent-a', 'agent-b'])('shows a voluntary unchecked offer and binds it to the verified signature for %s', async company => {
  io.read.mockResolvedValue({ data: pending(company) })
  io.finalize.mockResolvedValue({ data: signed(company) })
  const html = await render()
  const scope = { companyId: company, customerId: 'customer', contractId: 'contract' }
  expect(io.offer).toHaveBeenCalledWith(scope)
  const checkbox = html.match(/<input[^>]+name="early_start_request"[^>]*>/)?.[0]
  expect(checkbox).toContain('type="checkbox"')
  expect(checkbox).toContain('value="1"')
  expect(checkbox).not.toMatch(/checked|required/i)
  expect(html.includes(text)).toBe(true)
  await submit('1')
  expect(io.save).toHaveBeenCalledExactlyOnceWith({ ...scope, reference: 'request', source: 'signing', version: 1 })
  expect(io.save.mock.invocationCallOrder[0]).toBeGreaterThan(io.finalize.mock.invocationCallOrder[0])
  expect(io.confirmation).toHaveBeenCalledTimes(1)
})
it('captures a successful approval awaiting the actor test, but never a later click', async () => {
  io.wait.mockResolvedValue({ held: true, waiting: null })
  io.finalize.mockResolvedValue({ data: waiting('own') })
  await submit('1')
  expect(io.save).toHaveBeenCalledTimes(1)
  io.wait.mockResolvedValue({ held: true, waiting: { requestKey: 'request', requestedAt: accepted } })
  expect((await render()).includes('early_start_request')).toBe(false)
  await submit('1')
  expect(io.save).toHaveBeenCalledTimes(1)
  expect(io.confirmation).not.toHaveBeenCalled()
})
it('omits absent offers and ignores unchecked, ambiguous, malformed and stale versions without blocking signing', async () => {
  io.offer.mockResolvedValue(null)
  expect((await render()).includes('early_start_request')).toBe(false)
  await submit('1')
  io.offer.mockResolvedValue({ text, version: 2 })
  await submit()
  await submit('2', '2')
  await submit('2.0')
  await submit('1')
  expect(io.save).not.toHaveBeenCalled()
  expect(io.confirmation).toHaveBeenCalledTimes(5)
})
it('rejects mismatched and replayed receipts, including waiting approvals', async () => {
  for (const result of [signed('foreign'), waiting('foreign'), { ...signed('own'), already_signed: true },
    { ...signed('own'), contract_id: 'other' }, { ...waiting('own'), request_id: 'other' },
    { ...signed('own'), customer_id: 'other' }, pending('own')]) {
    io.finalize.mockResolvedValue({ data: result })
    await submit('1')
  }
  io.read.mockResolvedValue({ data: signed('own') })
  io.finalize.mockResolvedValue({ data: signed('own') })
  expect((await render()).includes('early_start_request')).toBe(false)
  await submit('1')
  expect(io.save).not.toHaveBeenCalled()
})
it('preserves existing consent and signing failures without saving the optional request', async () => {
  io.consent.mockRejectedValueOnce(new Error('consent'))
  await expect(finalizeOnlineContractSignature({ token, earlyStartVersion: 1, orderConfirmation })).rejects.toThrow('consent')
  expect(io.finalize).not.toHaveBeenCalled()
  io.finalize.mockResolvedValue({ error: new Error('refused') })
  await expect(finalizeOnlineContractSignature({ token, earlyStartVersion: 1, orderConfirmation })).rejects.toThrow('refused')
  expect(io.save).not.toHaveBeenCalled()
})
it('continues confirmation if an optional port fails', async () => {
  io.offer.mockRejectedValueOnce(new Error('unavailable'))
  await submit('1')
  io.save.mockRejectedValueOnce(new Error('unavailable'))
  await submit('1')
  expect(io.save).toHaveBeenCalledTimes(1)
  expect(io.confirmation).toHaveBeenCalledTimes(2)
})

const newStart = (specific:boolean, day='2031-02-01') => ({
  ...pending('own'), starts_at:day,
  switch_start:{review:'f'.repeat(64),source:'internal_offer_switch',direction:'consumption',
    mode:specific?'specific_date':'earliest_possible',day,expected:day,calculated:specific?null:day},
})
function basis(html:string) {
  const match=html.match(/<input[^>]*name="switch_start_basis"[^>]*value="([a-f0-9]{64})"/)
  expect(match).toBeTruthy()
  return match![1]
}
async function submitStart(bases:string[],early?:string,paid = true){
  const form=new FormData()
  form.set('token',token)
  for(const proof of bases)form.append('switch_start_basis',proof)
  if(paid)form.set('payment_obligation', obligation.version)
  if(early)form.append('early_start_request',early)
  await expect(signContractAction(form)).rejects.toThrow('redirect')
}
it.each([true,false])('displays the exact start and does not infer a separate early-start request, specific=%s',async fixed=>{
 io.read.mockResolvedValue({data:newStart(fixed)})
 const html=await render()
 expect(html).toContain(fixed?'bestämt datum':'snarast möjligt')
 expect(html).toContain('1 februari 2031')
 expect(html.match(/<input[^>]+name="early_start_request"[^>]*>/)?.[0]).not.toMatch(/checked|required/i)
 await submitStart([basis(html)])
 expect(io.finalize).toHaveBeenCalledTimes(1)
 expect(io.save).not.toHaveBeenCalled()
})
it('keeps the voluntary early request tied to the exact accepted receipt',async()=>{
 io.read.mockResolvedValue({data:newStart(false)})
 const proof=basis(await render())
 await submitStart([proof],'1')
 expect(io.save).toHaveBeenCalledExactlyOnceWith({companyId:'own',customerId:'customer',contractId:'contract',reference:'request',source:'signing',version:1})
})
it('refuses stale, missing or double display proofs before consent or acceptance',async()=>{
 const original=newStart(false)
 io.read.mockResolvedValue({data:original})
 const proof=basis(await render())
 await submitStart([],'1')
 await submitStart([proof,proof],'1')
 for(const row of [newStart(true),newStart(false,'2031-02-02'),pending('own'),{...original,company_id:'other'},
  {...original,contract_id:'other'},{...original,customer_id:'other'},{...original,request_id:'other'},
  {...original,pricing_snapshot_sha256:'e'.repeat(64)}]){
   io.read.mockResolvedValue({data:row})
   await submitStart([proof],'1')
 }
 expect(io.consent).not.toHaveBeenCalled()
 expect(io.finalize).not.toHaveBeenCalled()
 expect(io.save).not.toHaveBeenCalled()
})
it('holds conflicting or incomplete data without rendering the form',async()=>{
 const row=newStart(false)
 for(const change of [{source:'other'},{mode:'other'},{day:null},{direction:'production'},{expected:null},{calculated:null},{calculated:'2031-02-02'}]){
  io.read.mockResolvedValue({data:{...row,switch_start:{...row.switch_start,...change}}})
  expect(await render()).not.toContain('name="token"')
 }
 expect(io.offer).not.toHaveBeenCalled()
})
it('signed or older receipts do not inherit an unverified mode',async()=>{
 io.read.mockResolvedValue({data:{...newStart(true),...signed('own')}})
 expect(await render()).not.toContain('bestämt datum')
 io.read.mockResolvedValue({data:pending('own')})
 expect(await render()).not.toContain('switch_start_basis')
})

it('binds the reviewed document and order to the first write and refuses a changed digest', async () => {
  const row = newStart(true)
  io.read.mockResolvedValue({ data: row })
  const proof = basis(await render())
  const changed = { ...row, switch_start: { ...row.switch_start, review: 'a'.repeat(64) } }
  io.read.mockResolvedValue({ data: changed })
  await submitStart([proof], '1')
  expect(io.consent).not.toHaveBeenCalled()
  expect(io.finalize).not.toHaveBeenCalled()
  expect(io.save).not.toHaveBeenCalled()
  await submitStart([basis(await render())], '1')
  expect(io.finalize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    p_order_confirmation: { ...orderConfirmation, switch_review: { review: 'a'.repeat(64), early_version: 1 } },
  }))
})

it.each([null, 'b'.repeat(63), 'C'.repeat(64), 1])('rejects a missing or malformed source digest %s', async review => {
  const row = newStart(true)
  io.read.mockResolvedValue({ data: { ...row, switch_start: { ...row.switch_start, review } } })
  expect(await render()).not.toContain('name="token"')
  expect(io.finalize).not.toHaveBeenCalled()
})

it('preserves the independent payment requirement and leaves the early request unselected', async () => {
  const row = { ...newStart(false), order_terms: { payment_obligation: {
    version: 'payment_obligation_v1', text: obligation.text, button: 'Beställ el med betalningsskyldighet',
  } } }
  io.read.mockResolvedValue({ data: row })
  const proof = basis(await render())
  await submitStart([proof], undefined, false)
  expect(io.finalize).not.toHaveBeenCalled()
  const payment = { accepted: true, version: 'payment_obligation_v1' }
  await finalizeOnlineContractSignature({
    token, switchStartBasis: proof, orderConfirmation: { payment_obligation: payment }, requestedMeteringMethod: 'Z03',
  })
  expect(io.finalize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    p_order_confirmation: { payment_obligation: payment, switch_review: { review: 'f'.repeat(64), early_version: null } },
    p_requested_method: 'Z03',
  }))
  expect(io.save).not.toHaveBeenCalled()
})

it('does not silently move a start that is no longer available', async () => {
  io.read.mockResolvedValue({ data: newStart(false, '2020-01-02') })
  await submitStart([basis(await render())])
  expect(io.finalize).not.toHaveBeenCalled()
  expect(io.consent).not.toHaveBeenCalled()
})

const sale = {
  id: 'contract', company_id: 'own', customer_id: 'customer', contract_publication_version_id: 'pub',
  signed_at: null, status: 'pending_signature', energy_direction: 'consumption',
}
const person = { id: 'customer', company_id: 'own', customer_type: 'private' }
const exempt = { ...person, customer_type: 'business' }
function source(contract: unknown, customer: unknown, errorAt?: string) {
  io.scope.mockImplementation((_company, table) => ({
    data: table === 'customer_contracts' ? contract : customer, error: table === errorAt ? Error('offline') : null,
  }))
}
async function deny(data: unknown) {
  io.read.mockResolvedValue({ data })
  const html = await render()
  expect(html).toContain('Avtalet kunde inte hämtas just nu')
  expect(html).not.toContain('name="token"')
  expect(html).not.toContain('type="submit"')
  expect(html).not.toContain('Signera avtal')
  await expect(finalizeOnlineContractSignature({ token, orderConfirmation })).rejects.toThrow()
  expect(io.consent).not.toHaveBeenCalled()
  expect(io.finalize).not.toHaveBeenCalled()
  expect(io.save).not.toHaveBeenCalled()
  expect(io.confirmation).not.toHaveBeenCalled()
}

it('requires a separate explicit payment action even without a solar module', async () => {
  const html = await render()
  expect(html).toContain(obligation.text)
  expect(html).toContain('>'+obligation.button+'</button>')
  expect(html).not.toContain('Signera avtal')
  const box = html.match(/<input[^>]*name="payment_obligation"[^>]*>/)?.[0]
  expect(box).toContain('required')
  expect(box).not.toMatch(/checked/i)
  expect(io.scope).not.toHaveBeenCalled()
  await expect(finalizeOnlineContractSignature({ token })).rejects.toThrow('order_confirmation_invalid')
  expect(io.finalize).not.toHaveBeenCalled()
})
it.each([null, undefined, {}, '', {payment_obligation:{...obligation, button:'Signera avtal'}},
  {payment_obligation:{...obligation, text:'OK'}}, {payment_obligation:{...obligation, version:'old'}}])(
  'hides the form on partial private purchase terms %j', async terms => {
    source(sale, person)
    await deny({ ...pending('own'), order_terms: terms })
    await deny({ ...newStart(false), order_terms: terms })
  },
)
it.each([
  [null, exempt], [sale, null], [{...sale,id:'other'}, exempt], [{...sale,company_id:'other'},exempt],
  [{...sale,customer_id:'other'},exempt], [{...sale,contract_publication_version_id:'other'},exempt],
  [{...sale,energy_direction:null},exempt], [{...sale,status:'signed'},exempt], [{...sale,signed_at:accepted},exempt],
  [sale, {...exempt,id:'other'}], [sale, {...exempt,company_id:'other'}], [sale, {...exempt,customer_type:null}],
  [sale, {...exempt,customer_type:'unknown'}], [sale,exempt,'customers'], [sale,exempt,'customer_contracts'],
] as Array<[unknown,unknown,string?]>)('does not infer an exemption from incomplete scope %#', async (contract,customer,err) => {
  source(contract, customer, err)
  await deny({...pending('own'), order_terms:null})
})
it.each(['business','association'])('permits a verified %s without private payment terms', async customer_type => {
  source(sale, {...person,customer_type})
  io.read.mockResolvedValue({data:{...pending('own'),order_terms:null}})
  expect(await render()).toContain('>Signera avtal</button>')
  expect(io.scope).toHaveBeenNthCalledWith(1,'own','customer_contracts',
    'id,company_id,customer_id,contract_publication_version_id,energy_direction,status,signed_at',
    {company_id:'own',customer_id:'customer',id:'contract',contract_publication_version_id:'pub'})
  expect(io.scope).toHaveBeenNthCalledWith(2,'own','customers','id,company_id,customer_type',
    {company_id:'own',id:'customer',archived_at:null,anonymized_at:null,merged_into_customer_id:null})
  await finalizeOnlineContractSignature({token})
  expect(io.finalize).toHaveBeenCalledExactlyOnceWith()
})
it('requires explicit null before reading any exception and keeps internal business switch review mandatory', async () => {
  source(sale, exempt)
  await deny({...newStart(false),order_terms:undefined})
  expect(io.scope).not.toHaveBeenCalled()
  io.read.mockResolvedValue({data:{...newStart(false), order_terms:null}})
  const html = await render()
  expect(html).toContain('>Signera avtal</button>')
  await finalizeOnlineContractSignature({token,switchStartBasis:basis(html)})
  expect(io.finalize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    p_order_confirmation: {switch_review: {review:'f'.repeat(64),early_version:null}},
  }))
})
it('keeps production separate from consumption switches', async () => {
  source({...sale,energy_direction:'production'},person)
  io.read.mockResolvedValue({data:{...pending('own'), order_terms:null}})
  expect(await render()).toContain('>Signera avtal</button>')
  await deny({...newStart(false),order_terms:null})
})
it('refuses inconsistent unsigned receipts while keeping the original signed view', async () => {
  for (const change of [{used_at:accepted},{used_at:undefined},{signed_at:false},{already_signed:true},{status:'draft'}]) {
    await deny({...pending('own'),...change})
  }
  io.read.mockResolvedValue({data:signed('own')})
  const html = await render()
  expect(html).toContain('Avtalet är signerat')
  expect(html).not.toContain('type="submit"')
  expect(io.scope).not.toHaveBeenCalled()
})
