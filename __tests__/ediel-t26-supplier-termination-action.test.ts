// ediel-rule: UPPSAGNING-ANMALAN-FRIST
// R44.3 J03, T26 och R10: behörig handläggare registrerar leverantörens uppsägning av
// ett uttagsavtal med faktisk tid och klockslag i svensk tid. Kör den riktiga
// serveråtgärden och formuläret; avtalshändelsens databasväg har egen svit
// (ediel-s3-uppsagning-anmalan.test.ts).
import { renderToStaticMarkup } from 'react-dom/server'
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  events: [] as Array<Record<string, unknown>>, error: null as unknown, tenantChecks: 0,
  platformAdmin: true, rpc: [] as Array<[string, Record<string, unknown>]>, rpcResult: null as unknown,
  withdrawal: false, withdrawalChecks: [] as Array<Record<string, unknown>>, contract: null as unknown,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: 'a' }))
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Error('REDIRECT:' + url) },
  unstable_rethrow: (error: unknown) => { if (error instanceof Error && error.message.startsWith('REDIRECT:')) throw error },
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: async () => ({ userId: 'staff-a' }),
  requirePlatformAdminActionAccess: async () => {
    if (!io.platformAdmin) throw Error('Endast platform admin kan utföra den här åtgärden.')
    return { userId: 'platform-admin' }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Record<string, unknown>) => {
  // NY.68: spärren för nya affärer är av i de här proven. Den provas i r4456-new-business-waiting-channels.
  if (name === 'gridex_new_business_wait_v1') return { data: { hold: null, waiting: null }, error: null }
  io.rpc.push([name, args])
  return io.rpcResult as { data: unknown; error: unknown }
} } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'staff-a' } } }) } }) }))
vi.mock('@/lib/tenant/entityGuards', () => ({
  loadCustomerTenantContext: async () => ({ companyId: 'company-a' }),
  assertContractTenant: async (scope: Record<string, string>) => {
    io.tenantChecks += 1
    if (scope.companyId !== 'company-a' || scope.contractId !== 'contract-a') throw Error('tenant')
  },
}))
vi.mock('@/lib/customer-contracts/db', () => ({
  addCustomerContractEvent: async (input: Record<string, unknown>) => {
    io.events.push(input)
    if (io.error) throw io.error
    return { id: 'event-a' }
  },
  hasSupplierTerminationWithdrawal: async (scope: Record<string, unknown>) => { io.withdrawalChecks.push(scope); return io.withdrawal },
  getCustomerContractById: async () => io.contract,
  SEALED_CONTRACT_LIFECYCLE_TRANSITIONS: { signed: ['active', 'cancelled'], active: ['terminated', 'cancelled'] },
  SEALED_CONTRACT_TRANSITION_REFUSED_MESSAGE: 'Statusbytet är inte tillåtet för ett signerat avtal – använd avtalsåtgärder.',
}))

import { logContractEventAction, updateContractAction } from '@/components/admin/customers/contracts/actions'
import { CONTRACT_ENDED_BY_REQUIRED_MESSAGE, SUPPLIER_END_REQUIRES_TERMINATION_MESSAGE } from '@/lib/customer-contracts/endedBy'
import { EditContractForm } from '@/components/admin/customers/contracts/ContractForms'
import type { CustomerContractRow } from '@/lib/customer-contracts/types'

function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({ customer_id: 'customer-a', customer_contract_id: 'contract-a',
    ...(values.event_type === 'supplier_termination_withdrawal' ? { termination_kind: 'other' } : {}), ...values })) data.set(key, value)
  return data
}

beforeEach(() => {
  vi.stubGlobal('React', React); io.events = []; io.error = null; io.tenantChecks = 0
  io.platformAdmin = true; io.rpc = []; io.rpcResult = null; io.withdrawal = false; io.withdrawalChecks = []
  io.contract = { id: 'contract-a', customer_id: 'customer-a', company_id: 'company-a', status: 'active', signed_at: '2026-10-01T10:00:00Z',
    termination_reason: null, termination_notice_date: null }
})
afterEach(() => vi.unstubAllGlobals())

