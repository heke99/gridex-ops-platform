// r443: J09, J10, Sak.S01, G17, D43.1, D43.2, D43.5, R21 (R44.3 rad 127, 128, 132, 145, 146, 149, 270, 298)
// Hela S-kedjan med de verkliga anroparna: plattformsadminens serveråtgärd registrerar bolagets
// aktiveringsbevis → bekräftat ärende → Z13S-köpost (prepareSModeRequest) → befintlig
// Ediel-utkorg via den riktiga förmågespärren (handOffSModeRequestToOutbox) → Z14S-svar
// (recordSModeResponse) → eget Z18S (prepareSModeEnd) → utkorgen (handOffSModeEndToOutbox) →
// bevakningen i den befintliga Ediel-cron (runSModeEndWatch). PGlite med energidelningsregistret
// ur supabase/schema.sql och S-lägets framåtmigreringar; createOutboxItem körs oförändrad.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SharingProof, SharingTransaction } from '@/lib/ediel/energySharing/profileReview'
import {
  at, caseA, companyA, companyB, createSmodeDb, evidence, operatorA, operatorB, platformAdmin, pointA, preparedMessage, rows,
  seedCases, serial, z13s, z18sWire, customerB, type Row,
} from './helpers/smodeDb'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, now: '', actor: '', company: '' }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: vi.fn(async () => ({ userId: io.actor })) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: vi.fn(async () => io.company) }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const { at } = await import('./helpers/smodeDb')
      const keys = Object.keys(args)
      try {
        const data = await at(io.db, io.now, `SELECT to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) result`,
          keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
        return { data, error: null }
      } catch (error) {
        return { data: null, error: { message: (error as Error).message } }
      }
    },
  },
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: vi.fn(async () => null) }))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (company: string) => ({
    from(table: string) {
      if (table !== 'ediel_outbox') throw Error(table)
      const select = (filters: [string, unknown][] = []) => ({
        eq: (key: string, value: unknown) => select([...filters, [key, value]]),
        limit: () => select(filters),
        maybeSingle: async () => {
          const where = [['company_id', company] as [string, unknown], ...filters]
          const { serial } = await import('./helpers/smodeDb')
          const { rows } = await serial(() => io.db.query(`SELECT * FROM public.ediel_outbox WHERE ${where.map(([k], i) => `${k} = $${i + 1}`).join(' AND ')}`, where.map(([, v]) => v)))
          return { data: rows[0] ?? null, error: null }
        },
      })
      return {
        upsert: (row: Record<string, unknown>) => ({
          select: () => ({
            maybeSingle: async () => {
              expect(row.company_id).toBe(company)
              const keys = Object.keys(row)
              const { serial } = await import('./helpers/smodeDb')
              const { rows } = await serial(() => io.db.query(`INSERT INTO public.ediel_outbox (${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})
                ON CONFLICT (lock_key) DO NOTHING RETURNING *`, keys.map(k => typeof row[k] === 'object' && row[k] !== null ? JSON.stringify(row[k]) : row[k])))
              return { data: rows[0] ?? null, error: null }
            },
          }),
        }),
        select: () => select(),
        update: () => { throw Error('update_not_expected') },
      }
    },
  }),
}))

const { createOutboxItem } = await import('@/lib/ediel/outbox/createOutboxItem')
const sMode = await import('@/lib/ediel/energySharing/sMode')
const { runSModeEndWatch, runDefaultSModeEndWatch } = await import('@/lib/ediel/energySharing/sModeEndWatch')
const { recordSModeActivationAction, revokeSModeActivationAction } = await import('@/app/admin/ediel/energy-sharing/s-mode-actions')

const BEFORE = '2027-03-31T21:59:59Z'
const MIDNIGHT = '2027-03-31T22:00:00Z'
const SEND_OPEN = '2027-03-31T23:00:00Z' // 1 april 00:00 i UTC+1: då får Z13S och Z18S lämnas
const AFTER = '2027-04-02T08:00:00Z'
const PAST_END = '2027-05-02T08:00:00Z'
let db: PGlite

