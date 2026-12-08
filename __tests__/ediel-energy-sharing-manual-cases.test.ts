// finding: V2-ED-DDQ (manuell del). Livscykel, validering, gallringskörning, adminåtgärdens
// behörighet och att spärren för automatiskt avdrag/DGI ligger kvar.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasPermissionRequirement, getRoleProfilePermissions, type PermissionRequirement } from '@/lib/admin/accessModel'

const io = vi.hoisted(() => ({ permissions: [] as string[], rpcCalls: [] as Array<{ fn: string; args: unknown }>, redirects: [] as string[] }))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { io.redirects.push(url); throw new Error(`redirect:${url}`) } }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => 'company-A' }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'actor' } } }) },
    rpc: async (fn: string, args: unknown) => { io.rpcCalls.push({ fn, args }); return { data: null, error: null } },
  }),
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminActionAccess: vi.fn(async (requirement: PermissionRequirement) => {
    if (!hasPermissionRequirement(io.permissions, requirement)) throw new Error('Forbidden')
    return { userId: 'actor', companyId: 'company-A', permissions: io.permissions }
  }),
}))

import {
  ENERGY_SHARING_PERMISSION,
  energySharingNextStatuses,
  energySharingNoteRequired,
  validateEnergySharingRegistration,
} from '@/lib/ediel/energySharing/manualCases'
import { runEnergySharingRetentionForCompanies } from '@/lib/gdpr/energySharingRetention'
import { assertEdielFutureCapabilityHeld, requestedEdielCapability } from '@/lib/ediel/core/futureCapabilityPolicy'
import { registerEnergySharingCaseAction, transitionEnergySharingCaseAction } from '@/app/admin/ediel/energy-sharing/actions'

beforeEach(() => { io.permissions = []; io.rpcCalls.length = 0; io.redirects.length = 0 })

describe('livscykel och validering', () => {
  it('följer anmälan → granskning → komplettering → bekräftelse och stänger slutlägen', () => {
    expect(energySharingNextStatuses('anmald')).toEqual(['granskning'])
    expect(energySharingNextStatuses('granskning')).toEqual(['komplettering', 'bekraftad', 'avvisad'])
    expect(energySharingNextStatuses('komplettering')).toEqual(['granskning', 'avvisad'])
    expect(energySharingNextStatuses('bekraftad')).toEqual(['avslutad'])
    expect(energySharingNextStatuses('avvisad')).toEqual([])
    expect(energySharingNextStatuses('avslutad')).toEqual([])
    expect(energySharingNoteRequired('komplettering')).toBe(true)
    expect(energySharingNoteRequired('bekraftad')).toBe(false)
  })

  it('kräver 18-siffrigt anläggnings-id och giltig tidpunkt', () => {
    const base = { customerId: null, meteringPointId: '735999000000000001', notifiedAt: '2027-01-02T09:00', sharingStartDate: null, note: null }
    expect(validateEnergySharingRegistration(base)).toBeNull()
    expect(validateEnergySharingRegistration({ ...base, meteringPointId: '19121212-1212' })).toBe('energy_sharing_metering_point_invalid')
    expect(validateEnergySharingRegistration({ ...base, notifiedAt: 'igår' })).toBe('energy_sharing_notified_at_invalid')
  })

  it('ger behörigheten till handläggarrollerna men inte till kundtjänst', () => {
    expect(getRoleProfilePermissions('operations_agent')).toContain(ENERGY_SHARING_PERMISSION)
    expect(getRoleProfilePermissions('customer_service_agent')).not.toContain(ENERGY_SHARING_PERMISSION)
  })
})

