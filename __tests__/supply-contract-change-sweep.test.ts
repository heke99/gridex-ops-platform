// N7: den schemalagda körningen och personalens åtgärd för ett nytt avtal på en pågående leverans.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const calls: Array<{ fn: string; args: Row }> = []
const regated: string[] = []
let answer: (fn: string, args: Row) => { data: unknown; error: unknown }
let floor: Row
let rechecks: Row[]
let actionAccess: () => Promise<{ userId: string }>

function builder(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let max = Infinity
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'order']) chain[method] = () => chain
  chain.eq = (column: string, value: unknown) => { filters.push((row) => (typeof row[column] === 'object' ? JSON.stringify(row[column]) : row[column]) === value); return chain }
  chain.in = (column: string, value: unknown[]) => { filters.push((row) => value.includes(row[column])); return chain }
  chain.lte = (column: string, value: string) => { filters.push((row) => String(row[column]) <= value); return chain }
  chain.gte = (column: string, value: string) => { filters.push((row) => String(row[column]) >= value); return chain }
  chain.limit = (value: number) => { max = value; return chain }
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: (tables[table] ?? []).filter((row) => filters.every((f) => f(row))).slice(0, max), error: null }).then(resolve)
  return chain
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: builder, rpc: async (fn: string, args: Row) => { if (fn === 'gridex_list_supply_contract_rechecks_v1') return { data: rechecks, error: null }; calls.push({ fn, args }); return answer(fn, args) } } }))
vi.mock('@/lib/billing/meterValueBillingMatcher', () => ({ updateMeterValueBillingReadiness: async ({ meterValue }: { meterValue: Row }) => { regated.push(String(meterValue.id)); return 'billable' } }))
vi.mock('@/lib/customer-operations/supplyStartWithdrawalHold', () => ({ resolveSupplyStartWithdrawalFloor: async () => floor }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({}), requireCompanyOperationalActionAccess: () => actionAccess() }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: async () => ({ companyId: 'company-a' }) }))

