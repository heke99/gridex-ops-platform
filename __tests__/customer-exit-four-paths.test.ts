// 70. Lokala besked efter förkontroll. Skilj på en faktisk slutdag och en begäran.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, it, vi } from 'vitest'
import { clipMeteringRowToSegment, segmentBounds } from '@/lib/billing/underlayIntervals'
import { buildPortalSiteSupplyStatuses } from '@/lib/customer-portal/status'
import { estateRecipient, finalInvoiceDueDate, reviewFinalInvoiceReceipt } from '@/lib/customer-legal/obligations'
import { finalInvoiceDeadline } from '@/lib/admin/supplyEndTaskReview'
import { customerWithdrawalNextAction } from '@/lib/customer-cases/customerCancellationNotice'
import { caseTitle, caseNextStep, type CaseRowFacts } from '@/lib/cases/casePresentation'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'
import { apply, db, end, parties, query, seed, setupMoveOut, start } from './helpers/z05lkMoveOut'

vi.mock('server-only', () => ({}))
setupMoveOut([
  '20270120250000_z05lk_independent_end',
  '20270120250001_z05lk_ack_scope',
  '20270120250002_z05lk_effect_scope',
  '20270120541700_ediel_held_ending_review',
  '20270120679283_portal_withdrawal_hold',
  '20270120679299_withdrawal_stops_switch',
])

type Party = (typeof parties)[number]
type Supply = Awaited<ReturnType<typeof start>>
const forPoint = (party: Party, meter: string) => [party.company, party.customer, meter]