describe('spärren för automatiskt avdrag och DGI består', () => {
  it('håller energidelning före och efter 2027-01-01 trots registret', () => {
    expect(requestedEdielCapability({ message_intent: 'energy_sharing', parsed_payload: null } as never)).toBe('energy_sharing')
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2026-12-31')).toThrow('ediel_energy_sharing_activation_held:before_effective_date')
    expect(() => assertEdielFutureCapabilityHeld('energy_sharing', '2027-01-01')).toThrow('ediel_energy_sharing_activation_held:activation_evidence_missing')
    let held: unknown = null
    try { assertEdielFutureCapabilityHeld('energy_sharing', '2027-06-01') } catch (error) { held = error }
    expect((held as { disposition: unknown }).disposition).toMatchObject({ kind: 'unsupported_capability', code: 'EDIEL_ENERGY_SHARING_HELD' })
  })
})

describe('gallring via lib/gdpr', () => {
  it('anropar gallringen per bolag och kräver aktör i skarpt läge', async () => {
    const calls: unknown[] = []
    const rpc = (async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      if (args.p_company_id === 'B') return { data: null, error: { message: 'energy_sharing_retention_invalid_command' } }
      return { data: { mode: 'execute', due: 2, deleted: 2 }, error: null }
    }) as never
    const live = await runEnergySharingRetentionForCompanies({ companyIds: ['A', 'B'], actorUserId: 'system', dryRun: false, rpc })
    expect(live).toEqual([
      { companyId: 'A', ok: true, mode: 'execute', due: 2, deleted: 2 },
      { companyId: 'B', ok: false, errorCode: 'energy_sharing_retention_invalid_command' },
    ])
    expect(calls[0]).toEqual({ fn: 'gridex_purge_energy_sharing_cases_v1', args: { p_company_id: 'A', p_actor_user_id: 'system', p_dry_run: false } })
    calls.length = 0
    const noActor = await runEnergySharingRetentionForCompanies({ companyIds: ['A'], actorUserId: null, dryRun: false, rpc })
    expect(noActor).toEqual([{ companyId: 'A', ok: false, errorCode: 'energy_sharing_retention_actor_not_configured' }])
    expect(calls).toEqual([])
  })
})

describe('adminåtgärder för valt bolag', () => {
  const registration = () => {
    const form = new FormData()
    form.set('metering_point_id', '735999000000000001')
    form.set('notified_at', '2027-01-02T09:00')
    return form
  }

  it('nekar utan behörigheten och skriver inget', async () => {
    io.permissions = ['customers.write']
    await expect(registerEnergySharingCaseAction(registration())).rejects.toThrow('Forbidden')
    expect(io.rpcCalls).toEqual([])
  })

  it('registrerar för det valda bolaget via databasfunktionen', async () => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    await expect(registerEnergySharingCaseAction(registration())).rejects.toThrow('redirect:/admin/ediel/energy-sharing?ok=1')
    expect(io.rpcCalls).toEqual([{ fn: 'gridex_energy_sharing_register_v1', args: expect.objectContaining({ p_company_id: 'company-A', p_metering_point_id: '735999000000000001' }) }])
  })

  it('tolkar formulärets tid som svensk tid och skickar UTC (vinter- och sommartid)', async () => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    for (const [local, utc] of [['2027-01-02T09:00', '2027-01-02T08:00:00.000Z'], ['2027-07-01T09:00', '2027-07-01T07:00:00.000Z']]) {
      io.rpcCalls.length = 0
      const form = registration()
      form.set('notified_at', local)
      await expect(registerEnergySharingCaseAction(form)).rejects.toThrow('redirect:/admin/ediel/energy-sharing?ok=1')
      expect(io.rpcCalls[0].args).toMatchObject({ p_notified_at: utc })
    }
  })

  it('kräver anteckning vid komplettering innan databasen anropas', async () => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    const form = new FormData()
    form.set('case_id', '00000000-0000-4000-8000-000000000001')
    form.set('to_status', 'komplettering')
    await expect(transitionEnergySharingCaseAction(form)).rejects.toThrow('energy_sharing_note_required')
    expect(io.rpcCalls).toEqual([])
  })
})
