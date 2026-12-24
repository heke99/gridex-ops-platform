import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { DISCONNECTION_FRESHNESS_TABLES_SQL } from './helpers/disconnectionFreshnessTables'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const port = vi.hoisted(() => ({ db: null as unknown, rpcOverride: null as null | ((name: string, args: Row) => unknown) }))

// Liten PostgREST-ersättare: from().select().eq().is().order().limit().maybeSingle()/update() mot PGlite.
function from(table: string) {
  const filters: Array<[string, string, unknown]> = []
  let mode: 'select' | 'update' | 'insert' = 'select'
  let patch: Row = {}
  let columns = '*'
  let single = false
  let limit: number | null = null
  const run = async () => {
    const db = port.db as PGlite
    const params: unknown[] = []
    const where = filters.map(([col, op, value]) => {
      if (op === 'is') return `${col} IS NULL`
      if (op === 'in') { params.push(value); return `${col} = ANY($${params.length})` }
      if (op === 'gt') { params.push(value); return `${col} > $${params.length}` }
      if (op === 'gte') { params.push(value); return `${col} >= $${params.length}` }
      params.push(value); return `${col} = $${params.length}`
    }).join(' AND ')
    if (mode === 'insert') {
      const keys = Object.keys(patch)
      await db.query(`INSERT INTO public.${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        keys.map((k) => (patch[k] && typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k])))
      return { data: null, error: null }
    }
    if (mode === 'update') {
      const sets = Object.entries(patch).map(([key, value]) => { params.push(value); return `${key} = $${params.length}` }).join(', ')
      await db.query(`UPDATE public.${table} SET ${sets}${where ? ` WHERE ${where}` : ''}`, params)
      return { data: null, error: null }
    }
    const rows = (await db.query<Row>(`SELECT ${columns} FROM public.${table}${where ? ` WHERE ${where}` : ''}${limit ? ` LIMIT ${limit}` : ''}`, params)).rows
    const json = JSON.parse(JSON.stringify(rows)) as Row[]
    return { data: single ? json[0] ?? null : json, error: null }
  }
  const q: Record<string, unknown> = {
    select: (cols: string) => { columns = cols; return q },
    update: (value: Row) => { mode = 'update'; patch = value; return q },
    insert: (value: Row) => { mode = 'insert'; patch = value; return q },
    eq: (col: string, value: unknown) => { filters.push([col, 'eq', value]); return q },
    in: (col: string, value: unknown) => { filters.push([col, 'in', value]); return q },
    gt: (col: string, value: unknown) => { filters.push([col, 'gt', value]); return q },
    gte: (col: string, value: unknown) => { filters.push([col, 'gte', value]); return q },
    is: (col: string) => { filters.push([col, 'is', null]); return q },
    order: () => q,
    limit: (n: number) => { limit = n; return q },
    maybeSingle: () => { single = true; return run() },
    then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
  }
  return q
}

async function rpc(name: string, args: Row) {
  if (port.rpcOverride) { const value = port.rpcOverride(name, args); if (value !== undefined) return value }
  const db = port.db as PGlite
  const keys = Object.keys(args)
  try {
    const r = await db.query<{ result: unknown }>(`SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(',')}) result`,
      keys.map((k) => (args[k] && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k])))
    return { data: r.rows[0].result, error: null }
  } catch (error) {
    return { data: null, error: { code: (error as { code?: string })?.code, message: error instanceof Error ? error.message : String(error) } }
  }
}
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from, rpc } }))
import { closeCustomerLegalRecord, recordCustomerLegalEvent } from '@/lib/customer-legal/records'
const db = () => port.db as PGlite
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), cust = id(6), biz = id(16), custB = id(26), contract = id(9), point = id(8), actor = id(3)

beforeAll(async () => {
  port.db = new PGlite()
  await db().exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE FUNCTION public.gridex_can_read_company(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE TABLE public.platform_table_classification (table_name text PRIMARY KEY, kind text NOT NULL, rationale text NOT NULL, null_company_meaning text, classified_by text);
    CREATE TABLE public.companies (id uuid PRIMARY KEY, archived_at timestamptz);
    CREATE TABLE public.customers (id uuid PRIMARY KEY, company_id uuid NOT NULL, customer_type text DEFAULT 'private', email text, full_name text, company_name text);
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, actor_user_id uuid, entity_type text NOT NULL,
      entity_id text NOT NULL, action text NOT NULL, old_values jsonb, new_values jsonb, metadata jsonb);
    ${DISCONNECTION_FRESHNESS_TABLES_SQL}
    CREATE TABLE public.customer_operation_tasks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, site_id uuid,
      metering_point_id uuid, task_type text NOT NULL, status text NOT NULL DEFAULT 'open', title text NOT NULL DEFAULT 't', description text, due_at timestamptz,
      metadata jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.customer_contracts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid NOT NULL, status text,
      withdrawal_deadline_at timestamptz, actual_start_at timestamptz, contract_type text NOT NULL DEFAULT 'variable_monthly', ends_at timestamptz);
    CREATE TABLE public.customer_operation_jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, customer_id uuid, customer_site_id uuid,
      metering_point_id uuid, job_type text NOT NULL, status text, payload jsonb NOT NULL DEFAULT '{}');
    CREATE TABLE public.normalized_metering_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, metering_point_id uuid, quality_status text);
  `)
  await db().exec(readFileSync('supabase/migrations/20261212510000_customer_legal_records.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212520000_customer_legal_flow_gates.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212530000_customer_legal_signing_notices_grid.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261212540000_grid_agreement_rejection_structured_code.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261216000713_ediel_contract_notice_calendar.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200000_customer_disconnection_reviews.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200100_customer_disconnection_review_rule.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20261222200400_customer_disconnection_assessment.sql', 'utf8'))
  await db().exec(readFileSync('supabase/migrations/20270120280000_customer_disconnection_response_day.sql', 'utf8'))
  await db().query(`INSERT INTO companies VALUES ($1, NULL), ($2, NULL)`, [A, B])
  await db().query(`INSERT INTO customers VALUES ($1,$2,'private'),($3,$2,'business'),($4,$5,'private')`, [cust, A, biz, custB, B])
}, 60_000)
afterAll(async () => { await db().close() })
import { NextRequest } from 'next/server'
import { reviewDisconnection, type ConsumerReview } from '@/lib/customer-legal/disconnection'
import { POST } from '@/app/api/ediel/supply-rescission-sources/[artifactId]/queue/route'
const clients=vi.hoisted(()=>({auth:vi.fn(),queue:vi.fn(),route:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({rpc,auth:{getUser:async()=>({data:{user:{id:actor}},error:null})}})}))
vi.mock('@/lib/admin/apiGuards',()=>({requireAdminApiAccess:clients.auth}))
vi.mock('@/lib/cis/db',()=>({createOutboundRequest:clients.queue}))
vi.mock('@/lib/ediel/core/kernel',()=>({resolveCanonicalOutboundContext:clients.route}))
vi.mock('@/lib/ediel/intent/supplyRescissionGateway',()=>({renderAndQueueSupplyRescission:clients.queue}))
vi.mock('@/lib/ediel/intent/intentEngine',()=>({createEdielMessageIntent:clients.queue}))
  const basis = () => ({ status: 'authorized', version: 1, owner: 'immutable-national-supply-rescission-mandate-v1', companyId: A, actorUserId: actor, mandateId: id(30),
    environment: 'test', periodId: id(4), rulePackId: id(5), customerId: cust, siteId: id(7), pointId: point, contractId: contract, contractHash: 'a'.repeat(64),
    externalPoint: '735123456789012345', identityAgency: '9', gridArea: 'TES', legalActorId: id(10), legalSenderId: '12345', legalReceiverId: '54321',
    balanceResponsibleId: '33333', sourceHash: 'b'.repeat(64), sourceGrammarHash: 'c'.repeat(64), effectiveAt: '2026-10-16T12:30:00Z',
    lineItemReference: 'H' + id(30).replaceAll('-', ''), documentReference: 'H' + id(30).replaceAll('-', ''), customerIdentity: { id: '199001011234', qualifier: 'SE2', agency: '260' } })