describe('registrering av leverantörens uppsägning av uttagsavtal', () => {
  it('R10 tolkar lördag 23.50 som svensk tid och skickar faktisk uppsägningstid och slutdag', async () => {
    await logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-02T23:50', supply_end_on: '2027-02-28', note: 'Syntetisk', termination_ground: 'Flytt FL-3' }))
    expect(io.tenantChecks).toBe(1)
    expect(io.events).toEqual([expect.objectContaining({
      companyId: 'company-a', customerContractId: 'contract-a', customerId: 'customer-a', actorUserId: 'staff-a',
      eventType: 'supplier_termination_withdrawal', happenedAt: '2027-01-02T22:50:00.000Z', metadata: { termination_kind: 'other', supply_end_on: '2027-02-28', termination_ground: 'Flytt FL-3' },
    })])
  })

  it('kräver klockslag och val vid dubbel timme innan något skrivs', async () => {
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', happened_at: '2027-01-02' })))
      .rejects.toThrow('Ange när leverantören sade upp avtalet')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-10-31T02:30' })))
      .rejects.toThrow('Välj sommartid eller vintertid')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-02T23:50', supply_end_on: '2027-02-30' })))
      .rejects.toThrow('giltigt kalenderdatum')
    expect(io.events).toEqual([])
  })

  it('visar avslag för produktionsavtal och avtal utan mätpunkt på svenska', async () => {
    io.error = Error('supplier_termination_failed:supplier_termination_requires_withdrawal_contract')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00', termination_ground: 'G' })))
      .rejects.toThrow('gäller bara avtal om uttag')
    io.error = Error('supplier_termination_failed:supplier_termination_metering_point_required')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00', termination_ground: 'G' })))
      .rejects.toThrow('Avtalet saknar mätpunkt')
  })

  // r443: C01, C05
  it('kräver omständigheten och visar varje C01/C05-hinder på svenska', async () => {
    for (const ground of [undefined, '   ', 'x'.repeat(65)]) {
      await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00',
        ...(ground === undefined ? {} : { termination_ground: ground }) }))).rejects.toThrow('Ange den omständighet som uppsägningen grundas på')
    }
    expect(io.events).toEqual([])
    io.error = Error('supplier_termination_failed:supplier_termination_blocked:C05_klagomal_obesvarat,C05_tvistlosning_pagar')
    const error = await logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00',
      termination_ground: 'Faktura F-9' })).then(() => null, (e: Error) => e)
    expect(error?.message).toContain('obesvarat klagomål')
    expect(error?.message).toContain('tvistlösning utanför domstol')
    io.error = Error('supplier_termination_failed:supplier_termination_blocked:C01_provning_saknas')
    await expect(logContractEventAction(form({ event_type: 'supplier_termination_withdrawal', terminated_at: '2027-01-04T09:00', termination_ground: 'G' })))
      .rejects.toThrow('saknas för åtgärdsdagen 2027-01-04')
  }, 30_000)

  it('formuläret erbjuder leverantörens uppsägning med datum och klockslag', () => {
    const contract = { id: 'contract-a', customer_id: 'customer-a', company_id: 'company-a', status: 'active', metadata: {}, price_snapshot: {},
      contract_type: 'variable_monthly', energy_direction: 'consumption', green_fee_mode: 'none', vat_rate: 0.25 } as unknown as CustomerContractRow
    const html = renderToStaticMarkup(React.createElement(EditContractForm, { contract, customerId: 'customer-a', siteOptions: [], meteringPointOptions: [] }))
    expect(html).toContain('value="supplier_termination_withdrawal"')
    expect(html).toMatch(/<input[^>]*type="datetime-local"[^>]*name="terminated_at"/)
    expect(html).toContain('name="terminated_at_offset"')
    expect(html).toContain('name="supply_end_on"')
    expect(html).toMatch(/<input[^>]*name="termination_ground"[^>]*maxLength="64"|<input[^>]*maxLength="64"[^>]*name="termination_ground"/i)
  })
})

import {
  approveTerminationNoticeChannelAction, revokeTerminationNoticeChannelAction,
} from '@/app/admin/network-owners/[id]/contact-channels/terminationNoticeChannelActions'

