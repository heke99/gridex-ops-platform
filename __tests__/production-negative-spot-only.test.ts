// r4456: PB.06, PF.07, PF.12, NY.64
import { expect, it, vi } from 'vitest'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { calculateStatement, type StatementBasis } from '@/lib/production/compensationMonth'
import { productionPriceModelSchema, priceModelFromForm } from '@/lib/production/priceModel'
import { productionInvoiceSection } from '@/lib/production/invoiceSection'
import { workedExample } from '@/lib/production/workedExample'
import { productionPriceText } from '@/lib/pricing/contractPricingVersioning'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
const model = {
  kind: 'quarter_hour', name: 'Kvart', adjustmentOrePerKwh: '-2', monthlyFeeSekExVat: '0',
  accountingApproval: 'Ekonomi', sharedUnusedCompensated: false, negativePrice: 'pay_negative_spot_only',
} as const

function basis(prices: number[], accepted?: boolean, policy: string = model.negativePrice): StatementBasis {
  const at = (n: number) => new Date(Date.parse('2026-10-31T23:00:00Z') + n * 900000).toISOString()
  const day = '2026-11-01'
  return {
    companyId: 'company', customerId: 'customer', supplyPeriodId: 'supply', meteringPointId: 'point', periodMonth: '2026-11',
    firstDay: day, lastDay: day, priceArea: 'SE3', contractId: null, contractSnapshotId: null,
    contractProduction: null, cancelled: false, isAgent: false, confirmedFeeVatPercent: null, exemptionWarningDistanceSek: null,
    mandates: [],
    models: [{ id: 'm', validFrom: day, sequence: 1, selfBillingTerms: null,
      ...(accepted === undefined ? {} : { spotPaymentAccepted: accepted }), model: { ...model, negativePrice: policy } }],
    vatStatuses: [{ id: 'vat', status: 'exempt', sequence: 1, validFrom: day, vatNumber: null, decisionDate: null,
      registeredForOtherBusiness: false, decisionRef: null, statedBy: 'Kunden', statedAt: day, createdAt: at(0) }],
    intervals: Array.from({ length: 96 }, (_, i) => ({ id: String(i), sourceMessageId: 'source', start: at(i), end: at(i+1),
      kwh: i < prices.length ? '1' : '0', qualityStatus: null, qualityEstablished: true, qualified: true, billingStatus: 'billable', billingGateStatus: 'eligible' })),
    spotPrices: Array.from({ length: 96 }, (_, i) => ({ id: String(i), start: at(i), source: 'prov', orePerKwh: String(prices[i] ?? 0) })),
  }
}
function invoice(price: number, accepted?: boolean) {
  return workedExample({ ...model, kwh: '1', priceOrePerKwh: String(price), feeVatPercent: '25', taxable: false, electricitySek: '100',
    invoiceHeading: null, mode: 'deduct', surplus: 'next_invoice', spotPaymentAccepted: accepted })?.summary
}

it.each([[50, 48], [2, 0], [1, 0], [0, 0], [-10, -10]])('spot %i öre ger %i öre för 1 kWh efter aktivt val', (spot, ore) => {
  for (const accepted of [true, false, undefined]) {
    const expected = accepted ? ore : Math.max(0, ore)
    const result = calculateStatement(basis([spot], accepted))
    expect(result).toMatchObject({ amountSekExVat: expected / 100, amountSekIncVat: expected / 100,
      fees: [], feesSekIncVat: 0, invoiceable: true, holds: [] })
    expect(result.lines[0]).toMatchObject({ kwh: '1', averageOrePerKwh: String(expected) })
    const summary = invoice(spot, accepted)
    expect(summary?.amountToPay).toBe((10000 - expected) / 100)
    expect(JSON.stringify(summary?.parts)).not.toContain('justering med')
  }
})

it('räknar per kvart före avrundning, skiljer momsen och saknar månadsavgift', () => {
  const input = basis([50, 2, 1, 0, -10], true)
  input.vatStatuses[0].status = 'taxable'
  expect(calculateStatement(input)).toMatchObject({ amountSekExVat: 0.38, amountSekIncVat: 0.48, fees: [], holds: [] })
  expect(calculateStatement(basis([-0.5, 0.5, 1.99, -0.5], true)).amountSekExVat).toBe(-0.01)
})

