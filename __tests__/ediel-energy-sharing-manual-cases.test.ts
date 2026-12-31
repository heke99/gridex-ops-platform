// finding: V2-ED-DDQ (manuell del). Livscykel, validering, gallringskörning, adminåtgärdens
// behörighet, kopplingen till tjänsteuppdrag (r4456: SV.10, D26) och att spärren för automatiskt avdrag/DGI ligger kvar.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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
  validateEnergySharingPoint,
  validateEnergySharingRegistration,
} from '@/lib/ediel/energySharing/manualCases'
import { runEnergySharingRetentionForCompanies } from '@/lib/gdpr/energySharingRetention'
import { assertEdielFutureCapabilityHeld, requestedEdielCapability } from '@/lib/ediel/core/futureCapabilityPolicy'
import { addEnergySharingPointAction, linkEnergySharingServiceAction, setEnergySharingStartAction, registerEnergySharingCaseAction, transitionEnergySharingCaseAction } from '@/app/admin/ediel/energy-sharing/actions'
import { SModeActivationForm } from '@/app/admin/ediel/energy-sharing/SModeActivationForm'
import { ServiceLinks } from '@/app/admin/ediel/energy-sharing/ServiceLinks'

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

describe('ingående punkter (13 kap. 9 och 11 §§)', () => {
  const point = { caseId: '00000000-0000-4000-8000-000000000001', meteringPointId: '735999000000000101', pointType: 'uttag', share: '0.6', validFrom: '2027-02-01', validTo: null, note: null }

  it('validerar mätpunkts-id, typ, andel och giltighet', () => {
    expect(validateEnergySharingPoint(point)).toBeNull()
    expect(validateEnergySharingPoint({ ...point, meteringPointId: '123' })).toBe('energy_sharing_metering_point_invalid')
    expect(validateEnergySharingPoint({ ...point, pointType: 'annan' })).toBe('energy_sharing_point_type_invalid')
    expect(validateEnergySharingPoint({ ...point, share: '0' })).toBe('energy_sharing_share_invalid')
    expect(validateEnergySharingPoint({ ...point, share: '1.5' })).toBe('energy_sharing_share_invalid')
    expect(validateEnergySharingPoint({ ...point, share: 'abc' })).toBe('energy_sharing_share_invalid')
    expect(validateEnergySharingPoint({ ...point, validFrom: '' })).toBe('energy_sharing_validity_invalid')
    expect(validateEnergySharingPoint({ ...point, validTo: '2027-01-01' })).toBe('energy_sharing_validity_invalid')
  })

  it('lägger till punkten för valt bolag via databasfunktionen och nekar utan behörighet', async () => {
    const form = new FormData()
    form.set('case_id', point.caseId)
    form.set('metering_point_id', point.meteringPointId)
    form.set('point_type', 'inmatning')
    form.set('share', '1')
    form.set('valid_from', '2027-02-01')
    io.permissions = ['customers.write']
    await expect(addEnergySharingPointAction(form)).rejects.toThrow('Forbidden')
    expect(io.rpcCalls).toEqual([])
    io.permissions = [ENERGY_SHARING_PERMISSION]
    await expect(addEnergySharingPointAction(form)).rejects.toThrow('redirect:/admin/ediel/energy-sharing?ok=1')
    expect(io.rpcCalls).toEqual([{ fn: 'gridex_energy_sharing_add_point_v1', args: {
      p_company_id: 'company-A', p_case_id: point.caseId, p_metering_point_id: point.meteringPointId, p_point_type: 'inmatning',
      p_share: '1', p_valid_from: '2027-02-01', p_valid_to: null, p_note: null } }])
  })
})