// Ägarbeslut 2026-12-21: Ediel är standardkanal. En annan kanal godkänns per nätägare av en
// plattformsadministratör, med bevisreferens; godkännare och tid sätts i databasen.
describe('godkännande av annan kanal än Ediel för en nätägare', () => {
  const ownerA = '00000000-0000-4000-8000-000000000041'
  const channelId = '00000000-0000-4000-8000-000000000071'
  const approval = (values: Record<string, string> = {}) => {
    const data = new FormData()
    for (const [key, value] of Object.entries({ grid_owner_id: ownerA, channel_type: 'email', address: ' anmalan@natagare.example.test ',
      evidence_reference: 'Avtal 17', confirmed: 'on', actor_user_id: 'forged', ...values })) data.set(key, value)
    return data
  }
  const message = (error: Error) => new URLSearchParams(error.message.split('?')[1]).get('message')

  it('plattformsadministratören godkänner för nätägaren i formuläret, med egen identitet', async () => {
    io.rpcResult = { data: { result: 'created', channel: { id: channelId, grid_owner_id: ownerA } }, error: null }
    const error = await approveTerminationNoticeChannelAction(approval()).catch((e: Error) => e)
    expect(String(error)).toContain(`REDIRECT:/admin/network-owners/${ownerA}/contact-channels?status=success`)
    expect(io.rpc).toEqual([['gridex_approve_grid_owner_termination_notice_channel_v1', {
      p_grid_owner_id: ownerA, p_channel_type: 'email', p_address: 'anmalan@natagare.example.test',
      p_evidence_reference: 'Avtal 17', p_actor_user_id: 'platform-admin',
    }]])
  })

  it('nekar andra än plattformsadministratör före varje skrivning', async () => {
    io.platformAdmin = false
    await expect(approveTerminationNoticeChannelAction(approval())).rejects.toThrow('Endast platform admin')
    await expect(revokeTerminationNoticeChannelAction(approval({ channel_id: channelId }))).rejects.toThrow('Endast platform admin')
    expect(io.rpc).toEqual([])
  })

  it.each([
    [{ channel_type: 'ediel' }, 'Välj e-post, portal eller annan kanal.'],
    [{ channel_type: 'fritext' }, 'Välj e-post, portal eller annan kanal.'],
    [{ evidence_reference: ' ' }, 'Ange adress eller identifierare och bevisreferens.'],
    [{ confirmed: '' }, 'Bekräfta att nätägaren uttryckligen har godkänt kanalen.'],
  ])('kräver kontrollerad typ, bevis och bekräftelse före skrivning (%o)', async (values, text) => {
    const error = await approveTerminationNoticeChannelAction(approval(values)).catch((e: Error) => e)
    expect(message(error as Error)).toBe(text)
    expect(String(error)).toContain('status=error')
    expect(io.rpc).toEqual([])
  })

  it('visar databasens avslag på svenska utan intern text', async () => {
    io.rpcResult = { data: null, error: { message: 'termination_notice_channel_invalid' } }
    const error = await approveTerminationNoticeChannelAction(approval({ channel_type: 'other', address: 'Intern kö' })).catch((e: Error) => e)
    expect(message(error as Error)).toContain('Ett internt köbesked kan inte godkännas som kanal.')
    io.rpcResult = { data: null, error: { message: 'termination_notice_channel_approval_forbidden' } }
    const denied = await approveTerminationNoticeChannelAction(approval()).catch((e: Error) => e)
    expect(message(denied as Error)).toBe('Endast plattformsadministratör kan godkänna kanaler.')
  })

  it('återkallar bara med nätägaren från sidan och visar när godkännandet inte hör dit', async () => {
    io.rpcResult = { data: { id: channelId, grid_owner_id: ownerA, revoked_at: '2026-12-21T12:00:00Z' }, error: null }
    const ok = await revokeTerminationNoticeChannelAction(approval({ channel_id: channelId })).catch((e: Error) => e)
    expect(String(ok)).toContain('status=success')
    expect(io.rpc).toEqual([['gridex_revoke_grid_owner_termination_notice_channel_v1', {
      p_grid_owner_id: ownerA, p_channel_id: channelId, p_actor_user_id: 'platform-admin',
    }]])
    io.rpcResult = { data: null, error: { message: 'termination_notice_channel_not_found' } }
    const missing = await revokeTerminationNoticeChannelAction(approval({ channel_id: channelId })).catch((e: Error) => e)
    expect(message(missing as Error)).toBe('Godkännandet finns inte eller är redan återkallat.')
  })
})