const uuid = (n: number) => `98f00000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const now = new Date('2026-12-01T08:00:00Z')
const change = (n: number, over: Row = {}): Row => ({ id: uuid(n), company_id: 'company-a', customer_id: 'customer', supply_period_id: 'supply', closed_period_id: null, new_contract_id: uuid(n + 100), status: 'requested', ...over })

beforeEach(() => {
  calls.length = 0; regated.length = 0
  for (const key of Object.keys(tables)) delete tables[key]
  floor = { unavailable: false, earliestStartDay: '2026-12-15' }
  rechecks = []
  answer = () => ({ data: { status: 'planned', effectiveOn: '2027-01-01' }, error: null })
  actionAccess = async () => ({ userId: uuid(1) })
})

describe('N7: schemalagd körning', () => {
  it('planerar signerade avtal med ångerfristens golv, verkställer dem vars dag är inne och låter inte ett fel stoppa resten', async () => {
    const { processSupplyContractChanges } = await import('@/lib/customer-contracts/supplyContractChangeStore')
    tables.customer_supply_contract_changes = [change(1), change(2, { status: 'planned', effective_on: '2026-12-01' }), change(3, { status: 'planned', effective_on: '2027-01-01' }), change(4, { status: 'planned', effective_on: '2026-12-01' })]
    answer = (_fn, args) => args.p_change_id === uuid(2) ? { data: null, error: { code: '40001', message: 'krock' } }
      : args.p_change_id ? { data: { status: 'applied' }, error: null } : { data: { status: 'planned' }, error: null }
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined)
    expect(await processSupplyContractChanges({ limit: 10, now })).toEqual({ planned: 1, applied: 1, waiting: 0, review: 0, regated: 0, failed: 1 })
    expect(calls[0]).toEqual({ fn: 'gridex_plan_supply_contract_change_v1', args: { p_company_id: 'company-a', p_new_contract_id: uuid(101), p_effective_on: null, p_not_before: '2026-12-15', p_origin: 'contract_signed', p_actor_user_id: null } })
    expect(calls.slice(1).map((call) => call.args.p_change_id)).toEqual([uuid(2), uuid(4)])
  })

  it('byter inget när ångerfristen inte kan kontrolleras', async () => {
    const { processSupplyContractChanges } = await import('@/lib/customer-contracts/supplyContractChangeStore')
    floor = { unavailable: true, earliestStartDay: null }
    tables.customer_supply_contract_changes = [change(1)]
    expect(await processSupplyContractChanges({ limit: 10, now })).toMatchObject({ waiting: 1, planned: 0 })
    expect(calls).toEqual([])
  })

  it('prövar om ofakturerade mätvärden i det egna bolaget, en gång och inom körningens gräns', async () => {
    const { processSupplyContractChanges } = await import('@/lib/customer-contracts/supplyContractChangeStore')
    rechecks = [{ company_id: 'company-a', change_id: uuid(1), closed_period_id: 'closed', supply_period_id: 'supply' }]
    const normalized = (n: number, over: Row = {}) => ({ source_metering_value_id: `value-${n}`, company_id: 'company-a', supply_period_id: 'closed', revision_status: 'current', billing_gate_status: 'pending_match', billing_gate_snapshot: {}, ...over })
    tables.normalized_metering_values = [normalized(1), normalized(2, { supply_period_id: 'supply' }), normalized(3, { company_id: 'company-b' }), normalized(4, { billing_gate_snapshot: { status: 'pending_match' } }), ...[5, 6, 7, 8].map((n) => normalized(n))]
    tables.metering_values = tables.normalized_metering_values.map((row) => ({ id: row.source_metering_value_id, company_id: row.company_id }))
    expect(await processSupplyContractChanges({ limit: 1, now })).toMatchObject({ regated: 5 })
    expect(regated).toEqual(['value-1', 'value-2', 'value-5', 'value-6', 'value-7'])
  })
})

describe('N7: personalens åtgärd på kundkortet', () => {
  const form = (values: Row) => { const data = new FormData(); for (const [key, value] of Object.entries({ customer_id: uuid(10), customer_contract_id: uuid(11), ...values })) data.set(key, String(value)); return data }
  const run = async (values: Row) => (await import('@/app/admin/customers/[id]/contracts/[contractId]/supply-contract-change-actions')).changeSupplyContractAction({ status: 'idle' }, form(values))

  it('planerar i kundens bolag från den första i vald månad och varnar för dagar utan avtal', async () => {
    answer = () => ({ data: { status: 'planned', effectiveOn: '2027-01-01', uncoveredFrom: '2026-12-16', uncoveredTo: '2026-12-31' }, error: null })
    const state = await run({ month: '2027-01' })
    expect(calls[0].args).toMatchObject({ p_company_id: 'company-a', p_new_contract_id: uuid(11), p_effective_on: '2027-01-01', p_origin: 'staff', p_actor_user_id: uuid(1) })
    expect(state).toMatchObject({ status: 'done' })
    expect((state as { message: string }).message).toMatch(/2027-01-01.*2026-12-16 till 2026-12-31 saknar avtal/)
  })

  it('sparar valet efter ånger i kundens bolag, och kräver val och skäl', async () => {
    answer = () => ({ data: { status: 'decided', message: 'Det tidigare avtalet gäller åter från och med 2026-12-01.' }, error: null })
    const values = { intent: 'withdrawal', change_id: uuid(12), decision: 'restore_old', reason: 'Kunden vill ha kvar det gamla' }
    expect(await run(values)).toEqual({ status: 'done', message: 'Det tidigare avtalet gäller åter från och med 2026-12-01.' })
    expect(calls).toEqual([{ fn: 'gridex_decide_withdrawn_supply_contract_v1', args: { p_company_id: 'company-a', p_change_id: uuid(12), p_decision: 'restore_old', p_reason: values.reason, p_actor_user_id: uuid(1) } }])
    calls.length = 0
    expect(await run({ ...values, decision: 'annat' })).toMatchObject({ status: 'refused' })
    expect(await run({ ...values, reason: '' })).toMatchObject({ status: 'refused' })
    expect(calls).toEqual([])
  })

  it('visar databasens skäl vid nekande, och ändrar inget utan behörighet eller med ogiltig begäran', async () => {
    answer = () => ({ data: { status: 'refused', code: 'old_contract_bound', message: 'Det nuvarande avtalet är bundet.' }, error: null })
    expect(await run({})).toEqual({ status: 'refused', message: 'Det nuvarande avtalet är bundet.' })
    calls.length = 0
    expect(await run({ month: '2027-13' })).toMatchObject({ status: 'refused' })
    expect(await run({ intent: 'cancel', change_id: uuid(12), reason: '' })).toMatchObject({ status: 'refused' })
    actionAccess = async () => { throw new Error('nej') }
    expect(await run({})).toEqual({ status: 'refused', message: 'Du saknar behörighet att ändra kundens avtal.' })
    expect(calls).toEqual([])
  })
})