it('tolkar bara ett uttryckligt sant värde, bevarar båda äldre prisbesluten och stoppar egna produktionsavtal med den nya modellen', () => {
  const untrusted = basis([-10], true)
  Object.assign(untrusted.models[0], { spotPaymentAccepted: 'true' })
  expect(calculateStatement(untrusted).amountSekExVat).toBe(0)
  expect(calculateStatement(basis([-10], false, 'pay_negative')).amountSekExVat).toBe(-0.12)
  expect(calculateStatement(basis([1], false, 'pay_negative')).amountSekExVat).toBe(-0.01)
  expect(calculateStatement(basis([-10], true, 'floor_zero')).amountSekExVat).toBe(0)
  expect(calculateStatement({ ...basis([-10], true), contractId: 'id', contractSnapshotId: 'id',
    contractProduction: { enabled: true, price_model: model } }).invoiceable).toBe(false)
})

it('väljer endast mottagningsvillkor med godkänd ekonomi, kvart, 2 öre avdrag och utan avgift', () => {
  const base = productionPriceModelSchema.parse(model)
  expect(productionPriceText(base)).toContain('utan avdrag')
  for (const override of [{ accountingApproval: undefined }, { adjustmentOrePerKwh: '-3' }, { monthlyFeeSekExVat: '1', monthlyFeePartialMonth: 'full' },
    { kind: 'fixed', fixedOrePerKwh: '5' }, { spotPaymentAccepted: true }]) {
    expect(productionPriceModelSchema.safeParse({ ...model, ...override }).success).toBe(false)
  }
  const form = new FormData()
  for (const [k,v] of Object.entries({ kind: 'receipt_terms', price_kind: 'quarter_hour', price_monthly_fee: '0', price_name: model.name,
    price_adjustment_direction: 'deduction', price_adjustment: '2', price_negative: model.negativePrice, price_approval: model.accountingApproval })) form.set(k,v)
  expect(priceModelFromForm(form).model).toEqual(model)
  form.set('kind','production_contract')
  expect(priceModelFromForm(form).model).toBeNull()
})