beforeAll(async () => {
  // Schemaexporten saknar den privata funktion som avtalskontrollen kör först.
  const snapshot = readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8')
  await db.exec(snapshot.match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  await db.exec(`grant usage on schema auth,public,extensions to authenticated, service_role;
    set session_replication_role=replica;
    insert into auth.sessions(id,user_id) select id,id from auth.users;
    update company_memberships set membership_role='owner',role_key='company_owner';
    set session_replication_role=origin`)
})

// Samma läsning och rubrik som kundkortets flik Ärenden, med bolagets egen inloggning.
async function staffCases(p: Party) {
  type Item = CaseRowFacts & { id: string; company_id: string; customer_id: string }
  await db.exec('begin; set local row_security=on; set local role authenticated')
  try {
    await query("select set_config('request.jwt.claims',$1,true)", [
      JSON.stringify({
        role: 'authenticated',
        sub: p.actor,
        aud: 'authenticated',
        aal: 'aal2',
        session_id: p.actor,
      }),
    ])
    const read = async (company: string) =>
      (
        await query<{ result: { rows: Item[] } | null }>(
          `select gridex_case_overview_v1($1,$2,
      array['customer_cases','customer_operation_tasks'],'{"tab":"atgard","part":"oppna","finalInvoiceWarnDays":7}',
      '[]',20,0) result`,
          [company, p.customer],
        )
      )[0].result
    expect(await read(parties.find((f) => f.company !== p.company)!.company)).toBeNull()
    const result = await read(p.company)
    expect(result).not.toBeNull()
    for (const row of result!.rows) expect(row).toMatchObject({ company_id: p.company, customer_id: p.customer })
    return result!.rows
  } finally {
    await db.exec('rollback')
  }
}

async function card(p: Party, s: Supply) {
  const [{ period, site }] = await query<{ period: Record<string, string>; site: string }>(
    `
    select to_jsonb(sp) period, m.site_id site from customer_supply_periods sp
    join metering_points m on (m.company_id,m.customer_id,m.id)=(sp.company_id,sp.customer_id,sp.metering_point_id)
    where sp.company_id=$1 and sp.customer_id=$2 and sp.metering_point_id=$3`,
    forPoint(p, s.meter),
  )
  const status = buildPortalSiteSupplyStatuses({
    companyId: p.company,
    customerIds: [p.customer],
    today: '2026-12-01',
    sites: [{ id: site, customer_id: p.customer, company_id: p.company }],
    meteringPoints: [{ id: s.meter, site_id: site }],
    switchRequests: [],
    supplyPeriods: [period],
  })
  return { period, status }
}

async function openEnds(p: Party, meter: string) {
  return query<{ day: string; due: string; due_at: Date; status: string }>(
    `
    select t.metadata->>'supply_end_date' as day,r.due_by::text due,t.due_at,t.status
    from customer_operation_tasks t join customer_legal_records r
      on (r.company_id,r.customer_id,r.metering_point_id)=(t.company_id,t.customer_id,t.metering_point_id)
    where t.company_id=$1 and t.customer_id=$2 and t.metering_point_id=$3
      and t.task_type='final_invoice_pending' and r.kind='final_invoice_watch' and r.closed_at is null`,
    forPoint(p, meter),
  )
}

async function confirmed(p: Party, s: Supply, reason: 'Z22' | 'Z23') {
  const source = await end(p, [{ point: s.point, end: '202611160000' }], '54321', reason)
  const result = await apply(p, source)
  expect(result).toMatchObject({ applied: true, idempotent: false })
  expect(await apply(p, source)).toMatchObject({ applied: true, idempotent: true })
  await db.exec('set role service_role')
  try {
    const followup = async () =>
      (
        await query<{ r: { caseId: string; status: string } }>('select ediel_project_supply_end_followup_v1($1,$2,$3) r', [
          p.company,
          result.effectReceiptIds![0],
          p.actor,
        ])
      )[0].r
    const first = await followup()
    expect(first).toMatchObject({ status: 'created', caseId: expect.any(String) })
    expect(await followup()).toMatchObject({ status: 'existing', caseId: first.caseId })
  } finally {
    await db.exec('reset role')
  }
  expect(
    await query(
      `select company_id,customer_id,metering_point_id,reason_category from customer_cases
      where source_ediel_message_id=$1`,
      [source],
    ),
  ).toEqual([
    {
      company_id: p.company,
      customer_id: p.customer,
      metering_point_id: s.meter,
      reason_category: 'final_metering_and_billing',
    },
  ])
  const { period, status } = await card(p, s)
  expect(period).toMatchObject({ id: s.period, status: 'ended', source_end_message_id: source, end_date: '2026-11-16' })
  expect(status).toMatchObject([{ state: 'ended', label: 'Din elhandel har avslutats' }])
  // Den sista kvarten räknas en gång. Första kvarten hos nästa kund eller leverantör får inte räknas.
  const at = (index: number) => new Date(Date.parse('2026-11-15T23:00Z') + index * 900000).toISOString()
  const bounds = segmentBounds(period, at(-1), at(1), { start: at(-1), end: at(1) })
  expect(bounds.missingMarketEnd).toBe(false)
  const clip = (i: number) =>
    clipMeteringRowToSegment(
      {
        period_start: at(i),
        period_end: at(i + 1),
        quantity_kwh: '2.25',
        unit: 'kWh',
      },
      bounds.start,
      bounds.end,
    )
  expect(clip(-1)).toMatchObject({ quantity_kwh: '2.25', metadata: { partial_source_interval: false } })
  expect(clip(0)).toBeNull()
  const work = (await staffCases(p)).filter((row) => row.kind === 'final_invoice_pending')
  expect(work).toHaveLength(1)
  expect(caseTitle(work[0])).toContain('Slutfaktura')
  expect(caseNextStep(work[0])).toEqual({ who: 'Handläggare', step: 'Kontrollera underlaget och lämna slutfakturan.' })
  const watches = await openEnds(p, s.meter)
  expect(watches).toMatchObject([{ day: '2026-11-16', status: 'open', due: '2026-12-28' }])
  const [watch] = watches
  expect(watch.due).toBe(finalInvoiceDueDate(watch.day))
  expect(finalInvoiceDeadline(watch.due_at.toISOString(), new Date('2026-12-28T22:59Z'))).toMatchObject({
    urgent: true,
    text: 'Slutfakturan ska lämnas senast 2026-12-28.',
  })
  const pending = {
    scope: {
      company: p.company,
      customer: p.customer,
      contract: randomUUID(),
      invoice: randomUUID(),
      meteringPoint: s.meter,
    },
    endedOn: watch.day,
    today: watch.due,
    issuedOn: null,
    sentOn: null,
    receipt: null,
    ekApplicable: true,
  }
  expect(reviewFinalInvoiceReceipt({ ...pending, readings: 'unverified' })).toMatchObject({
    needsReadingReview: true,
    issueStatus: 'pending',
  })
  expect(reviewFinalInvoiceReceipt({ ...pending, readings: 'collected' })).toMatchObject({
    needsReadingReview: false,
    receiptStatus: 'pending',
  })
}

it.each([
  { name: 'flytt', p: parties[0], reason: 'Z23' as const },
  { name: 'leverantörsbyte', p: parties[1], reason: 'Z22' as const },
])(
  '$name mitt i november avgränsar mätvärden, ärende och slutfakturabevakning',
  async ({ p, reason }) => {
    const s = await start(p, '735999900001000070')
    expect((await card(p, s)).status).toMatchObject([{ state: 'started' }])
    await confirmed(p, s, reason)
  },
  60000,
)

it('dödsbo kräver företrädare och beslut, ingen slutfaktura förrän nätägaren bekräftar slutet', async () => {
  const p = parties[2],
    s = await start(p, '735999900001000071')
  const details = { estateKind: 'dodsbo', representativeRole: 'dodsbodelagare', representativeVerified: false } as const
  const [{ id }] = await query<{ id: string }>(`select gridex_record_customer_legal_event_v1($1,'estate_case',$2,$3) id`, [
    p.company,
    { customerId: p.customer, meteringPointId: s.meter, occurredOn: '2026-11-10', legalBasis: 'Prov', details },
    p.actor,
  ])
  expect(estateRecipient({ ...details, kind: details.estateKind, contractDecision: null })).toMatchObject({
    recipient: 'dodsbo',
    mayCreateContractForSurvivor: false,
    nextAction: 'verifiera_behorig_foretradare',
  })
  await expect(
    query('insert into customer_contracts(company_id,customer_id) values($1,$2)', [p.company, p.customer]),
  ).rejects.toThrow('customer_estate_contract_blocked')
  expect(
    await query(
      `update customer_legal_records set details=details||'{"representativeVerified":true,"contractDecision":"sags_upp"}'
    where company_id=$1 and customer_id=$2 and id=$3 returning id`,
      [p.company, p.customer, id],
    ),
  ).toEqual([{ id }])
  expect((await card(p, s)).status).toMatchObject([{ state: 'started' }])
  expect(await openEnds(p, s.meter)).toEqual([])
  await confirmed(p, s, 'Z23')
}, 60000)

it('ånger före start stoppar det valda bytet utan slutmätning eller slutfaktura', async () => {
  const p = parties[0]
  const [site, meter, contract, request] = Array.from({ length: 4 }, () => randomUUID())
  await seed("insert into customer_sites(id,company_id,customer_id,site_name) values($1,$2,$3,'Prov')", [
    site,
    p.company,
    p.customer,
  ])
  await seed(
    `insert into metering_points(id,company_id,customer_id,site_id,customer_site_id,metering_point_id)
    values($1,$2,$3,$4,$4,$1::uuid::text)`,
    [meter, p.company, p.customer, site],
  )
  await seed(
    `insert into customer_contracts(id,company_id,customer_id,site_id,metering_point_id,contract_name,status,signed_at)
    values($1,$2,$3,$4,$5,'Provavtal','signed',now())`,
    [contract, p.company, p.customer, site, meter],
  )
  await seed(
    `insert into supplier_switch_requests(id,company_id,customer_id,site_id,metering_point_id,contract_id,customer_contract_id,
    status,incoming_supplier_name,requested_start_date) values($1,$2,$3,$4,$5,$6,$6,'queued','Prov',current_date+40)`,
    [request, p.company, p.customer, site, meter, contract],
  )
  const [work] = await query<CustomerCaseRow>(
    `insert into customer_cases(company_id,customer_id,customer_contract_id,site_id,
      metering_point_id,case_type,status,title,source,metadata,withdrawal_possible,billing_blocked)
    values($1,$2,$3,$4,$5,'withdrawal','billing_blocked','Ånger registrerad','customer_card_contract_withdrawal_v1',
      '{"receivedChannel":"phone"}',true,true) returning *`,
    [p.company, p.customer, contract, site, meter],
  )
  expect(work).toMatchObject({
    withdrawal_scenario: 'before_prodat_sent',
    switch_can_be_stopped: true,
    metadata: { switchStop: { stopped: 1 } },
  })
  expect(customerWithdrawalNextAction(work)).toContain('stoppat leverantörsbytet')
  const visible = (await staffCases(p)).filter((row) => row.id === work.id)
  expect(visible).toMatchObject([{ type: 'anger', status: 'billing_blocked' }])
  expect(caseTitle(visible[0])).toContain('Ånger')
  expect(
    await query('select status from supplier_switch_requests where company_id=$1 and customer_id=$2 and id=$3', [
      p.company,
      p.customer,
      request,
    ]),
  ).toEqual([{ status: 'cancelled_before_start' }])
  expect(
    await query('select id from customer_invoices where company_id=$1 and customer_id=$2 and customer_contract_id=$3', [
      p.company,
      p.customer,
      contract,
    ]),
  ).toEqual([])
  for (const table of ['customer_supply_periods', 'customer_operation_tasks', 'metering_values']) {
    expect(
      await query(
        `select id from ${table} where company_id=$1 and customer_id=$2 and metering_point_id=$3`,
        forPoint(p, meter),
      ),
      table,
    ).toEqual([])
  }
}, 60000)