const rpcAt = (now: string) => vi.fn(async (fn: string, args: Record<string, unknown>) => {
  const keys = Object.keys(args)
  try {
    const data = await at(db, now, `SELECT to_jsonb(public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')})) result`,
      keys.map(k => typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]))
    return { data, error: null }
  } catch (error) {
    return { data: null, error: { message: (error as Error).message } }
  }
})
const outboxDeps = (now: string) => ({
  rpc: rpcAt(now), now: () => new Date(now), createOutboxItem,
  loadMessage: async (id: string, company: string) =>
    (await serial(() => db.query<Row>(`SELECT * FROM public.ediel_messages WHERE id = $1 AND company_id = $2`, [id, company]))).rows[0] as never ?? null,
})
const form = (values: Record<string, string | string[]>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) for (const item of [value].flat()) data.append(key, item)
  return data
}
const evidenceForm = (overrides: Record<string, string> = {}) => {
  const e = evidence('11111')
  return form({ environment: 'test', dgi_ediel_id: String(e.dgiEdielId), dgi_role_verification_ref: String(e.dgiRoleVerificationRef),
    legal_authority_decision_ref: String(e.legalAuthorityDecisionRef), process_authority_decision_ref: String(e.processAuthorityDecisionRef),
    capability_owner_register_ref: String(e.capabilityOwnerRegisterRef), individual_test_result_ref: String(e.individualTestResultRef),
    effective_from: String(e.effectiveFrom), role: 'DGI', purpose: 'energy_sharing', quarter_metering_ref: String(e.quarterMeteringRef),
    tested_families: 'PRODAT, APERAK', tested_messages: ['Z13,Z14', 'Z15,Z18'], edition: 'P27', tested_association_code: 'E2SE7A', ...overrides })
}
async function action(run: () => Promise<unknown>, actor: string, company: string, now = '2027-03-01T10:00:00Z') {
  io.actor = actor; io.company = company; io.now = now
  return run().then(() => 'no-redirect', (error: Error) => error.message)
}

const scope = { tenant: companyA, principal: '11111', counterpart: '22222', point: pointA, reference: 'C-1', environment: 'test' } as const
const base = {
  scope, direction: 'E17', edition: 'P27', role: 'DGI', purpose: 'energy_sharing', quarter: true, partyAndMandateVerified: true,
  communicationVerified: true, permissionBasisVerified: true, agreement: 'avtal-C-1', grid: 'AAA', permission: 'right-C-1',
  customerPurpose: 'B71', requested: '202704010000', fixedEnd: null, relationStart: '202704010000', decisionTime: '202704020900',
  original: 'Z13S', schedule: { frequency: 'W', product: '8716867000030' }, customerKind: 'individual',
} as const
const proof = (profile: SharingTransaction['profile'], at: string, source: string, extra: Partial<SharingProof> = {}) =>
  ({ ...base, profile, at, source, ...extra }) as SharingProof
const command = { companyId: companyA, actorUserId: operatorA, environment: 'test' as const }
const z14s = { 207: '22222', 208: '11111', 209: pointA, 217: 'Z04', 222: 'W', 223: 'S19', 226: 'C-1', 260: 'AAA', 302: '202704010000',
  322: 'A74', 323: 'B71', 325: 'right-C-1', 326: '202704020900', 506: '8716867000030', 508: '15:806', 513: 'E17' }
const z18s = { 207: '11111', 208: '22222', 209: pointA, 223: 'S19', 226: 'C-1', 260: 'AAA', 324: 'B77', 325: 'right-C-1', 327: '202705010000' }

beforeAll(async () => {
  db = await createSmodeDb()
  io.db = db
  await seedCases(db)
}, 60_000)
afterAll(async () => { await db.close() })
beforeEach(async () => {
  await db.exec(`DELETE FROM public.ediel_energy_sharing_s_events; DELETE FROM public.ediel_energy_sharing_s_relations;
    DELETE FROM public.ediel_energy_sharing_s_requests; DELETE FROM public.ediel_energy_sharing_s_activations;
    DELETE FROM public.ediel_outbox; DELETE FROM public.ediel_messages;`)
})

