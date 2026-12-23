// N35: ellagen 9 kap. 23 c § / elmarknadslagen 12 kap. 25 §. The real server actions run against the
// real migration in PGlite with synthetic data; only the Supabase transport and the session are replaced.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown, contract: {} as Record<string, unknown>, rpcDown: false }))
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = uid(1), B = uid(2), customer = uid(11), other = uid(12), contract = uid(21), second = uid(22), staff = uid(31)
const db = () => io.db as PGlite

async function rpc(name: string, args: Row) {
  if (io.rpcDown) return { data: null, error: { message: 'connection lost' } }
  if (!/^gridex_[a-z0-9_]+$/.test(name)) throw Error(name)
  const keys = Object.keys(args)
  await db().exec('BEGIN; SET LOCAL ROLE service_role')
  try {
    const { rows } = await db().query<{ r: unknown }>(name.endsWith('blockers_v1')
      ? `SELECT coalesce(jsonb_agg(to_jsonb(t)),'[]') r FROM public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`)}) t`
      : `SELECT to_jsonb(public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`)})) r`, keys.map((k) => args[k]))
    await db().exec('COMMIT')
    return { data: rows[0].r, error: null }
  } catch (error) { await db().exec('ROLLBACK'); return { data: null, error: { message: (error as Error).message } } }
}

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Error('REDIRECT:' + url) }, unstable_rethrow: () => undefined }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: async () => ({ userId: staff }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: staff } } }) } }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: (name: string, args: Row) => rpc(name, args), from: () => { throw Error('from not expected') } } }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: (companyId: string) => {
  const f: Row = { company_id: companyId }
  const q = { eq: (k: string, v: unknown) => { f[k] = v; return q }, maybeSingle: async () => ({ data: Object.entries(f).every(([k, v]) => io.contract[k] === v) ? io.contract : null, error: null }) }
  return q
} }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: async () => undefined, contractHasValidSigningSite: () => true, SIGNING_LINK_SITE_REQUIRED_MESSAGE: 'site' }))
vi.mock('@/lib/customer-contracts/importSignedAgreement', () => ({ importSignedAgreementForContract: async () => undefined }))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async () => ({ companyId: A }), assertContractTenant: async () => undefined,
  assertCustomerSiteTenant: async () => undefined, assertMeteringPointTenant: async () => undefined,
}))
vi.mock('@/lib/customer-contracts/db', () => ({
  getCustomerContractById: async () => io.contract,
  // The supplier's termination is registered before the contract is closed (C01/C05).
  hasSupplierTerminationWithdrawal: async () => true,
  addCustomerContractEvent: async (e: Row) => insertEvent(String(e.eventType), (e.metadata ?? {}) as Row),
  updateSealedCustomerContractLifecycle: async (input: Row) => ({ ...io.contract, ...(input.status ? { status: input.status } : {}) }),
  updateCustomerContract: async () => { throw Error('not used') }, createCustomerContract: async () => { throw Error('not used') }, getContractOfferById: async () => null,
  SEALED_CONTRACT_LIFECYCLE_TRANSITIONS: { signed: ['active', 'cancelled'], active: ['terminated', 'cancelled'] },
  SEALED_CONTRACT_TRANSITION_REFUSED_MESSAGE: 'Statusbytet är inte tillåtet.',
}))

import { logContractEventAction, updateContractAction } from '@/components/admin/customers/contracts/actions'
import { EditContractForm } from '@/components/admin/customers/contracts/ContractForms'
import { SupplierTerminationFields } from '@/components/admin/customers/contracts/SupplierTerminationFields'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

vi.stubGlobal('React', React)

const insertEvent = (type: string, metadata: Row, contractId = contract) => db().query(
  'INSERT INTO customer_contract_events(company_id,customer_contract_id,customer_id,event_type,metadata) VALUES($1,$2,$3,$4,$5)', [A, contractId, customer, type, metadata])
const events = async () => (await db().query<{ event_type: string; metadata: Row }>('SELECT event_type,metadata FROM customer_contract_events')).rows