describe('koppling av tjänsteuppdrag', () => {
  const caseId = '11111111-1111-4111-8111-111111111111', assignmentId = '22222222-2222-4222-8222-222222222222'
  const form = (assignment: string) => { const data = new FormData(); data.set('case_id', caseId); data.set('assignment_id', assignment); return data }

  it('kopplar för valt bolag via databasfunktionen, och nekar utan behörighet eller giltigt id', async () => {
    io.permissions = ['customers.write']
    await expect(linkEnergySharingServiceAction(form(assignmentId))).rejects.toThrow('Forbidden')
    io.permissions = [ENERGY_SHARING_PERMISSION]
    await expect(linkEnergySharingServiceAction(form('x'))).rejects.toThrow('error=energy_sharing_invalid_command')
    expect(io.rpcCalls).toEqual([])
    await expect(linkEnergySharingServiceAction(form(assignmentId))).rejects.toThrow('redirect:/admin/ediel/energy-sharing?ok=1')
    expect(io.rpcCalls).toEqual([{ fn: 'gridex_energy_sharing_link_service_v1', args: { p_company_id: 'company-A', p_case_id: caseId, p_assignment_id: assignmentId } }])
  })

  it('sparar ärendets startdatum för valt bolag och nekar utan behörighet', async () => {
    const data = new FormData(); data.set('case_id', caseId); data.set('sharing_start_date', '2027-02-01')
    io.permissions = ['customers.write']
    await expect(setEnergySharingStartAction(data)).rejects.toThrow('Forbidden')
    io.permissions = [ENERGY_SHARING_PERMISSION]
    await expect(setEnergySharingStartAction(data)).rejects.toThrow('redirect:/admin/ediel/energy-sharing?ok=1')
    expect(io.rpcCalls).toEqual([{ fn: 'gridex_energy_sharing_set_start_v1', args: { p_company_id: 'company-A', p_case_id: caseId, p_sharing_start_date: '2027-02-01' } }])
  })

  it('visar när begäran sänds, eller varför den hålls, för rätt ärende', () => {
    const show = (link: { status: string, missing?: string[], sendDay?: string, reason?: string, lastHold?: string[] }, own = caseId) => renderToStaticMarkup(createElement(ServiceLinks, { open: true, caseId, failed: false,
      overview: { links: [{ caseId: own, assignmentId, startDate: '2027-03-01', caseStartDate: null, missing: [], sendDay: null, reason: null, lastAttemptAt: null, lastHold: [], ...link }], options: [] } }))
    const waiting = 'energy_sharing_waiting_for_start_day'
    expect(show({ status: 'authorized' })).toContain('Begäran kan sändas i dag')
    expect(show({ status: 'held', missing: [waiting], sendDay: '2027-03-01' })).toContain('Begäran sänds tidigast')
    expect(show({ status: 'held', missing: [waiting, 'energy_sharing_activation_required'], sendDay: '2027-03-01' })).toMatch(/kan sändas tidigast.*Energidelning är inte aktiverad/)
    expect(show({ status: 'requested' })).toContain('Mätvärden är begärda')
    const stopped = show({ status: 'stopped', missing: ['sharing_s19_required'] })
    expect(stopped).toMatch(/stoppad och har inte sänts.*Start i ärendet: saknas\. Start i uppdraget: .*2027/)
    expect(stopped).not.toContain('Mätvärden är begärda')
    expect(show({ status: 'cancelled', reason: 'fel kund' })).toMatch(/annullerad och har inte sänts.*Orsak: (<!-- -->)?fel kund/)
    expect(show({ status: 'failed' })).toMatch(/Mätvärden är inte begärda.*ingen orsak är sparad/)
    expect(show({ status: 'authorized', lastHold: ['z13_repeat_within_21_days'] })).toMatch(/hölls:.*inte upprepas inom 21 dagar/)
    // Från april sänds den aldrig, så sidan säger inte att den väntar på en dag.
    const april = show({ status: 'held', missing: [waiting, 'sharing_s19_required'], sendDay: '2027-05-01' })
    expect(april).toContain('Begäran hålls')
    expect(april).not.toContain('tidigast')
    expect(show({ status: 'authorized' }, 'ett-annat-arende')).toContain('Ärendet är inte kopplat till något uppdrag')
    expect(show({ status: 'held', missing: ['okänd_kod'] })).not.toContain('okänd_kod')
    expect(show({ status: 'authorized' }, assignmentId)).not.toContain('Start i ärendet')
    expect(renderToStaticMarkup(createElement(ServiceLinks, { open: true, caseId, overview: null, failed: true }))).toContain('kunde inte läsas')
  })
})