describe('adminåtgärden för aktiveringsbevis', { timeout: 30_000 }, () => {
  it('registrerar bara som plattformsadmin, bara för valt bolag och bara med fullständigt bevis', async () => {
    expect(await action(() => recordSModeActivationAction(evidenceForm()), operatorA, companyA))
      .toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_activation_forbidden')
    expect(await action(() => recordSModeActivationAction(evidenceForm({ tested_association_code: 'E2SE6A' })), platformAdmin, companyA))
      .toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_activation_invalid')
    expect(await action(() => recordSModeActivationAction(evidenceForm({ environment: 'staging' })), platformAdmin, companyA))
      .toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_invalid_command')
    expect(await rows(db, 'ediel_energy_sharing_s_activations')).toHaveLength(0)
    expect(await action(() => recordSModeActivationAction(evidenceForm()), platformAdmin, companyA)).toBe('REDIRECT:/admin/ediel/energy-sharing?ok=1')
    expect(await action(() => recordSModeActivationAction(evidenceForm()), platformAdmin, companyA))
      .toBe('REDIRECT:/admin/ediel/energy-sharing?error=ediel_smode_activation_exists')
    const [row] = await rows(db, 'ediel_energy_sharing_s_activations')
    expect(row).toMatchObject({ company_id: companyA, environment: 'test', edition: 'P27', tested_families: ['PRODAT', 'APERAK'],
      tested_messages: ['Z13', 'Z14', 'Z15', 'Z18'], recorded_by: platformAdmin })
    expect(await rows(db, 'ediel_energy_sharing_s_activations', companyB)).toHaveLength(0)
    // Beviset öppnar bara A från 2027-04-01; före gränsen och för B förblir spärren stängd.
    for (const [company, now, open] of [[companyA, BEFORE, false], [companyA, MIDNIGHT, true], [companyB, MIDNIGHT, false]] as const) {
      const activation = await sMode.loadEdielCapabilityActivation(rpcAt(now), { companyId: company, actorUserId: company === companyA ? operatorA : operatorB, environment: 'test', at: now })
      expect(activation.dgiRoleVerified).toBe(open)
    }
    expect(await action(() => revokeSModeActivationAction(form({ environment: 'test', edition: 'P27' })), operatorA, companyA))
      .toMatch(/error=ediel_smode_(activation_)?forbidden/)
    expect(await action(() => revokeSModeActivationAction(form({ environment: 'test', edition: 'P27' })), platformAdmin, companyA, AFTER))
      .toBe('REDIRECT:/admin/ediel/energy-sharing?ok=1')
    expect((await sMode.loadEdielCapabilityActivation(rpcAt(AFTER), { companyId: companyA, actorUserId: operatorA, environment: 'test', at: AFTER })).dgiRoleVerified).toBe(false)
  })
})

describe('hela kedjan ärende → utkorg → svar → Z18S → bevakning', { timeout: 60_000 }, () => {
  it('går igenom med de verkliga anroparna och den riktiga förmågespärren, en gång', async () => {
    expect(await action(() => recordSModeActivationAction(evidenceForm()), platformAdmin, companyA)).toBe('REDIRECT:/admin/ediel/energy-sharing?ok=1')
    // 1. Ärende → Z13S-köpost.
    const tx: SharingTransaction = { at: MIDNIGHT, profile: 'Z13S', fields: z13s('C-1', '202704010000') }
    const prepared = await sMode.prepareSModeRequest(rpcAt(MIDNIGHT), { ...command, caseId: caseA, scope, tx, proof: proof('Z13S', MIDNIGHT, 'bekräftat ärende') })
    expect(prepared).toMatchObject({ result: 'recorded', data: { result: 'created', request: { status: 'ready' } } })
    const requestId = String(((prepared as { data: Row }).data.request as Row).id)
    // 2. Köpost → befintlig utkorg via den riktiga spärren (ingen injicerad spärr).
    const message = await preparedMessage(db, companyA, {}, { requestId })
    const handed = await sMode.handOffSModeRequestToOutbox(outboxDeps(SEND_OPEN), { ...command, requestId, preparedMessageId: message })
    expect(handed).toMatchObject({ result: 'sent', request: { status: 'sent', outbox_message_id: message } })
    expect(await sMode.handOffSModeRequestToOutbox(outboxDeps(AFTER), { ...command, requestId, preparedMessageId: message })).toMatchObject({ result: 'existing' })
    const [z13Outbox] = await rows(db, 'ediel_outbox')
    expect(z13Outbox).toMatchObject({ company_id: companyA, ediel_message_id: message, status: 'queued' })
    // 3. Inkommande Z14S → godkänd relation (ingen åtkomst ges av svaret i sig).
    const response = await sMode.recordSModeResponse(rpcAt(AFTER), { ...command, scope, sourceReference: 'svar-C-1',
      tx: { at: AFTER, profile: 'Z14S', fields: z14s }, proof: proof('Z14S', AFTER, 'skickad Z13S') })
    expect(response).toMatchObject({ result: 'recorded', data: { result: 'approved', grantAccess: false, requestId } })
    // 4. Eget Z18S → bevakning → utkorgen via den riktiga spärren.
    const end = await sMode.prepareSModeEnd(rpcAt(AFTER), { ...command, scope, tx: { at: AFTER, profile: 'Z18S', fields: z18s },
      proof: proof('Z18S', AFTER, 'godkänd relation', { termination: { reason: 'B77', time: '202705010000', status: 'A75' } }) })
    expect(end).toMatchObject({ result: 'recorded', data: { result: 'monitoring', canSend: false } })
    if (end.result !== 'recorded') throw new Error('ediel_smode_test_end_not_recorded')
    const relation = end.data.relation as Row
    // Granskning punkt 3: ett Z18-meddelande för en annan punkt, referens, slutdag eller kund binds aldrig.
    const requestRow = (await db.query<Row>(`SELECT * FROM public.ediel_energy_sharing_s_requests WHERE id = $1`, [requestId])).rows[0]
    for (const patch of [{ point: '735999999999999003' }, { reference: 'annan' }, { end: '202706010000' }]) {
      const wrong = await preparedMessage(db, companyA, { message_code: 'Z18', raw_payload: z18sWire(relation, requestRow, patch), customer_id: String(requestRow.customer_id) })
      await expect(sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), { ...command, relationId: String(relation.id), preparedMessageId: wrong }))
        .rejects.toThrow('ediel_smode_outbox_message_mismatch')
    }
    const otherCustomer = await preparedMessage(db, companyA, { message_code: 'Z18', raw_payload: z18sWire(relation, requestRow), customer_id: customerB })
    await expect(sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), { ...command, relationId: String(relation.id), preparedMessageId: otherCustomer }))
      .rejects.toThrow('ediel_smode_outbox_message_mismatch')
    const z18 = await preparedMessage(db, companyA, {}, { relationId: String(relation.id) })
    const endHanded = await sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), { ...command, relationId: String(relation.id), preparedMessageId: z18 })
    expect(endHanded).toMatchObject({ result: 'sent', relation: { end_outbox_message_id: z18, end_source: 'Z18S' } })
    expect((endHanded as { outbox: Row }).outbox).toMatchObject({ lock_key: relation.end_queue_key, ediel_message_id: z18 })
    expect(await sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), { ...command, relationId: String(relation.id), preparedMessageId: z18 }))
      .toMatchObject({ result: 'existing' })
    expect(await rows(db, 'ediel_outbox')).toHaveLength(2)
    // 5. Bevakningen i cron: före F327 inget uteblivet svar, efter F327 listas avslutet; B saknar bevis.
    const watch = (now: string) => runSModeEndWatch({ rpc: rpcAt(now), now: () => new Date(now), actorUserId: () => operatorA,
      listTargets: async () => [{ companyId: companyA, environment: 'test' }, { companyId: companyB, environment: 'test' }] }, ['test'])
    expect((await watch(AFTER)).runs).toEqual([
      { companyId: companyA, environment: 'test', ok: true, released: 0, overdue: [] },
      { companyId: companyB, environment: 'test', ok: false, error: expect.stringContaining('ediel_smode_forbidden') },
    ])
    expect((await watch(PAST_END)).runs[0]).toMatchObject({ ok: true, overdue: [{ relationId: relation.id, permissionRef: 'right-C-1', endTime: '202705010000' }] })
    const events = (await rows(db, 'ediel_energy_sharing_s_events', companyA)).map(event => `${event.profile}:${event.outcome}`)
    expect(events).toEqual(expect.arrayContaining(['activation:recorded', 'Z13S:claimed', 'Z13S:sent', 'Z14S:approved', 'Z18S:monitoring', 'Z18S:claimed', 'Z18S:sent']))
  })
})

