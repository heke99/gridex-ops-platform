// r4456: 13.7e, 13.7f, 22.3b, PM.10, NY.54, NY.63
// Ett historikbehov följer leveransens verkliga gränser, och en kunds fel stoppar aldrig bolagets underlagskörning.
import { createHash, randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { gridex, NETWORK, smtpEnvironment } from './helpers/supplyReceptionStack'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, principals } from './helpers/agentSupplyChain'
import { applyForwardMigration } from './helpers/forwardMigration'
import { supabaseService } from '@/lib/supabase/service'
import { heldUnderlayPoints } from '@/lib/billing/underlayGenerationResult'
import { checkHistoryNeedsInParts, historyNeedResult, holdRefusedHistoryNeeds } from '@/lib/billing/underlayHistoryNeed'

const delivery = vi.hoisted(() => vi.fn(async () => { throw new Error('external_delivery_forbidden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: delivery }) } }))
vi.mock('server-only', () => ({}))
// Bara den driftsatta databasens intyg saknas i minnesdatabasen.
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const companies = principals.slice(0, 3)
type Company = typeof companies[number]

describe.each([
  { season: 'vinter', month: '2026-11', first: '2026-11-28', readings: ['2026-11-28', '2026-11-29'], until: '2026-11-30', from: '2026-11-27T23:00:00.000Z', to: '2026-11-29T23:00:00.000Z',
    monthFrom: '2026-10-31T23:00:00.000Z', monthTo: '2026-11-30T23:00:00.000Z', sent: '202611010000202612010000' },
  { season: 'sommar', month: '2027-04', first: '2027-04-10', readings: ['2027-04-10', '2027-04-11', '2027-04-12'], until: '2027-04-12', from: '2027-04-09T23:00:00.000Z', to: '2027-04-11T23:00:00.000Z',
    monthFrom: '2027-03-31T22:00:00.000Z', monthTo: '2027-04-30T22:00:00.000Z', sent: '202703312300202704302300' },
])('historikbehov och bolagets körning, $season', scenario => {
  const stack = createNativeRestStack()
  const days = { start: scenario.first, end: scenario.until }
  const chain = agentChain(stack, days)
  type Account = Awaited<ReturnType<typeof chain.switchIn>>
  const accounts = new Map<string, { complete: Account; missing: Account; period: string }>()
  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await stack.db().query<T>(sql, params)).rows
  const seed = async (sql: string, params: unknown[]) => {
    await stack.db().exec('set session_replication_role=replica')
    try { await stack.db().query(sql, params) } finally { await stack.db().exec('set session_replication_role=origin') }
  }
  let serial = 0
  const run = async (company: Company) => {
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    return generateBillingUnderlaysForMonth({ companyId: company.id, billingMonth: scenario.month, createdBy: company.actor, intentKey: `historik-${scenario.season}-${++serial}` })
  }
  /** En skickad begäran om hela den svenska månadens mätvärden, utan svar. */
  async function requestMonth(a: Account) {
    const { c } = a, id = randomUUID(), message = randomUUID(), witness = randomUUID(), reference = 'E73' + c.n
    const raw = ["UNA:+.? '", `UNB+UNOC:3+${gridex.ediel}:ZZ+${NETWORK}:ZZ+261201:0800+${reference}++23-DDQ-E66-T++1++1'`, "UNH+1+UTILTS:D:02B:UN:E5SE5A'",
      `BGM+E73::260+${reference}+9+AB'`, "DTM+137:202612010800:203'", "DTM+735:?+0100:406'", "MKS+23+E02::260'", `NAD+MS+${c.ediel}:SVK:260'`, `NAD+MR+${NETWORK}:SVK:260'`, "NAD+DDQ'",
      `IDE+24+${reference}'`, `LOC+172+${a.point}::9'`, "LOC+239+TES:SVK:260'", "LIN+++8716867000030:::9'", `DTM+324:${scenario.sent}:719'`, "STS+7++E88::260'",
      "FTX+AAO+++Request missing E66'", "FTX+ZZZ+++Consumption'", "RFF+E66'", "CCI+++E12::260'", "CAV+E17::260'", "UNT+20+1'", `UNZ+1+${reference}'`].join('')
    const hash = createHash('sha256').update(raw).digest('hex')
    await seed(`insert into grid_owner_data_requests(id,company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope,status,automation_origin,automation_key,request_payload,requested_period_start,requested_period_end)
      values ($1,$2,$3,$4,$5,$6,'meter_values','sent','staff_bulk_metering_v1',$7,$8,$9::date,$10::date)`, [id, c.id, a.customer, a.site, a.pointId, c.grid, `meter-values:${c.id}:${a.pointId}:${scenario.month}`,
      { billing_month: scenario.month, time_zone: 'Europe/Stockholm', ediel_environment: 'test',
        requested_period_start: scenario.monthFrom, requested_period_end: scenario.monthTo }, scenario.monthFrom.slice(0, 10), scenario.monthTo.slice(0, 10)])
    await seed(`insert into ediel_messages(id,company_id,direction,message_standard,message_family,message_code,environment,customer_id,site_id,metering_point_id,grid_owner_id,grid_owner_data_request_id,status,raw_payload,immutable_payload_hash,immutable_rendered_at,message_sent_at,created_by)
      values ($1,$2,'outbound','edifact','UTILTS','E73','test',$3,$4,$5,$6,$7,'sent',$8,$9,now(),now(),$10)`, [message, c.id, a.customer, a.site, a.pointId, c.grid, id, raw, hash, c.actor])
    await seed(`update ediel_messages set grid_owner_data_request_id=$2,grid_owner_id=$3 where id=$1`, [message, id, c.grid])
    await seed(`insert into gridex_ediel_transport.attempts(id,message_id,company_id,environment,actor_user_id,owner,binding,entered_at,observed_at,classification,provider_result)
      values (gen_random_uuid(),$1,$2,'test',$3,'{}',$4,now(),now(),'accepted','{"accepted":["recipient@example.invalid"],"rejected":[]}')`, [message, c.id, c.actor, { originalHash: hash, to: 'recipient@example.invalid' }])
    await seed(`insert into gridex_ediel_outbound_owner.witnesses(id,company_id,actor_user_id,environment,payload_sha256,family,code,context,evidence)
      select $1,company_id,$3,environment,$4,message_family,message_code,'{}',jsonb_strip_nulls(jsonb_build_object('rulePackId',canonical_rule_pack_id,'messageProfileId',rule_profile_version_id,'profileKey',rule_profile_key,'version',rule_profile_version,'sourceHash',rule_pack_checksum)) from ediel_messages where id=$2`, [witness, message, c.actor, hash])
    await seed(`insert into gridex_ediel_outbound_owner.consumptions(witness_id,source_message_id,company_id,environment,payload_sha256) values ($1,$2,$3,'test',$4)`, [witness, message, c.id, hash])
  }

  beforeAll(async () => {
    for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
    const now = new Date(Date.parse(scenario.to) + 86400_000)
    let installed = now.getTime() - 7 * 86400_000
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++installed)
    try {
      await chain.start()
      for (const file of ['20270120596000_planned_move_out_history_need.sql', '20270120596001_history_need_exact_supply_bounds.sql', '20270120596002_history_need_checked_in_parts.sql',
        '20270120629001_history_need_recheck_receipt.sql']) await applyForwardMigration(stack.db(), file)
    } finally { clock.mockRestore() }
    vi.setSystemTime(now)
    await stack.db().exec("insert into permissions(key,name,is_active) values ('billing_underlay.export','billing_underlay.export',true) on conflict do nothing")
    for (const company of companies) {
      await stack.db().query(`insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
        select $1,$2,id,key,'allow','active',true from permissions where key='billing_underlay.export'`, [company.actor, company.id])
      const complete = await chain.switchIn(company)
      const completePeriod = await chain.activate(complete)
      for (const day of scenario.readings) await chain.readings(complete, day)
      await chain.moveOut(complete, completePeriod)
      const missing = await chain.switchIn(company, 'unplanned')
      const period = await chain.activate(missing)
      await requestMonth(missing)
      accounts.set(company.id, { complete, missing, period })
    }
  }, 400000)
  afterEach(() => { vi.restoreAllMocks() })
  afterAll(async () => {
    vi.useRealTimers()
    await stack.stop()
    vi.unstubAllEnvs()
    expect(delivery).not.toHaveBeenCalled()
    expect(stack.unsupported).toEqual([])
  })

  const need = (company: Company, change: Record<string, unknown> = {}) => {
    const own = accounts.get(company.id)!
    return { state: 'awaiting_qualification', customerId: own.missing.customer, meteringPointId: own.missing.pointId, supplyPeriodId: own.period, start: scenario.from, end: scenario.to, ...change }
  }
  /** Samma väg som körningen: kvittot sparas eller nekas av databasen. */
  const store = async (company: Company, needs: Array<Record<string, unknown>>, key = `direkt-${scenario.season}-${++serial}`) => (await supabaseService.rpc('gridex_store_underlay_generation_receipt_v1' as never, {
    p_company_id: company.id, p_actor_user_id: company.actor, p_intent_key: key, p_scope: { billingMonth: scenario.month, customerId: null, meteringPointId: null },
    p_source_rows: 0, p_before: needs.map(historyNeed => ({ underlayId: null, status: 'needs_review', sourceTable: 'normalized_metering_values', sourceRows: 0, warnings: [], historyNeed })),
    p_commands: [], p_command_results: [], p_after: [],
  } as never)).error as { code: string; message: string; details: string } | null
  const refusal = async (company: Company, value: Record<string, unknown>) => (await store(company, [value]))?.message ?? null
  const PERIOD = 'billing_underlay_history_need_period_changed', SCOPE = 'billing_underlay_history_need_scope_changed'
  const change = (company: Company, set: string) => seed(`update customer_supply_periods set ${set} where id=$1`, [accounts.get(company.id)!.period])
  const shift = (value: string, hours: number) => new Date(Date.parse(value) + hours * 3600_000).toISOString()
  /** Kunden med alla värden har sitt underlag, och kunden utan värden har exakt detta historikbehov. */
  async function expectNeed(company: Company, expected: Record<string, unknown>) {
    const result = await run(company)
    expect(result.readyForPricing, JSON.stringify(result)).toBe(1)
    expect(result.results.map(row => row.historyNeed).filter(Boolean)).toEqual([expected])
    expect(result.results.filter(row => row.heldPoint)).toEqual([])
    expect(await rows('select customer_id,status from billing_underlays where company_id=$1', [company.id])).toEqual([{ customer_id: accounts.get(company.id)!.complete.customer, status: 'validated' }])
  }

  describe('pågående leverans med skickad begäran om den svenska månaden', () => {
    it('månadens bevis gäller bara egna leveranser även när andra bolag har skickat samma begäran', async () => {
      // Riktiga Z04- och E73-bevis för alla tre bolagen, med samma roll som vid faktureringen.
      const periods = companies.map(company => accounts.get(company.id)!.period)
      const unknown = randomUUID()
      await stack.db().transaction(async tx => {
        await tx.exec(`set local role service_role; set local request.jwt.claims = '{"role":"service_role"}'`)
        for (const company of companies) {
          const period = accounts.get(company.id)!.period
          const read = async (ids: string[]) => (await tx.query(
            'select * from public.gridex_read_billing_civil_month_authority_v1($1,$2,$3)',
            [company.id, scenario.month + '-01', ids],
          )).rows
          const expected = (await tx.query(
            'select id as period_id,source_message_id,market_start_at from public.customer_supply_periods where company_id=$1 and id=$2',
            [company.id, period],
          )).rows
          expect(expected).toHaveLength(1)
          expect(await read([period])).toEqual(expected)
          expect(await read([unknown])).toEqual([])
          expect(await read(periods.filter(id => id !== period))).toEqual([])
          expect(await read([...periods, unknown])).toEqual(expected)
        }
      })
    }, 120000)

    it.each(companies)('$key får sitt färdiga underlag och behovet för den svenska månaden', company => expectNeed(company, need(company, { end: scenario.monthTo })), 120000)

    it.each(companies)('$key: leveransen ändras under körningen och bara den kunden hålls', async company => {
      const own = accounts.get(company.id)!, rpc = supabaseService.rpc.bind(supabaseService)
      let stores = 0
      vi.spyOn(supabaseService, 'rpc').mockImplementation((async (...args: Parameters<typeof rpc>) => {
        if (String(args[0]).endsWith('underlay_generation_receipt_v1') && String(args[0]).includes('_store_') && ++stores === 1) await change(company, "market_start_at=market_start_at+interval '1 hour'")
        return rpc(...args)
      }) as never)
      const result = await run(company).finally(() => change(company, "market_start_at=market_start_at-interval '1 hour'"))
      expect(result.readyForPricing, JSON.stringify(result)).toBe(1)
      const held = result.results.filter(row => row.heldPoint)
      expect(held).toEqual([expect.objectContaining({ underlayId: null, status: 'needs_review', warnings: [expect.stringMatching(new RegExp(`^${PERIOD}: `))] })])
      expect(heldUnderlayPoints(result.results)).toEqual([{ meteringPointId: own.missing.pointId, text: 'Historikbehovets period stämmer inte med leveransens start och slut. Kontrollera leveransen och starta en ny körning.' }])
      const [receipt] = await rows<{ result: unknown }>('select result from gridex_underlay_generation.receipts where company_id=$1 and intent_key=$2', [company.id, `historik-${scenario.season}-${serial}`])
      expect(receipt.result).toEqual(JSON.parse(JSON.stringify(result)))
      expect(JSON.stringify(receipt.result)).not.toContain('historyNeed')
    }, 120000)

    it('databasen kräver beviset för den svenska månaden och namnger alla nekade behov', async () => {
      const [own, other] = companies
      const civil = need(own, { end: scenario.monthTo }), normalTo = shift(`${scenario.monthTo.slice(0, 10)}T23:00:00.000Z`, 0)
      expect(await refusal(own, civil)).toBeNull()
      expect(await refusal(own, { ...civil, end: normalTo })).toBeNull()
      expect(await refusal(own, { ...civil, end: shift(civil.end as string, -1) })).toBe(PERIOD)
      expect(await refusal(own, { ...civil, start: shift(civil.start as string, -1) })).toBe(PERIOD)
      expect(await refusal(own, need(other, { end: scenario.monthTo }))).toBe(SCOPE)
      const mixed = await store(own, [need(other), civil, { ...civil, end: 'fel' }, { ...civil, end: scenario.to }])
      expect(mixed).toMatchObject({ code: '22023', message: SCOPE })
      expect(JSON.parse(mixed!.details)).toEqual({ companyId: own.id, refused: [{ position: 0, reason: SCOPE }, { position: 2, reason: 'billing_underlay_history_need_invalid' }, { position: 3, reason: PERIOD }] })
      // Utan den skickade begäran gäller bara marknadens normaltid.
      const pending = `update grid_owner_data_requests set status=$2 where company_id=$1 and automation_origin='staff_bulk_metering_v1'`
      await seed(pending, [own.id, 'pending'])
      try {
        expect(await refusal(own, civil)).toBe(scenario.monthTo === normalTo ? null : PERIOD)
        expect(await refusal(own, { ...civil, end: normalTo })).toBeNull()
      } finally { await seed(pending, [own.id, 'sent']) }
    }, 120000)
  })

  // 22.3b. En nyckel med en godkänd del måste ge samma besked som en ny
  // körning mot det aktuella underlaget. Håll allt utom en källa oförändrat.
  it.each(companies)('$key: läser om den skickade begäran och leveransen när kvittot sparas', async company => {
    const { missing, period } = accounts.get(company.id)!
    const civil = need(company, { end: scenario.monthTo })
    const scope = { billingMonth: scenario.month, customerId: null, meteringPointId: null }
    const compare = async (label: string, sql: string, id: string, changed: string | boolean, original: string | boolean, reason: string | null) => {
      const key = `omprov-${scenario.season}-${++serial}`
      const checked = await supabaseService.rpc('gridex_check_underlay_history_needs_v1' as never, {
        p_company_id: company.id, p_actor_user_id: company.actor, p_intent_key: key, p_scope: scope,
        p_results: [{ underlayId: null, status: 'needs_review', historyNeed: civil }],
      } as never)
      expect(checked.error, label).toBeNull()
      expect(checked.data, label).toBe(1)
      const update = (value: string | boolean) => seed(sql, [company.id, id, value])
      await update(changed)
      try {
        const fresh = await refusal(company, civil)
        expect(fresh, label).toBe(reason)
        expect((await store(company, [civil], key))?.message ?? null, label).toBe(fresh)
        const saved = await rows('select 1 from gridex_underlay_generation.receipts where company_id=$1 and intent_key=$2', [company.id, key])
        expect(saved, label).toHaveLength(fresh ? 0 : 1)
      } finally {
        await update(original)
        await seed('delete from gridex_underlay_generation.checked_history_needs where company_id=$1 and intent_key=$2', [company.id, key])
      }
    }
    const civilOnly = scenario.season === 'sommar' ? PERIOD : null
    await compare('leveransläge', 'update customer_supply_periods set status=$3 where company_id=$1 and id=$2',
      period, 'planned', 'active', SCOPE)
    await compare('begäran', `update grid_owner_data_requests set request_payload=jsonb_set(request_payload,'{ediel_environment}',to_jsonb($3::text))
      where company_id=$1 and metering_point_id=$2 and automation_origin='staff_bulk_metering_v1'`,
      missing.pointId, 'production', 'test', civilOnly)
    await compare('skickad E73', `update ediel_messages set status=$3 where company_id=$1 and metering_point_id=$2 and message_code='E73'`,
      missing.pointId, 'cancelled', 'sent', civilOnly)
    await compare('bytets tillstånd', `update supplier_switch_requests set lifecycle_blocked=$3
      where company_id=$1 and inbound_z04_message_id=(select source_message_id from customer_supply_periods where company_id=$1 and id=$2)`,
      period, true, false, civilOnly)
    await compare('punktens kund', 'update metering_points set customer_id=$3 where company_id=$1 and id=$2',
      missing.pointId, randomUUID(), missing.customer, civilOnly)
    // Mätvärden och medlemskap ingår inte i själva månadsbeviset. Kvittot
    // ska likväl göra samma prövning med som utan en tidigare del.
    await compare('medlemskap', 'update company_memberships set is_active=$3 where company_id=$1 and user_id=$2',
      company.actor, false, true, null)
    const value = randomUUID()
    await seed(`insert into normalized_metering_values
      select (jsonb_populate_record(n,jsonb_build_object('id',$1::uuid,'customer_id',$2::uuid,'metering_point_id',$3::uuid,
        'supply_period_id',$4::uuid,'canonical_dedupe_key',$1::text,'source_line_reference',$1::text,'quantity_kwh',1))).*
      from normalized_metering_values n where n.company_id=$5 order by n.id limit 1`,
    [value, missing.customer, missing.pointId, period, company.id])
    try {
      expect(await rows('select 1 from normalized_metering_values where company_id=$1 and id=$2', [company.id, value])).toHaveLength(1)
      await compare('mätvärde', 'update normalized_metering_values set quantity_kwh=$3 where company_id=$1 and id=$2', value, '2', '1', null)
    } finally { await seed('delete from normalized_metering_values where company_id=$1 and id=$2', [company.id, value]) }
  }, 120000)

  it('en tidigare del ersätter aldrig nuvarande bevis för den svenska månaden', async () => {
    const [own, other] = companies
    const civil = need(own, { end: scenario.monthTo }), scope = { billingMonth: scenario.month, customerId: null, meteringPointId: null }
    const check = async (key: string, needs: Array<Record<string, unknown>>, actor = own.actor) => (await supabaseService.rpc('gridex_check_underlay_history_needs_v1' as never, {
      p_company_id: own.id, p_actor_user_id: actor, p_intent_key: key, p_scope: scope, p_results: needs.map(historyNeed => ({ underlayId: null, status: 'needs_review', historyNeed })),
    } as never)).error as { message: string } | null
    const saved = () => rows<{ intent_key: string }>('select intent_key from gridex_underlay_generation.checked_history_needs where company_id=$1 order by 1', [own.id])
    expect(await saved()).toEqual([])
    expect((await check('del-nekad-1', [need(other)]))?.message).toBe(SCOPE)
    expect((await check('del-nekad-1', []))?.message).toBe('billing_underlay_intent_result_invalid')
    expect((await check('del-nekad-1', Array(33).fill(civil)))?.message).toBe('billing_underlay_intent_result_invalid')
    expect(await saved()).toEqual([])
    const keys = ['del-prov-ok', 'del-prov-gammal', 'del-prov-begaran', 'del-prov-lage'].map(key => `${key}-${scenario.season}`)
    for (const key of keys) expect(await check(key, [civil])).toBeNull()
    expect(await saved()).toHaveLength(4)
    // Miljön i begäran ändras medan id, status och leveransens versionsnummer består.
    const proof = (enabled: boolean) => seed(`update grid_owner_data_requests set request_payload=jsonb_set(request_payload,'{ediel_environment}',$2) where company_id=$1 and automation_origin='staff_bulk_metering_v1'`, [own.id, JSON.stringify(enabled ? 'test' : 'production')])
    const refused = scenario.season === 'sommar' ? PERIOD : null // Vintermånaden är densamma i normaltid.
    const result = async (value: Record<string, unknown>, key?: string) => (await store(own, [value], key))?.message ?? null
    await proof(false)
    try {
      expect(await result(civil)).toBe(refused)
      expect((await check(`del-utan-bevis-${scenario.season}`, [civil]))?.message ?? null).toBe(refused)
      expect(await result({ ...civil, end: shift(scenario.monthTo, -1) }, keys[0])).toBe(PERIOD)
      await seed("update gridex_underlay_generation.checked_history_needs set checked_at=checked_at-interval '11 minutes' where intent_key=$1", [keys[1]])
      expect(await result(civil, keys[1])).toBe(refused)
      const request = `update grid_owner_data_requests set status=$2 where company_id=$1 and automation_origin='staff_bulk_metering_v1'`
      await seed(request, [own.id, 'pending'])
      try { expect(await result(civil, keys[2])).toBe(refused) } finally { await seed(request, [own.id, 'sent']) }
      await change(own, 'market_state_version=market_state_version+1')
      try { expect(await result(civil, keys[3])).toBe(refused) } finally { await change(own, 'market_state_version=market_state_version-1') }
      expect(await result(civil, keys[0])).toBe(refused)
      await proof(true)
      if (refused) expect(await result(civil, keys[0])).toBeNull()
      expect((await saved()).map(row => row.intent_key)).not.toContain(keys[0])
    } finally { await proof(true); await seed('delete from gridex_underlay_generation.checked_history_needs where company_id=$1', [own.id]) }
    for (const role of ['anon', 'authenticated']) expect(await rows("select has_function_privilege($1,'public.gridex_check_underlay_history_needs_v1(uuid,uuid,text,jsonb,jsonb)','execute') f, has_table_privilege($1,'gridex_underlay_generation.checked_history_needs','select') t", [role])).toEqual([{ f: false, t: false }])
  }, 120000)

  describe('avslutad leverans', () => {
    it.each(companies)('$key får sitt färdiga underlag och behovet till marknadens slut', async company => {
      const own = accounts.get(company.id)!
      await chain.moveOut(own.missing, own.period)
      await expectNeed(company, need(company))
    }, 120000)

    it.each(companies)('$key: start och slut mitt i ett dygn, avslutad eller på väg att avslutas', async company => {
      const start = shift(scenario.from, 10), end = shift(scenario.to, -11)
      await change(company, `market_start_at='${start}',market_end_at='${end}'`)
      try {
        for (const status of ['ended', 'ending']) {
          await change(company, `status='${status}'`)
          await expectNeed(company, need(company, { start, end }))
        }
      } finally { await change(company, `status='ended',market_start_at='${scenario.from}',market_end_at='${scenario.to}'`) }
    }, 120000)

    it.each(companies)('$key: ett slut i nästa månad som inte stämmer med nätägarens besked ger marknadens normaltid', async company => {
      const end = shift(scenario.monthTo, 10 * 24 + 1), normalTo = `${scenario.monthTo.slice(0, 10)}T23:00:00.000Z`
      await change(company, `status='ending',market_end_at='${end}',end_date='${end.slice(0, 10)}'`)
      try {
        await expectNeed(company, need(company, { end: normalTo }))
        expect(await refusal(company, need(company, { end }))).toBe(PERIOD)
      } finally { await change(company, `status='ended',market_end_at='${scenario.to}',end_date='${scenario.until}'`) }
    }, 120000)

    it('databasen godtar bara leveransens exakta gränser', async () => {
      const [own, other] = companies
      expect(await refusal(own, need(own))).toBeNull()
      for (const value of [{ start: shift(scenario.from, -1) }, { start: shift(scenario.from, 1) }, { end: shift(scenario.to, -1) }, { end: shift(scenario.to, 1) }, { end: shift(scenario.to, 24) }, { end: scenario.monthTo }])
        expect(await refusal(own, need(own, value)), JSON.stringify(value)).toBe(PERIOD)
      expect(await refusal(own, need(other))).toBe(SCOPE)
      // Ett aviserat slut utan källa, slutdag eller marknadsgräns är inte styrkt.
      for (const missing of ['source_end_message_id', 'end_date', 'market_end_at']) {
        const [{ before }] = await rows<{ before: string }>(`select ${missing}::text before from customer_supply_periods where id=$1`, [accounts.get(own.id)!.period])
        await change(own, `status='ending',${missing}=null`)
        try { expect(await refusal(own, need(own)), missing).toBe(SCOPE) } finally { await change(own, `status='ended',${missing}='${before}'`) }
      }
    }, 120000)

    it.each(companies)('$key: slutet är bekräftat i nästa månad och månaden behåller den svenska kalendern som är begärd', async company => {
      const late = await chain.switchIn(company, 'extra'), period = await chain.activate(late)
      await requestMonth(late)
      const read = async () => (await run(company)).results.map(row => row.historyNeed).filter(row => row && typeof row === 'object' && 'supplyPeriodId' in row && row.supplyPeriodId === period)
      const expected = [{ state: 'awaiting_qualification', customerId: late.customer, meteringPointId: late.pointId, supplyPeriodId: period, start: scenario.from, end: scenario.monthTo }]
      expect(await read()).toEqual(expected)
      const end = days.end
      days.end = shift(scenario.monthTo, 10 * 24).slice(0, 10)
      try { await chain.stageMoveOut(late) } finally { days.end = end }
      expect(await rows('select status,market_end_at>$2::timestamptz later from customer_supply_periods where id=$1', [period, scenario.monthTo])).toEqual([{ status: 'ending', later: true }])
      // Samma månad före och efter beskedet om slutet.
      expect(await read()).toEqual(expected)
    }, 120000)
  })
})

describe('ett historikbehov som inte kan formas', () => {
  const need = { customerId: 'k', meteringPointId: 'm', supplyPeriodId: 'l', start: '2026-11-01T00:00:00Z', end: '2026-11-02T00:00:00Z' }
  const refused = (change: object = {}, message = 'billing_underlay_history_need_period_changed') => ({ code: '22023', message, details: JSON.stringify({ companyId: 'bolag', refused: [{ position: 1, reason: 'billing_underlay_history_need_busy' }], ...change }) })
  const rows = [{ underlayId: null, status: 'needs_review' as const, sourceTable: 'normalized_metering_values' as const, sourceRows: 1, warnings: [] }, historyNeedResult(need, 7), historyNeedResult(need, 0)]

  it('håller kunden när gränsen saknar tidszon', () => {
    const row = historyNeedResult({ ...need, end: '2026-11-02T00:00:00' }, 3)
    expect(row).toMatchObject({ underlayId: null, status: 'needs_review', sourceRows: 3, heldPoint: { meteringPointId: 'm', reason: 'history_need' }, warnings: [expect.stringContaining('billing_underlay_history_need_invalid: ')] })
    expect(row).not.toHaveProperty('historyNeed')
  })

  it('byter bara den nekade raden', () => {
    const next = holdRefusedHistoryNeeds(refused(), 'BOLAG', rows)!
    expect(next[0]).toBe(rows[0])
    expect(next[2]).toBe(rows[2])
    expect(next[1]).toMatchObject({ sourceRows: 7, heldPoint: { meteringPointId: 'm' } })
    expect(next[1]).not.toHaveProperty('historyNeed')
  })

  describe('prövning i delar', () => {
    const intent = { key: 'nyckel-1', companyId: 'bolag', actorUserId: 'a', billingMonth: '2027-04', scope: { customerId: null, meteringPointId: null } }
    const many = Array.from({ length: 70 }, (_, index) => historyNeedResult({ ...need, supplyPeriodId: `l${index}` }, 0))
    const civil = new Set(many.map(row => row.historyNeed!.supplyPeriodId!))
    type Answer = (part: Array<{ historyNeed: { supplyPeriodId: string } }>) => unknown
    const answer = (reply: Answer) => vi.spyOn(supabaseService, 'rpc').mockImplementation(((_: string, args: { p_results: Parameters<Answer>[0] }) => Promise.resolve({ data: null, error: reply(args.p_results) })) as never)
    const refuse = (part: unknown[], reason: string) => refused({ refused: part.map((_, position) => ({ position, reason })) }, reason)
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
    const settle = async <T,>(work: Promise<T>) => { work.catch(() => undefined); await vi.runAllTimersAsync(); return work }

    it('prövar högst 32 åt gången och bara den svenska månadens behov', async () => {
      const rpc = answer(() => null)
      expect(await settle(checkHistoryNeedsInParts(intent, many, civil))).toEqual(many)
      expect(rpc.mock.calls.map(call => (call[1] as { p_results: unknown[] }).p_results.length)).toEqual([32, 32, 6])
      rpc.mockClear()
      await settle(checkHistoryNeedsInParts(intent, many, new Set()))
      expect(rpc).not.toHaveBeenCalled()
    })

    it('slutar även när databasen nekar varje svar', async () => {
      const rpc = answer(part => refuse(part.slice(0, 1), 'billing_underlay_history_need_period_changed'))
      const result = await settle(checkHistoryNeedsInParts(intent, many, civil))
      expect(result.every(row => row.heldPoint && !row.historyNeed)).toBe(true)
      expect(rpc).toHaveBeenCalledTimes(70)
    })

    it('försöker högst fem gånger när databasen är upptagen, och håller sedan kunden', async () => {
      const rpc = answer(part => refuse(part, 'billing_underlay_history_need_busy'))
      const result = await settle(checkHistoryNeedsInParts(intent, many.slice(0, 3), civil))
      expect(rpc).toHaveBeenCalledTimes(5)
      expect(result.every(row => row.heldPoint && !row.historyNeed)).toBe(true)
      let calls = 0
      rpc.mockClear(); answer(part => ++calls < 3 ? refuse(part, 'billing_underlay_history_need_busy') : null)
      expect(await settle(checkHistoryNeedsInParts(intent, many.slice(0, 3), civil))).toEqual(many.slice(0, 3))
      expect(calls).toBe(3)
    })

    it('kastar alla andra fel direkt', async () => {
      const rpc = answer(() => ({ code: '57014', message: 'statement timeout' }))
      await expect(settle(checkHistoryNeedsInParts(intent, many, civil))).rejects.toMatchObject({ code: '57014' })
      expect(rpc).toHaveBeenCalledTimes(1)
    })
  })

  it('låter alla andra fel stå kvar', () => {
    for (const error of [refused({ companyId: 'annat' }), refused({ refused: [] }), refused({ refused: [{ position: 0, reason: 'billing_underlay_history_need_busy' }] }), refused({ refused: [{ position: 9, reason: 'billing_underlay_history_need_busy' }] }),
      refused({ refused: [{ position: 1, reason: 'okänd' }] }), refused({}, 'annat_fel'), { ...refused(), code: '42501' }, { ...refused(), details: null }, { ...refused(), details: 'x' }, null])
      expect(holdRefusedHistoryNeeds(error, 'bolag', rows)).toBeNull()
  })
})