// r443: C01, C05
describe('Avslutat: vem som avslutar avtalet', () => {
  const contract = { id: 'contract-a', customer_id: 'customer-a', company_id: 'company-a', status: 'active', metadata: {}, price_snapshot: {},
    contract_type: 'variable_monthly', energy_direction: 'consumption', green_fee_mode: 'none', vat_rate: 0.25 } as unknown as CustomerContractRow

  it.each([
    ['händelseformuläret', (fields: Record<string, string>) => logContractEventAction(form({ event_type: 'terminated', ...fields }))],
    ['statusbytet på ett signerat avtal', (fields: Record<string, string>) => updateContractAction(form({ status: 'terminated', ...fields }))],
    // r4456: J03, SV.07. Ett aktivt avtal som avbryts är också ett avslut. Annars gick det att gå förbi anmälan samma dag.
    ['avbrottet av ett aktivt avtal', (fields: Record<string, string>) => updateContractAction(form({ status: 'cancelled', ...fields })), 'cancelled'],
    ['händelsen avbrutet på ett aktivt avtal', (fields: Record<string, string>) => logContractEventAction(form({ event_type: 'cancelled', ...fields })), 'cancelled'],
  ] as const)('%s: kräver initiativtagare; leverantörens avslut kräver registrerad uppsägning; inget skrivs vid avslag', async (_label, submit, eventType: 'terminated' | 'cancelled' = 'terminated') => {
    for (const endedBy of [undefined, '', 'natagare']) {
      await expect(submit(endedBy === undefined ? {} : { ended_by: endedBy })).rejects.toThrow(CONTRACT_ENDED_BY_REQUIRED_MESSAGE)
    }
    await expect(submit({ ended_by: 'supplier' })).rejects.toThrow(SUPPLIER_END_REQUIRES_TERMINATION_MESSAGE)
    expect(io.withdrawalChecks).toEqual([{ companyId: 'company-a', customerContractId: 'contract-a' }])
    expect(io.events).toEqual([])
    io.withdrawal = true
    await submit({ ended_by: 'supplier' })
    expect(io.events).toEqual([expect.objectContaining({ eventType, companyId: 'company-a', customerContractId: 'contract-a',
      metadata: expect.objectContaining({ ended_by: 'supplier' }) })])
  }, 30_000)

  it.each(['customer', 'switch'])('%s spärras inte men registreras, utan kontroll av leverantörsuppsägning', async endedBy => {
    await logContractEventAction(form({ event_type: 'terminated', ended_by: endedBy }))
    await updateContractAction(form({ status: 'terminated', ended_by: endedBy }))
    expect(io.withdrawalChecks).toEqual([])
    expect(io.events).toEqual([
      expect.objectContaining({ eventType: 'terminated', metadata: { ended_by: endedBy } }),
      expect.objectContaining({ eventType: 'terminated', metadata: expect.objectContaining({ ended_by: endedBy, previousStatus: 'active' }) }),
    ])
  }, 30_000)

  it('andra händelser och avbrott före leveransstart kräver inte initiativtagare', async () => {
    io.contract = { ...io.contract as Record<string, unknown>, status: 'signed' }
    await logContractEventAction(form({ event_type: 'note', note: 'x' }))
    await updateContractAction(form({ status: 'cancelled' }))
    expect(io.events.map(e => [e.eventType, e.metadata && (e.metadata as Record<string, unknown>).ended_by])).toEqual([['note', undefined], ['cancelled', undefined]])
  }, 30_000)

  it('båda formulären frågar vem som avslutar avtalet', () => {
    const html = renderToStaticMarkup(React.createElement(EditContractForm, { contract, customerId: 'customer-a', siteOptions: [], meteringPointOptions: [] }))
    expect(html.match(/<select[^>]*name="ended_by"/g)).toHaveLength(2)
    for (const value of ['supplier', 'customer', 'switch']) expect(html).toContain(`value="${value}"`)
  }, 30_000)
})