const scope = {company:A,customer:cust,contract,point,matter:'D1',municipality:'0180'}
async function held(on:string,missing:string){
  const calls:string[]=[]
  clients.auth.mockResolvedValue({guard:{companyId:A,userId:actor}})
  port.rpcOverride=(name,args)=>{
    calls.push(name)
    if(args.p_company_id!==A||args.p_actor_user_id!==actor)throw Error('wrong scope')
    if(name==='ediel_read_supply_rescission_artifact_v1'&&args.p_artifact_id===id(31)) return {data:{companyId:A,
      artifactId:id(31),status:'authorized',mandateId:id(30),missing:[],sourceHash:'b'.repeat(64),scopeHash:'e'.repeat(64)},error:null}
    if(name==='ediel_read_supply_rescission_mandate_v1'&&args.p_mandate_id===id(30))return {data:{...basis(),effectiveAt:on+'T10:00:00Z'},error:null}
    throw Error('unexpected RPC '+name)
  }
  try{
    const response=await POST(new NextRequest('https://example.invalid/queue',{method:'POST',headers:{'content-type':'application/json'},body:'{}'}),{params:Promise.resolve({artifactId:id(31)})})
    expect(calls).toEqual(['ediel_read_supply_rescission_artifact_v1','ediel_read_supply_rescission_mandate_v1'])
    expect(response.status).toBe(409)
    // C01/C05: without a current dispute review the queue is also held on that basis.
    expect(await response.json()).toEqual({status:'held',missing:[missing,'avbrottsprovning_saknas']})
    expect(clients.route).not.toHaveBeenCalled()
    expect(clients.queue).not.toHaveBeenCalled()
  } finally {port.rpcOverride=null}
}
for(const [year,block,remedy,service] of [['2026','C01','C02','C03'],['2027','C05','C06','C07']] as const){
  const on=year+'-12-10',dem=year+'-11-07',served=year+'-11-08'
  const facts:ConsumerReview={scope,source:'declared source',assessedOn:on,applicableLawReviewed:true,complaint:'none',resolution:'none',
    material:true,requestedOn:year+'-10-01',remedyBy:year+'-11-06',individualPeriodVerified:true,remedied:false,
    seriousHarmRisk:false,firstWarning:true,cause:'other',payment:null}
  const run=(patch:Partial<ConsumerReview>)=>{
    const result=reviewDisconnection(scope,on,{...facts,...patch})
    expect(result).toMatchObject({canDisconnect:false,canSend:false})
    return result
  }
  it(block+' re-evaluates same matter without auto-release, rescission route has no dispute evidence',async()=>{
    const active={complaint:'unanswered',resolution:'pending'} as const
    for(const patch of [{complaintAbuseEstablished:true},{resolutionAbuseEstablished:true}]){
      expect(run({...active,...patch})).toMatchObject({status:'held',reason:block})
    }
    expect(run({scope:{...scope,matter:'other'}})).toMatchObject({status:'held',reason:'basis'})
    expect(run({resolution:'closed',complaint:'answered',assessedOn:year+'-12-09'}).status).toBe('held')
    expect(run({resolution:'closed',complaint:'answered'})).toMatchObject({status:'manual_review',actionRule:block})
    await held(on,'socialnamnd_ej_underrattad')
  })
  it(remedy+' individual correction and warning cannot authorize sending',async()=>{
    for(const patch of [{material:false},{individualPeriodVerified:false},{remedied:true},{firstWarning:false},{seriousHarmRisk:true},{remedyBy:on}]){
      expect(run(patch)).toMatchObject({status:'held',reason:remedy})
    }
    expect(run({})).toMatchObject({status:'manual_review',reason:remedy})
    await held(on,'socialnamnd_ej_underrattad')
  })
  it(service+' links persisted notice to independent service review and keeps actual Z08H queue closed',async()=>{
    const record=await recordCustomerLegalEvent({companyId:A,customerId:cust,contractId:contract,meteringPointId:point,occurredOn:dem,
      kind:'social_services_notice',actorUserId:actor,details:{municipalityCode:'0180',paymentDemandReference:'D1',paymentDemandSentOn:dem,
      protectedCustomer:false,chosenMeasure:'avbrott'}})
    const saved=(await db().query<{details:Record<string,string>,legal_basis:string,day:string}>('select details,legal_basis,occurred_on::text AS "day" from customer_legal_records where company_id=$1 and id=$2 and contract_id=$3 and metering_point_id=$4',[A,record,contract,point])).rows[0]
    expect(saved.legal_basis).toBe(year === '2026' ? 'ellagen (1997:857) 11 kap. 3 §' : 'SFS 2026:1281 16 kap. 3 §')
    const payment:NonNullable<ConsumerReview['payment']>={demand:'D1',noticeFor:saved.details.paymentDemandReference,servedDemand:'D1',
      notice:{municipalityCode:saved.details.municipalityCode,paymentDemandSentOn:saved.details.paymentDemandSentOn,notifiedOn:saved.day,
        protectedCustomer:false,chosenMeasure:'avbrott'},simultaneousDispatchVerified:true,servedOn:served,alternativesInTime:true,
      warning:true,unpaid:true,disputed:false,lastDayRule:'unchanged',municipalResponse:'no_undertaking',municipalResponseOn:served}
    expect(run({cause:'payment',payment})).toMatchObject({status:'manual_review',servedRule:service,deadline:year+'-11-29'})
    for(const patch of [{servedOn:facts.remedyBy},{warning:false},{alternativesInTime:false},{unpaid:false},{disputed:true},
      {municipalResponse:'written_undertaking'},{municipalResponse:'unknown'}] as const){
      expect(run({cause:'payment',payment:{...payment,...patch}}).status).toBe('held')
    }
    await held(on,'betalningsuppmaning_ej_styrkt')
    await db().query('UPDATE customer_legal_records SET closed_at=now() WHERE id=$1',[record])
  })
  it(block + '/' + service + ' rechecks changed notice evidence for the same Z08H artifact without releasing it', async () => {
    // The legal record identity includes occurred_on, even for an already closed notice.
    const sentOn = year + '-11-08'
    const servedOn = year + '-11-09'
    const notices: string[] = []
    const save = async (reference: string, dispatchOn: string) => {
      const record = await recordCustomerLegalEvent({
        companyId: A, customerId: cust, contractId: contract, meteringPointId: point,
        kind: 'social_services_notice', actorUserId: actor, occurredOn: dispatchOn,
        details: { municipalityCode: scope.municipality, paymentDemandReference: reference,
          paymentDemandSentOn: dispatchOn, protectedCustomer: false, chosenMeasure: 'avbrott' },
      })
      notices.push(record)
      return record
    }
    const close = async (record: string) => {
      expect(await closeCustomerLegalRecord({ companyId: A, recordId: record, actorUserId: actor })).toBe(true)
    }
    try {
      const original = await save(scope.matter, sentOn)
      // Independent triage does not authorize dispatch or supply missing mandate evidence.
      const payment: NonNullable<ConsumerReview['payment']> = {
        demand: scope.matter, noticeFor: scope.matter, servedDemand: scope.matter,
        notice: { municipalityCode: scope.municipality, paymentDemandSentOn: sentOn, notifiedOn: sentOn,
          protectedCustomer: false, chosenMeasure: 'avbrott' },
        simultaneousDispatchVerified: true, servedOn, alternativesInTime: true,
        warning: true, unpaid: true, disputed: false, lastDayRule: 'unchanged', municipalResponse: 'no_undertaking', municipalResponseOn: servedOn,
      }
      const review = { cause: 'payment', payment, complaint: 'unanswered', resolution: 'pending',
        complaintAbuseEstablished: true, resolutionAbuseEstablished: true } as const
      expect(run(review)).toMatchObject({ status: 'manual_review', actionRule: block, servedRule: service })
      await held(on, 'betalningsuppmaning_ej_styrkt')
      // The matter stays D1. Answering the complaint does not resolve a pending dispute.
      const recheck = (assessedOn: string, patch: Partial<ConsumerReview> = {}) => {
        const outcome = reviewDisconnection(scope, assessedOn, {
          ...facts, assessedOn, cause: 'payment', payment, complaint: 'answered', resolution: 'closed', ...patch,
        })
        expect(outcome).toMatchObject({ canDisconnect: false, canSend: false, actionRule: block })
        return outcome
      }
      const lastDay = year + '-11-30'
      const nextDay = year + '-12-01'
      expect(recheck(lastDay)).toMatchObject({ status: 'held', reason: service, deadline: lastDay })
      expect(recheck(nextDay)).toMatchObject({ status: 'manual_review', servedRule: service, deadline: lastDay })
      expect(recheck(nextDay, { resolution: 'pending' })).toMatchObject({ status: 'held', reason: block })
      expect(recheck(nextDay, { complaint: 'unanswered' })).toMatchObject({ status: 'held', reason: block })
      expect(recheck(nextDay, { payment: { ...payment, unpaid: false } })).toMatchObject({ status: 'held', reason: service })
      // The route still lacks independent proof, even when the separate assessment permits manual review.
      await held(nextDay, 'betalningsuppmaning_ej_styrkt')
      const unrelated = await save('D2', year + '-11-10')
      const other = await db().query<{ reference: string }>(
        `SELECT details->>'paymentDemandReference' AS reference FROM customer_legal_records
           WHERE company_id=$1 AND customer_id=$2 AND contract_id=$3 AND metering_point_id=$4 AND id=$5 AND closed_at IS NULL`,
        [A, cust, contract, point, unrelated],
      )
      expect(other.rows).toEqual([{ reference: 'D2' }])
      const otherDemand = other.rows[0].reference
      expect(recheck(nextDay, { payment: { ...payment, servedDemand: otherDemand } }))
        .toMatchObject({ status: 'held', reason: 'service' })
      expect(recheck(nextDay, { payment: { ...payment, noticeFor: otherDemand } }))
        .toMatchObject({ status: 'held', reason: year === '2026' ? 'C04' : 'C08' })
      await held(nextDay, 'flera_oppna_underrattelser')
      expect(run({ ...review, resolutionAbuseEstablished: false })).toMatchObject({ status: 'held', reason: block })
      await held(on, 'flera_oppna_underrattelser')
      await close(unrelated)
      expect(run({ ...review, payment: { ...payment, disputed: true } })).toMatchObject({ status: 'held', reason: service })
      await held(on, 'betalningsuppmaning_ej_styrkt')
      await close(original)
      await held(on, 'socialnamnd_ej_underrattad')
    } finally {
      for (const record of notices) {
        await db().query('UPDATE customer_legal_records SET closed_at=now() WHERE company_id=$1 AND id=$2 AND closed_at IS NULL', [A, record])
      }
    }
  })
}