it('binder betalning till samma bolag, kund, uttagsperiod, fält 319 och signerad villkorsversion', async () => {
  const db = await createFullCanonicalDatabase()
  const key = (n: number) => `43100000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const [company, customer, site, point, demand, supply, retail, contract, version] = Array.from({ length: 9 }, (_, i) => key(i + 1))
  try {
    for (const migration of ['20270120679189_signed_contract_source_check',
      '20270120679192_production_receipt_terms_evidence', '20270120679193_production_negative_spot_proof']) {
      await applyForwardMigration(db, migration)
    }
    await db.exec(`
      set session_replication_role=replica;
      insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where t.tgname='e035_process_after_write' on conflict do nothing;
      insert into public.companies(id,name,legal_name) values ('${company}','Prov','Prov');
      insert into public.customers(id,company_id,customer_type) values ('${customer}','${company}','private');
      insert into public.customer_sites(id,company_id,customer_id) values ('${site}','${company}','${customer}');
      insert into public.metering_points(id,company_id,customer_id,site_id,metering_point_id,product_direction,
        price_area_code,consumption_point_reference,consumption_metering_point_id) values
        ('${demand}','${company}','${customer}','${site}','735999000000000101','consumption','SE3',null,null),
        ('${point}','${company}','${customer}','${site}','735999000000000201','production','SE3','735999000000000101','${demand}');
      insert into gridex_production_settings.term_versions(id,company_id,kind,valid_from,created_at,price_model,terms_text,created_by)
        values ('${version}','${company}','receipt_terms','2026-01-01','2026-01-01','${JSON.stringify(model)}','Kundens val','${key(101)}');
      insert into public.customer_contracts(id,company_id,customer_id,site_id,metering_point_id,created_at,starts_at,status,signed_at)
        values ('${contract}','${company}','${customer}','${site}','${demand}','2026-06-01','2026-06-03','signed','2026-06-02');
      insert into public.customer_supply_periods(id,company_id,customer_id,metering_point_id,start_date,end_date,source_process,customer_contract_id)
        values ('${supply}','${company}','${customer}','${point}','2026-11-01','2026-11-01','production_receipt_obligation',null),
          ('${retail}','${company}','${customer}','${demand}','2026-06-03',null,'supplier_switch','${contract}');
      set session_replication_role=origin;`)
    const hasConsent = async () => (await db.query<{yes: boolean}>(`
      select b#>'{models,-1,spotPaymentAccepted}'='true'::jsonb as yes
      from gridex_production_settings.compensation_inputs_v1($1,'2026-11',$2) b`, [company, supply])).rows[0].yes
    const sign = async (choice: boolean) => {
      await db.exec(`set session_replication_role=replica;
        with evidence as (
          select jsonb_build_object('schema','gridex_online_contract_signature_v2','company_id',ct.company_id,
            'customer_id',ct.customer_id,'contract_id',ct.id) || gridex_production_settings.bind_order_v1(ct,
              jsonb_build_object('payment_obligation',jsonb_build_object('accepted',true,'version','payment_obligation_v1'),
                'production_receipt_terms',jsonb_build_object('id','${version}','sha256',
                  gridex_production_settings.order_terms_v1(ct.company_id,ct.created_at)#>>'{production_receipt_terms,sha256}',
                  'accepted',${choice})),ct.signed_at) as doc from public.customer_contracts ct where ct.id='${contract}'
        )
        update public.customer_contracts set signature_snapshot=doc,signature_snapshot_sha256=encode(sha256(convert_to(doc::text,'UTF8')),'hex')
          from evidence where id='${contract}';set session_replication_role=origin;`)
    }
    // Feed the real tariff and proof from SQL into a synthetic metering day.
    // No invoice is created or sent.
    const checkBill = async (consent: boolean) => {
      expect(await hasConsent()).toBe(consent)
      const models = (await db.query<{models: StatementBasis['models']}>(`
        select b->'models' models from gridex_production_settings.compensation_inputs_v1($1,'2026-11',$2) b`,
        [company,supply])).rows[0].models
      const data = { ...basis([-10]), models, companyId: company, customerId: customer, meteringPointId: point, supplyPeriodId: supply }
      const result = calculateStatement(data)
      const bill = productionInvoiceSection(data,[{ ...data, id: 'statement', invoiceable: result.invoiceable, result }],'10000')
      expect(bill).toMatchObject({ amountToPayOre: consent ? '10010' : '10000', feeOre: '0' })
    }
    await checkBill(false)
    await sign(false)
    await checkBill(false)
    await sign(true)
    await checkBill(true)
    for (const change of [
      `update public.metering_points set consumption_point_reference='735999000000000301' where id='${point}'`,
      `update public.customer_supply_periods set company_id='${key(77)}' where id='${retail}'`,
      `update public.customer_supply_periods set customer_id='${key(78)}' where id='${retail}'`,
      `update public.customer_supply_periods set contract_id='${key(79)}' where id='${retail}'`,
      `update public.customer_supply_periods set end_date='2026-10-31' where id='${retail}'`,
      `update public.customer_contracts set signature_snapshot_sha256=repeat('0',64) where id='${contract}'`,
      `insert into public.customer_supply_periods(company_id,customer_id,metering_point_id,start_date,contract_id)
        values ('${company}','${customer}','${demand}','2026-11-01','${contract}')`,
      `insert into gridex_production_settings.term_versions(company_id,kind,valid_from,created_at,price_model,terms_text,created_by)
        values ('${company}','receipt_terms','2026-08-01','2026-08-01','${JSON.stringify(model)}','Nytt val','${key(101)}')`,
    ]) {
      await db.exec(`begin;set local session_replication_role=replica;${change};set local session_replication_role=origin`)
      try { expect(await hasConsent(),change.slice(0,70)).toBe(false) } finally { await db.exec('rollback') }
    }
    const valid = async (b: StatementBasis, result: ReturnType<typeof calculateStatement>) =>
      (await db.query<{ok: boolean}>('select gridex_production_settings.receipt_spot_lines_valid_v1($1::jsonb,$2::jsonb) as ok',
        [JSON.stringify(b),JSON.stringify(result)])).rows[0].ok
    for (const spot of [50, 2, 1, 0, -10]) for (const accepted of [true,false]) {
      const b = basis([spot],accepted), calculated = calculateStatement(b)
      expect(await valid(b,calculated)).toBe(true)
      calculated.lines[0].amountSekExVat -= 0.02
      expect(await valid(b,calculated)).toBe(false)
    }
    expect(await valid(basis([-10],false),calculateStatement(basis([-10],true)))).toBe(false)
    expect((await db.query<{wired: boolean}>(`select prosrc like '%receipt_spot_lines_valid_v1(actual,p_result)%' wired
      from pg_proc where oid='public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure`)).rows[0].wired).toBe(true)
  } finally { await db.close() }
}, 180000)
