import { expect, it } from 'vitest'
import { normalizeContractPricing, type ContractPricingInput } from '@/lib/pricing/contractPricingVersioning'
import { buildCanonicalContractPricingCommand } from '@/lib/pricing/canonicalInvoiceFee'

const offer: ContractPricingInput = {
  name: 'Inmatning',
  contractType: 'variable_quarterly',
  customerType: 'private',
  priceAreas: 'SE3',
  productionEnabled: true,
  productionVatRate: '0',
  productionSettlementMode: 'self_billing',
}
const quarter = {
  name: 'Kvart',
  kind: 'quarter_hour',
  adjustmentOrePerKwh: '-2.5',
  monthlyFeeSekExVat: '10',
  monthlyFeePartialMonth: 'per_day',
  negativePrice: 'floor_zero',
  sharedUnusedCompensated: false,
}
const companyId = '00000000-0000-4000-8000-000000000001'
const terms = (model: unknown) => ({ companyId, model })

it('preserves fees, deductions and negative-price terms through canonicalisation without adding a fixed price', () => {
  const source = { ...quarter }
  const normalized = normalizeContractPricing({ ...offer, companyId, productionTerms: terms(source) })
  source.adjustmentOrePerKwh = '25'
  const saved = buildCanonicalContractPricingCommand({
    pricingModel: normalized.pricingModel,
    pricingSnapshot: normalized.snapshot,
    invoiceFeeSek: null,
  })
  expect(JSON.parse(JSON.stringify(saved))).toMatchObject({
    pricing_snapshot: {
      production: {
        price_model: quarter,
        compensation_ore_per_kwh: null,
        compensation_sek_per_kwh: null,
        settlement_mode: 'self_billing',
        deduction_ore_per_kwh: 2.5,
        resolution: 'quarterly',
      },
    },
  })
  expect(normalized.publicPriceText).toContain('kvartspris')
  expect(normalized.publicPriceText).toContain('Moms på ersättningen 0%')
  expect(normalized.publicPriceText).toContain('2,5')
  expect(normalized.publicPriceText).toContain('10')
})
it('uses the established fixed price without changing the amount', () => {
  const p = normalizeContractPricing({ ...offer, productionCompensationOrePerKwh: '72,5' }).snapshot.production
  expect(p.price_model).toMatchObject({
    kind: 'fixed',
    fixedOrePerKwh: '72.5',
    adjustmentOrePerKwh: '0',
    monthlyFeeSekExVat: '0',
  })
  expect(p.compensation_ore_per_kwh).toBe(72.5)
})
it('rejects another company, an incomplete model, missing approval and competing prices', () => {
  expect(() =>
    normalizeContractPricing({ ...offer, companyId: 'other', productionTerms: terms(quarter) }),
  ).toThrow(/bolag/)
  for (const model of [
    { ...quarter, monthlyFeePartialMonth: undefined },
    { ...quarter, negativePrice: 'pay_negative' },
  ]) {
    expect(() => normalizeContractPricing({ ...offer, companyId, productionTerms: terms(model) })).toThrow(
      /prismodell/i,
    )
  }
  expect(() =>
    normalizeContractPricing({
      ...offer,
      productionCompensationOrePerKwh: '12',
      companyId,
      productionTerms: terms(quarter),
    }),
  ).toThrow(/fast/i)
})
it('preserves the consumption snapshot when production is disabled', () => {
  const ordinary = { ...offer, productionEnabled: false }
  expect(normalizeContractPricing({ ...ordinary, companyId, productionTerms: terms(quarter) })).toEqual(
    normalizeContractPricing(ordinary),
  )
})