async function openCase(values: Row = {}) {
  const row: Row = { company_id: A, customer_id: customer, case_type: 'other', title: 'Fel faktura', source: 'tenant_support_customer_portal', metadata: { support_case: true }, reason_category: 'billing', created_at: '2026-12-01T10:00:00Z', ...values }
  const keys = Object.keys(row)
  return (await db().query<{ id: string }>(`INSERT INTO customer_cases(${keys}) VALUES(${keys.map((_, i) => `$${i + 1}`)}) RETURNING id`, keys.map((k) => row[k]))).rows[0].id
}
const message = (caseId: string, type: string, at: string, payload: Row = { visibility: 'customer' }) => db().query(
  'INSERT INTO customer_case_events(company_id,customer_case_id,customer_id,event_type,message,payload,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)', [A, caseId, customer, type, 'text', payload, at])

function event(values: Record<string, string>) {
  const f = new FormData()
  for (const [k, v] of Object.entries({ customer_id: customer, customer_contract_id: contract, event_type: 'terminated', ...values })) f.set(k, v)
  return f
}
const supplier = { termination_initiator: 'supplier', supplier_termination_ground: 'Obetald faktura' }

beforeAll(async () => {
  io.db = new PGlite()
  await db().exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE customer_contracts(id uuid PRIMARY KEY, company_id uuid, customer_id uuid, energy_direction text);
    CREATE TABLE customer_cases(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid NOT NULL, customer_id uuid NOT NULL, customer_contract_id uuid,
      case_type text NOT NULL, status text NOT NULL DEFAULT 'open', title text NOT NULL, reason_category text, source text, metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE customer_case_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_case_id uuid, customer_id uuid, event_type text,
      event_status text DEFAULT 'info', message text, payload jsonb DEFAULT '{}', created_by uuid, created_at timestamptz DEFAULT now());
    CREATE TABLE customer_contract_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_contract_id uuid, customer_id uuid, event_type text, metadata jsonb);
    CREATE TABLE audit_logs(company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text, new_values jsonb, metadata jsonb);
    INSERT INTO customer_contracts VALUES('${contract}','${A}','${customer}','consumption'),('${second}','${A}','${customer}','consumption');`)
  await db().exec(readFileSync('supabase/migrations/20261224921000_supplier_termination_complaint_guard.sql', 'utf8'))
}, 30_000)
afterAll(async () => { await db()?.close() })
beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  io.rpcDown = false
  io.contract = { id: contract, company_id: A, customer_id: customer, status: 'active', signed_at: '2026-01-01T00:00:00Z', locked_at: '2026-01-01T00:00:00Z', price_snapshot: {}, vat_rate: 0.25, energy_direction: 'consumption', termination_notice_date: null }
  await db().exec(`TRUNCATE customer_cases, customer_case_events, customer_contract_events, audit_logs; UPDATE customer_contracts SET energy_direction='consumption'`)
})

describe('the supplier may not terminate while a complaint or dispute is open', () => {
  it('stops the supplier for an unanswered complaint, names the case, and registers nothing', async () => {
    await openCase()
    await expect(logContractEventAction(event(supplier))).rejects.toThrow(/Vi får inte säga upp avtalet.*”Fel faktura” \(obesvarat klagomål\)/)
    expect(await events()).toEqual([])
  })

  it.each<Record<string, string>>([{ termination_initiator: 'customer' }, { termination_reason: 'move_out' }, { event_type: 'termination_notice_received' }])('never stops the customer: %o', async (values) => {
    await openCase()
    await openCase({ reason_category: 'ARN-tvist' })
    await logContractEventAction(event(values))
    expect(await events()).toHaveLength(1)
  })

  it('a reply to the customer releases a complaint until the customer writes again', async () => {
    const id = await openCase()
    await message(id, 'support_staff_reply', '2026-12-02T10:00:00Z', { visibility: 'internal' })
    await expect(logContractEventAction(event(supplier))).rejects.toThrow(/obesvarat klagomål/)
    await message(id, 'support_staff_reply', '2026-12-03T10:00:00Z')
    await message(id, 'support_customer_message', '2026-12-04T10:00:00Z')
    await expect(logContractEventAction(event(supplier))).rejects.toThrow(/obesvarat klagomål/)
    await message(id, 'support_staff_reply', '2026-12-05T10:00:00Z')
    await logContractEventAction(event(supplier))
    expect(await events()).toEqual([{ event_type: 'terminated', metadata: { ...supplier, ended_by: 'supplier' } }])
  })

  it('a dispute blocks even when answered, until the case is closed', async () => {
    const id = await openCase({ reason_category: 'Allmänna reklamationsnämnden', title: 'Prövning' })
    await message(id, 'support_staff_reply', '2026-12-03T10:00:00Z')
    await expect(logContractEventAction(event(supplier))).rejects.toThrow(/”Prövning” \(pågående tvist\)/)
    await db().query("UPDATE customer_cases SET status='resolved'")
    await logContractEventAction(event(supplier))
    expect(await events()).toHaveLength(1)
  })

  it('ignores another customer, another company, another contract and non-complaints', async () => {
    await openCase({ customer_id: other })
    await openCase({ company_id: B })
    await openCase({ customer_contract_id: second })
    await openCase({ reason_category: 'portal_move_out' })
    await openCase({ case_type: 'technical_blocker', source: 'ops', metadata: {} })
    await logContractEventAction(event(supplier))
    expect(await events()).toHaveLength(1)
  })

  it('always asks who ends the contract, and takes one answer', async () => {
    await expect(logContractEventAction(event({ termination_reason: 'other' }))).rejects.toThrow(/Ange vem som avslutar avtalet/)
    await openCase()
    await expect(logContractEventAction(event({}))).rejects.toThrow(/Ange vem som avslutar avtalet/)
    expect(await events()).toEqual([])
    await logContractEventAction(event({ ended_by: 'switch' }))
    expect(await events()).toEqual([{ event_type: 'terminated', metadata: { ended_by: 'switch' } }])
  })

  it.each<Record<string, string>>([
    { ended_by: 'supplier', termination_initiator: 'customer' }, { ended_by: 'customer', termination_initiator: 'supplier' }, { ended_by: 'switch', termination_initiator: 'supplier' },
    { event_type: 'cancelled', ended_by: 'customer', termination_initiator: 'supplier' }, { event_type: 'supplier_termination_withdrawal', termination_initiator: 'customer', terminated_at: '2026-12-01T10:00' },
  ])('refuses two different answers to who ends the contract: %o', async (values) => {
    await expect(logContractEventAction(event(values))).rejects.toThrow('Du har angett olika svar på vem som avslutar avtalet. Välj samma svar på båda ställena, eller ladda om sidan, och försök igen. Ingenting är registrerat.')
    if (!values.event_type) await expect(updateContractAction(event({ ...values, status: 'terminated', vat_rate: '25' }))).rejects.toThrow('Du har angett olika svar')
    expect(await events()).toEqual([])
  })

  it('the one question also answers for a cancelled contract, and stops the supplier there', async () => {
    await openCase()
    await expect(logContractEventAction(event({ event_type: 'cancelled', ended_by: 'supplier' }))).rejects.toThrow(/Vi får inte säga upp avtalet/)
    await logContractEventAction(event({ event_type: 'cancelled', ended_by: 'customer' }))
    expect(await events()).toEqual([{ event_type: 'cancelled', metadata: { termination_initiator: 'customer' } }])
    await logContractEventAction(event({ ended_by: 'customer', termination_initiator: 'customer' }))
    expect(await events()).toHaveLength(2)
  })

  it('the contract forms ask it once', () => {
    const contractRow = { id: contract, customer_id: customer, company_id: A, status: 'active', metadata: {}, price_snapshot: {}, contract_type: 'variable_monthly', energy_direction: 'consumption', green_fee_mode: 'none', vat_rate: 0.25 } as unknown as CustomerContractRow
    const html = renderToStaticMarkup(createElement(EditContractForm, { contract: contractRow, customerId: customer, siteOptions: [], meteringPointOptions: [] }))
    const forms = html.split('<form').slice(1).filter((part) => part.includes('name="ended_by"'))
    expect(forms).toHaveLength(2)
    for (const part of forms) { expect(part.match(/name="ended_by"/g)).toHaveLength(1); expect(part).not.toContain('name="termination_initiator"'); expect(part).toContain('name="complaint_assessment"') }
    // Där inget annat fält frågar finns frågan kvar.
    expect(renderToStaticMarkup(createElement(SupplierTerminationFields))).toContain('name="termination_initiator"')
  })

  it('a reasoned assessment releases that case for this contract, is audited, and is void after a new customer message', async () => {
    const id = await openCase()
    const assessed = { ...supplier, complaint_assessment: 'unrelated' }
    await expect(logContractEventAction(event({ ...assessed, complaint_assessment_reason: 'kort' }))).rejects.toThrow(/minst 10 tecken/)
    await expect(logContractEventAction(event({ ...assessed, supplier_termination_ground: '', complaint_assessment_reason: 'Ärendet gäller elmätaren.' }))).rejects.toThrow(/Ange grunden/)
    expect(await events()).toEqual([])
    await logContractEventAction(event({ ...assessed, complaint_assessment_reason: 'Ärendet gäller elmätaren.' }))
    expect(await events()).toHaveLength(1)
    expect((await db().query('SELECT actor_user_id,action,new_values FROM audit_logs')).rows).toEqual([{ actor_user_id: staff, action: 'supplier_termination_complaint_assessed',
      new_values: { assessment: 'unrelated', reason: 'Ärendet gäller elmätaren.', ground: 'Obetald faktura' } }])
    expect((await db().query('SELECT payload FROM customer_case_events')).rows[0]).toMatchObject({ payload: { visibility: 'internal', contract_id: contract } })
    await expect(insertEvent('terminated', { termination_initiator: 'supplier' }, second)).rejects.toThrow('supplier_termination_blocked_by_complaint')
    await message(id, 'support_customer_message', '2099-01-01T00:00:00Z')
    await expect(logContractEventAction(event(supplier))).rejects.toThrow(/obesvarat klagomål/)
  })

  it('fails closed with a clear text when the check cannot run, but not for the customer', async () => {
    io.rpcDown = true
    await expect(logContractEventAction(event(supplier))).rejects.toThrow(/Det gick inte att kontrollera/)
    await logContractEventAction(event({ termination_initiator: 'customer' }))
    expect(await events()).toHaveLength(1)
  })

  it('also guards the status and notice fields on the contract form', async () => {
    await openCase()
    const f = event({ ...supplier, status: 'terminated', vat_rate: '25', termination_reason: 'other' })
    await expect(updateContractAction(f)).rejects.toThrow(/Vi får inte säga upp avtalet/)
    expect(await events()).toEqual([])
    f.set('termination_initiator', 'customer')
    await updateContractAction(f)
    expect(await events()).toEqual([{ event_type: 'terminated', metadata: expect.objectContaining({ termination_initiator: 'customer' }) }])
  })
})

describe('the database refuses it on its own', () => {
  it('refuses the marked event and the separate supplier event type, not customer or automatic events', async () => {
    await openCase()
    await expect(insertEvent('cancelled', { termination_initiator: 'supplier' })).rejects.toThrow('supplier_termination_blocked_by_complaint')
    await expect(insertEvent('supplier_termination_withdrawal', {})).rejects.toThrow('supplier_termination_blocked_by_complaint')
    await insertEvent('terminated', { termination_initiator: 'customer' })
    await insertEvent('terminated', {})
    expect(await events()).toHaveLength(2)
  })

  it('does not apply to purchase of the customer own production', async () => {
    await openCase()
    await db().query("UPDATE customer_contracts SET energy_direction='production'")
    await insertEvent('terminated', { termination_initiator: 'supplier' })
    expect(await events()).toHaveLength(1)
  })

  it('refuses a foreign company and an assessment of a case that does not block', async () => {
    const id = await openCase({ status: 'closed' })
    expect((await rpc('gridex_supplier_termination_blockers_v1', { p_company_id: B, p_customer_id: customer, p_customer_contract_id: contract })).error?.message).toBe('supplier_termination_contract_not_in_company')
    expect((await rpc('gridex_record_supplier_termination_assessment_v1', { p_company_id: A, p_customer_id: customer, p_customer_contract_id: contract, p_case_ids: [id], p_assessment: 'unrelated', p_reason: 'Tillräckligt lång', p_ground: 'Obetald', p_actor_user_id: staff })).error?.message).toBe('supplier_termination_assessment_case_mismatch')
  })

  it('is service-role only', async () => {
    const { rows } = await db().query<{ a: boolean; u: boolean }>("SELECT has_function_privilege('anon',oid,'EXECUTE') a, has_function_privilege('authenticated',oid,'EXECUTE') u FROM pg_proc WHERE proname LIKE 'gridex_%supplier_termination%'")
    expect(rows).toHaveLength(3)
    expect(rows.every((r) => !r.a && !r.u)).toBe(true)
  })
})