describe('Z18S-överlämningen och bevakningen förblir stängda', { timeout: 30_000 }, () => {
  it('före gränsen, utan bevis, i fel bolag och med fel meddelande skapas ingen utkorgsrad', async () => {
    const message = await preparedMessage(db, companyA, { message_code: 'Z18' })
    const input = { ...command, relationId: '00000000-0000-4000-8000-000000000999', preparedMessageId: message }
    await expect(sMode.handOffSModeEndToOutbox(outboxDeps(BEFORE), input)).rejects.toThrow('ediel_smode_before_effective_date')
    await expect(sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), { ...input, preparedMessageId: await preparedMessage(db) }))
      .rejects.toThrow('ediel_smode_outbox_message_invalid')
    await expect(sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), { ...input, companyId: companyB, actorUserId: operatorB }))
      .rejects.toThrow('ediel_smode_outbox_message_invalid')
    await expect(sMode.handOffSModeEndToOutbox(outboxDeps(AFTER), input)).rejects.toThrow('ediel_smode_activation_evidence_missing')
    expect(await rows(db, 'ediel_outbox')).toHaveLength(0)
  })

  it('cron-bevakningen gör ingenting före 2027-04-01 00:00 svensk tid eller utan automationsaktör', async () => {
    const listTargets = vi.fn(async () => [{ companyId: companyA, environment: 'test' as const }])
    const rpc = rpcAt(BEFORE)
    expect(await runSModeEndWatch({ rpc, now: () => new Date(BEFORE), actorUserId: () => operatorA, listTargets }, ['test']))
      .toEqual({ skipped: 'before_effective_date', runs: [] })
    expect(await runSModeEndWatch({ rpc, now: () => new Date(AFTER), actorUserId: () => null, listTargets }, ['test']))
      .toEqual({ skipped: 'automation_actor_missing', runs: [] })
    expect(await runDefaultSModeEndWatch(['test', 'production'], new Date(BEFORE))).toEqual({ skipped: 'before_effective_date', runs: [] })
    expect(rpc).not.toHaveBeenCalled()
    expect(listTargets).not.toHaveBeenCalled()
  })
})