it('aktiveringens text säger vad P26 och P27 öppnar, och att begäran kan sändas automatiskt', () => {
  const html = renderToStaticMarkup(createElement(SModeActivationForm))
  expect(html).toMatch(/P26-bevis öppnar.*från den 1 januari till och med den 31 mars 2027.*sändas automatiskt på startdagen.*P27-bevis öppnar begäran om energidelning från den 1 april 2027/)
  expect(html).not.toContain('öppnas tidigast 2027-04-01')
})

describe('energidelning med svenska kalendergränser', () => {
  it.each([
    ['notified_at', '2027-03-28T02:30', 'energy_sharing_notified_at_invalid'],
    ['notified_at', '2027-10-31T02:30', 'energy_sharing_notified_at_invalid'],
    ['notified_at', '2027-02-29T09:00', 'energy_sharing_notified_at_invalid'],
    ['sharing_start_date', '2027-02-29', 'energy_sharing_start_date_invalid'],
  ])('stoppar %s %s före registrering', async (field, value, code) => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    const form = new FormData()
    form.set('metering_point_id', '735999000000000001')
    form.set('notified_at', '2028-02-29T09:00')
    form.set(field, value)
    await expect(registerEnergySharingCaseAction(form)).rejects.toThrow('redirect:/admin/ediel/energy-sharing?error=' + code)
    expect(io.rpcCalls).toEqual([])
  })

  it.each(['valid_from', 'valid_to'])('stoppar ogiltigt %s innan en punkt sparas', async field => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    const form = new FormData()
    form.set('case_id', '00000000-0000-4000-8000-000000000001')
    form.set('metering_point_id', '735999000000000101')
    form.set('point_type', 'uttag')
    form.set('share', '1')
    form.set('valid_from', '2028-02-29')
    form.set(field, '2028-02-30')
    await expect(addEnergySharingPointAction(form)).rejects.toThrow('energy_sharing_validity_invalid')
    expect(io.rpcCalls).toEqual([])
  })

  it('godtar skottdagen men inte ett normaliserat datum för mottagningen', () => {
    const input = {
      customerId: null, meteringPointId: '735999000000000001',
      notifiedAt: '2028-02-29T09:00:00Z', sharingStartDate: '2028-02-29', note: null,
    }
    expect(validateEnergySharingRegistration(input)).toBeNull()
    expect(validateEnergySharingRegistration({ ...input, notifiedAt: '2027-02-29T09:00:00Z' }))
      .toBe('energy_sharing_notified_at_invalid')
  })
})

describe('energidelning under den upprepade hösttimmen', () => {
  function notice(time: string, offset: string) {
    const form = new FormData()
    form.set('metering_point_id', '735999000000000001')
    form.set('notified_at', time)
    form.set('notified_offset', offset)
    return form
  }

  it.each([
    ['120', '2027-10-31T00:30:00.000Z'],
    ['60', '2027-10-31T01:30:00.000Z'],
  ])('skiljer på de två förekomsterna med offset %s minuter', async (offset, utc) => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    await expect(registerEnergySharingCaseAction(notice('2027-10-31T02:30', offset))).rejects.toThrow('?ok=1')
    expect(io.rpcCalls).toEqual([{
      fn: 'gridex_energy_sharing_register_v1',
      args: expect.objectContaining({ p_notified_at: utc, p_company_id: 'company-A' }),
    }])
  })

  it.each([
    ['2027-07-01T10:00', '60'],
    ['2027-01-01T10:00', '120'],
    ['2027-10-31T02:30', '90'],
    ['2027-03-28T02:30', '120'],
  ])('nekar %s med ogiltigt tidsval %s', async (time, offset) => {
    io.permissions = [ENERGY_SHARING_PERMISSION]
    await expect(registerEnergySharingCaseAction(notice(time, offset))).rejects.toThrow('energy_sharing_notified_at_invalid')
    expect(io.rpcCalls).toEqual([])
  })
})