it('binds the selected terms and their hash to the right company during signature preparation', async () => {
  const { createNewBusinessDatabase, CLIENT_A, CLIENT_B, REGISTRAR, seed } =
    await import('./helpers/newBusinessGateDatabase')
  const { prepareSigning, seedSignable } = await import('./helpers/signableContractFixture')
  const db = await createNewBusinessDatabase()
  try {
    await prepareSigning(db)
    const t = await seedSignable(db, 4000, CLIENT_A, { status: 'draft' })
    const selected = normalizeContractPricing({
      ...offer,
      companyId: CLIENT_A,
      productionTerms: { companyId: CLIENT_A, model: quarter },
    }).snapshot
    // Synthetic draft with no signing receipt yet. Only seed data bypasses triggers.
    await seed(
      db,
      `delete from customer_contract_signature_requests where id='${t.request}';
     update public_contract_offers set energy_direction='production' where id='${t.offer}';
     update contract_product_versions set energy_direction='production' where id='${t.product}';
     update contract_publication_versions set energy_direction='production' where id='${t.version}';
     update customer_contracts set contract_price_snapshot_id=null,energy_direction='production',
       price_snapshot='${JSON.stringify(selected).replaceAll("'", "''")}'::jsonb where id='${t.contract}';
     delete from contract_price_snapshots where id='${t.snapshot}'`,
    )
    await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false); set role service_role`)
    const prepare = (company: string) =>
      db.query(
        `select gridex_prepare_customer_contract_signature_request_v1(
    $1,$2,$3,repeat('b',64),'kunde@example.invalid',now()+interval '1 day',$4,'internal')`,
        [company, t.customer, t.contract, REGISTRAR],
      )
    await expect(prepare(CLIENT_B)).rejects.toThrow('customer_contract_record_scope_required')
    await expect(prepare(CLIENT_A)).rejects.toThrow('production_offers_closed')
    await db.exec('reset role')
    await seed(
      db,
      `insert into gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by)
    values('${CLIENT_A}',true,current_date-1,'Lokalt test','${REGISTRAR}')`,
    )
    await db.exec('set role service_role')
    await expect(prepare(CLIENT_A)).rejects.toThrow('online_signature_tenant_legal_email_not_ready')
    await db.exec('reset role')
    await seed(
      db,
      `insert into public.company_email_settings(company_id,sender_email,sender_name,domain,verification_status,sender_mode,is_active)
        values('${CLIENT_A}','info@example.invalid','Test','example.invalid','verified','verified_domain',true);
        insert into public.company_email_templates(company_id,template_key,name,subject,body_html,body_text)
        values('${CLIENT_A}','contract.confirmation_sent','Test','Test','<p>Test</p>','Test');`,
    )
    await db.exec('set role service_role')
    await prepare(CLIENT_A)
    const result = await db.query(
      `select s.snapshot_json#>'{production,price_model}' as model,
     s.snapshot_hash=encode(sha256(convert_to(s.snapshot_json::text,'UTF8')),'hex') as verified
     from contract_price_snapshots s join customer_contracts c on c.contract_price_snapshot_id=s.id and c.company_id=s.company_id
     where s.contract_id=$1 and s.company_id=$2 and s.customer_id=$3 and s.source='signature_prepare'`,
      [t.contract, CLIENT_A, t.customer],
    )
    expect(result.rows).toEqual([{ model: quarter, verified: true }])
  } finally {
    await db.close()
  }
}, 180000)

it('visar även sex decimaler i ett giltigt fast produktionspris', () => {
  const price = normalizeContractPricing({ ...offer, productionCompensationOrePerKwh: '0,000001' })
  expect(price.publicPriceText).toContain('0,000001 öre/kWh')
  expect(price.snapshot.production.compensation_sek_per_kwh).toBe(0.00000001)
})

it('tillåter 0 öre för producerad el men inte ett tomt eller negativt pris', () => {
  const p = normalizeContractPricing({ ...offer, productionCompensationOrePerKwh: '0' }).snapshot.production
  expect(p.compensation_ore_per_kwh).toBe(0)
  expect(() => normalizeContractPricing({ ...offer, productionCompensationOrePerKwh: '' })).toThrow('Ange ersättningen för producerad el')
  expect(() => normalizeContractPricing({ ...offer, productionCompensationOrePerKwh: '-1' })).toThrow()
})
