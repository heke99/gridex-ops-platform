import { beforeEach, expect, it, vi } from 'vitest'
import { signContractAction } from '@/app/sign/contract/[token]/actions'
import { dispatchSignedSwitch } from '@/lib/customer-operations/signedSwitchDispatch'

const io = vi.hoisted(() => ({ finalize: vi.fn(), rpc: vi.fn(), worker: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error(url) } }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ finalizeOnlineContractSignature: io.finalize }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/customer-operations/automation.part-3', () => ({ processClaimedSignedSwitch: io.worker }))

beforeEach(() => {
  vi.resetAllMocks()
  io.finalize.mockResolvedValue({ waiting: false })
})

// De här två gränserna ligger på var sin sida om signeringstransaktionen.
// Den verkliga databasens låsning provas i signed-switch-dispatch.test.ts.
it.each([
  { methods: ['Z04'], saved: 'Z04' },
  { methods: ['Z03'], saved: 'Z03' },
  { methods: [], saved: null },
  { methods: ['Z04', 'Z03'], saved: null },
  { methods: ['Z04', 'Z04'], saved: null },
  { methods: ['okänd'], saved: null },
])('signeringssidan binder endast kundens entydiga mätmetod $methods', async ({ methods, saved }) => {
  const form = new FormData()
  form.set('token', 'lokalt-prov')
  form.set('payment_obligation', 'payment_obligation_v1')
  form.set('power_of_attorney_accepted', 'yes')
  form.set('power_of_attorney_terms_version', 'ops_online_poa_v1')
  for (const method of methods) form.append('requested_metering_method', method)
  await expect(signContractAction(form)).rejects.toThrow('/sign/contract/lokalt-prov?signed=1')
  expect(io.finalize).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    requestedMeteringMethod: saved,
    orderConfirmation: { payment_obligation: { version: 'payment_obligation_v1', accepted: true } },
    powerOfAttorneyAccepted: true, powerOfAttorneyTermsVersion: 'ops_online_poa_v1',
  }))
})

const receipt = { company_id: 'bolag', customer_id: 'kund', contract_id: 'avtal', request_id: 'signering' }
const payload = { trigger: 'contract_signed', contract_id: receipt.contract_id, signature_request_id: receipt.request_id }
const job = {
  id: 'arbete', company_id: receipt.company_id, customer_id: receipt.customer_id, customer_site_id: 'anläggning',
  job_type: 'start_supplier_switch', status: 'running', idempotency_key: 'contract-signed:avtal',
  lock_token: 'lokalt-lås', payload,
}

it('startar bara det tilldelade bytesjobbet vid dubbelklick och omkörning', async () => {
  // Bara det första anropet fick raden. Övriga får aldrig ta nästa kund eller en avisering.
  io.rpc.mockResolvedValue({ data: [], error: null })
  io.rpc.mockImplementationOnce(async (_name, args) => ({ data: [{ ...job, locked_by: args.p_worker_id }], error: null }))
  await Promise.all([dispatchSignedSwitch(receipt), dispatchSignedSwitch(receipt)])
  await dispatchSignedSwitch(receipt)
  expect(io.rpc).toHaveBeenCalledTimes(3)
  for (const [name, args] of io.rpc.mock.calls) {
    expect(name).toBe('gridex_claim_signed_switch_job_v1')
    expect(args).toEqual({
      p_company_id: receipt.company_id, p_customer_id: receipt.customer_id, p_contract_id: receipt.contract_id,
      p_request_id: receipt.request_id, p_application_id: null, p_worker_id: expect.stringMatching(/^signed-switch-[0-9a-f-]{36}$/),
    })
  }
  expect(new Set(io.rpc.mock.calls.map(([, args]) => args.p_worker_id)).size).toBe(3)
  expect(io.worker).toHaveBeenCalledExactlyOnceWith({ ...job, locked_by: io.rpc.mock.calls[0][1].p_worker_id })
})

it.each([
  { company_id: 'annat bolag' }, { customer_id: 'annan kund' }, { customer_site_id: null },
  { payload: { ...payload, contract_id: 'annat avtal' } }, { payload: { ...payload, signature_request_id: 'annat kvitto' } },
  { job_type: 'dispatch_lifecycle_notification' }, { status: 'blocked' }, { lock_token: null }, { locked_by: 'annan arbetare' },
])('nekar felaktig tilldelning före Z03, %j', async change => {
  io.rpc.mockImplementationOnce(async (_name, args) => ({
    data: [{ ...job, locked_by: args.p_worker_id, ...change }], error: null,
  }))
  await expect(dispatchSignedSwitch(receipt)).rejects.toThrow('signed_switch_claim_mismatch')
  expect(io.worker).not.toHaveBeenCalled()
})
