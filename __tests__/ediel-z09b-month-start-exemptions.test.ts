// ediel-defect: G2-Z09B-MANADSSTART, G2-BRP-ANSVAR, C2-Z09B
// Månadsstartsspärren för en egen Z09B följer steg 3:s undantag (20261208710000):
// återställning efter bortfall inom fristen och Z09B efter sen Z04 med leveransens
// start. Undantaget läses i databasen för just bolagets händelse.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ basis: null as unknown, rpc: vi.fn(), route: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/production/brpChangeSource', () => ({ readBrpChangeSource: async () => io.basis, assertBrpChangeCanonicalRoute: vi.fn() }))
vi.mock('@/lib/ediel/core/kernel', () => ({ resolveCanonicalOutboundContext: io.route }))
vi.mock('@/lib/ediel/core/applicationReferenceResolver', () => ({ resolveApplicationReference: () => '23-DDQ-PRODAT' }))
vi.mock('@/lib/ediel/intent/intentEngine', () => ({ createEdielMessageIntent: vi.fn() }))
vi.mock('@/lib/ediel/intent/brpChangeGateway', () => ({ renderAndQueueBrpChange: vi.fn() }))
vi.mock('@/lib/cis/db', () => ({ createOutboundRequest: vi.fn() }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))

import { prepareAndQueueBrpChangeZ09 } from '@/lib/ediel/flows/prodatBrpChange'

const company = '00000000-0000-4000-8000-000000000001', event = '00000000-0000-4000-8000-000000000002'
const input = { companyId: company, eventId: event, actorUserId: '00000000-0000-4000-8000-000000000003' }
const routeReached = new Error('route_reached')

beforeEach(() => {
  io.rpc.mockReset(); io.route.mockReset(); io.route.mockRejectedValue(routeReached)
})

describe('Z09B månadsstart med steg 3:s undantag', () => {
  it('mitt i månaden utan undantag hålls före rutt och avsikt', async () => {
    io.basis = { status: 'authorized', companyId: company, eventId: event, environment: 'test', effectiveAt: '2027-02-15T00:00:00+01:00' }
    io.rpc.mockResolvedValue({ data: null, error: null })
    await expect(prepareAndQueueBrpChangeZ09(input)).resolves.toEqual({ status: 'held', missing: ['z09b_month_start_required'] })
    expect(io.rpc).toHaveBeenCalledWith('ediel_brp_change_notice_exemption_v1', { p_company_id: company, p_event_id: event })
    expect(io.route).not.toHaveBeenCalled()
  })

  it.each(['brp_loss_restoration', 'late_z04_same_start', 'z04_supply_start'])('undantaget %s släpper en Z09B mitt i månaden vidare till rutten', async exemption => {
    io.basis = { status: 'authorized', companyId: company, eventId: event, environment: 'test', effectiveAt: '2027-02-15T00:00:00+01:00' }
    io.rpc.mockResolvedValue({ data: exemption, error: null })
    await expect(prepareAndQueueBrpChangeZ09(input)).rejects.toBe(routeReached)
    expect(io.rpc).toHaveBeenCalledWith('ediel_brp_change_notice_exemption_v1', { p_company_id: company, p_event_id: event })
  })

  it('säger till när sista dagen för det planerade bytet har passerat', async () => {
    io.basis = { status: 'authorized', companyId: company, eventId: event, environment: 'test', effectiveAt: '2027-02-15T00:00:00+01:00' }
    io.rpc.mockResolvedValue({ data: 'plan_notice_passed', error: null })
    await expect(prepareAndQueueBrpChangeZ09(input)).resolves.toEqual({ status: 'held', missing: ['z09b_plan_notice_passed'] }); expect(io.route).not.toHaveBeenCalled()
  })

  it('ett okänt svar från databasen är inget undantag', async () => {
    io.basis = { status: 'authorized', companyId: company, eventId: event, environment: 'test', effectiveAt: '2027-02-15T00:00:00+01:00' }
    io.rpc.mockResolvedValue({ data: 'annat', error: null })
    await expect(prepareAndQueueBrpChangeZ09(input)).resolves.toEqual({ status: 'held', missing: ['z09b_month_start_required'] })
  })

  it('fel vid läsning av undantaget stoppar (fail closed)', async () => {
    io.basis = { status: 'authorized', companyId: company, eventId: event, environment: 'test', effectiveAt: '2027-02-15T00:00:00+01:00' }
    io.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    await expect(prepareAndQueueBrpChangeZ09(input)).rejects.toMatchObject({ message: 'boom' })
    expect(io.route).not.toHaveBeenCalled()
  })

  it('månadsstart kräver ingen undantagsläsning', async () => {
    io.basis = { status: 'authorized', companyId: company, eventId: event, environment: 'test', effectiveAt: '2027-03-01T00:00:00+01:00' }
    await expect(prepareAndQueueBrpChangeZ09(input)).rejects.toBe(routeReached)
    expect(io.rpc).not.toHaveBeenCalled()
  })
})

describe('ediel_brp_change_notice_exemption_v1 (PGlite, riktig migrering)', () => {
  it('läser bara händelsen i det angivna bolaget och returnerar steg 3:s undantag oförändrat', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const { readFileSync } = await import('node:fs')
    const db = new PGlite()
    try {
      await db.exec(`
        CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
        CREATE SCHEMA gridex_brp_changes;
        CREATE TABLE gridex_brp_changes.events (id uuid PRIMARY KEY, company_id uuid NOT NULL, environment text NOT NULL, metering_point_id uuid NOT NULL,
          supply_period_id uuid NOT NULL, supply_source_message_id uuid NOT NULL, effective_at timestamptz NOT NULL);
        CREATE FUNCTION gridex_brp_changes.notice_exemption_v1(c uuid, p_environment text, p_metering_point_id uuid, p_supply_period_id uuid,
          p_supply_source_message_id uuid, p_effective_at timestamptz, p_at timestamptz) RETURNS text LANGUAGE sql STABLE AS $$
          SELECT CASE WHEN p_environment = 'test' THEN 'brp_loss_restoration' END $$;`)
      await db.exec(readFileSync('supabase/migrations/20261213104000_ediel_z09b_month_start_notice_exemptions.sql', 'utf8'))
      await db.query(`INSERT INTO gridex_brp_changes.events VALUES ($1,$2,'test',$3,$3,$3,'2027-02-15T00:00:00+01:00')`, [event, company, company])
      const call = async (c: string) => (await db.query<{ r: string | null }>(`SELECT public.ediel_brp_change_notice_exemption_v1($1,$2) r`, [c, event])).rows[0].r
      expect(await call(company)).toBe('brp_loss_restoration')
      expect(await call('00000000-0000-4000-8000-000000000099')).toBeNull()
      const grants = (await db.query<Record<string, boolean>>(`SELECT has_function_privilege('anon','public.ediel_brp_change_notice_exemption_v1(uuid,uuid)','EXECUTE') anon,
        has_function_privilege('authenticated','public.ediel_brp_change_notice_exemption_v1(uuid,uuid)','EXECUTE') auth,
        has_function_privilege('service_role','public.ediel_brp_change_notice_exemption_v1(uuid,uuid)','EXECUTE') svc`)).rows[0]
      expect(grants).toEqual({ anon: false, auth: false, svc: true })
    } finally { await db.close() }
  }, 60_000)
})
