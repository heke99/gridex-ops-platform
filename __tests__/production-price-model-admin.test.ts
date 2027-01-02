import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { previewProductionPriceAction, saveContractOfferAction } from '@/app/admin/contracts/actions'
import ContractOfferAdminForm from '@/components/admin/contracts/ContractOfferAdminForm'
import type { ContractOfferRow } from '@/lib/customer-contracts/types'
import { calculateStatement, type StatementBasis } from '@/lib/production/compensationMonth'
import { CLIENT_A, CLIENT_B, REGISTRAR, uid } from './helpers/newBusinessGateDatabase'

const port = vi.hoisted(() => ({
  permission: vi.fn(), scope: vi.fn(), operational: vi.fn(), read: vi.fn(), write: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }))
vi.mock('next/navigation', () => ({
  unstable_rethrow: vi.fn(),
  redirect: (url: string) => { throw new Error('redirect ' + url) },
}))
vi.mock('@/lib/contracts/permissions', () => ({ requireContractPermissionAction: port.permission }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: port.scope }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: port.operational }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { rpc: port.read },
  createSupabaseServiceRequestClient: () => ({ rpc: port.write }),
}))
vi.mock('@/lib/errors/safeActionErrors', () => ({
  toSafeContractErrorPersisted: async (error: Error) => error.message,
}))

const quarter = {
  kind: 'quarter_hour', name: 'Kvart', adjustmentOrePerKwh: '-2.5', monthlyFeeSekExVat: '0',
  negativePrice: 'floor_zero', sharedUnusedCompensated: false,
}
const terms = { id: uid(501), valid_from: '2026-10-01', price_model: quarter }
function settings(row: unknown = terms, open = true) {
  return { data: { today: '2026-11-01', open, terms: { production_contract: row }, offerGaps: [], supplyStartGaps: [] } }
}

beforeEach(() => {
  vi.clearAllMocks()
  port.permission.mockResolvedValue({ userId: REGISTRAR })
  port.scope.mockImplementation(async (_actor: string, company: string) => company)
  port.read.mockResolvedValue(settings())
  port.write.mockResolvedValue({ data: {
    ok: true, company_id: CLIENT_A, offer: { id: uid(301), company_id: CLIENT_A },
    pricing: { price_plan_id: uid(302), price_plan_version_id: uid(303), price_book_id: uid(304), version_label: 'v1' },
    contract_product_id: uid(305), contract_product_version_id: uid(306), tenant_contract_assignment_id: uid(307),
    price_option_references: ['test_price_option'], component_references: [],
  } })
})

function draft(version?: string) {
  const form = new FormData()
  for (const [key, value] of Object.entries({
    company_id: CLIENT_A, name: 'Syntetiskt produktionsavtal', contract_type: 'variable_monthly',
    price_areas: 'SE3', invoice_fee_sek: '0', commercial_components_json: '[]', invoice_delivery_methods_json: '["email"]',
    production_enabled: 'on', production_vat_rate: '0', production_settlement_mode: 'self_billing',
    price_options_json: JSON.stringify([{
      price_option_reference: 'test_price_option', option_code: 'test_option', customer_name: 'Testalternativ',
      customer_type: 'both', default: true, selection_required: false, internal_description: null,
      contract_type: 'variable_monthly', binding_months: 0, notice_months: 1, auto_renew_enabled: false,
      renewal_term_months: null, valid_from: null, valid_to: null, earliest_start_date: null,
      latest_start_date: null, status: 'active', sort_order: 0, version_number: 1, area_prices: [], metadata: {},
    }]),
  })) form.set(key, value)
  if (version !== undefined) {
    form.set('production_price_source', 'company')
    form.set('production_price_version', version)
  }
  return form
}

async function preview() {
  const result = await previewProductionPriceAction(CLIENT_A, false)
  if ('error' in result) throw new Error(result.error)
  return result
}
const submit = (form: FormData) => saveContractOfferAction({ status: 'idle', message: null }, form)

async function save(form: FormData) {
  await expect(submit(form)).rejects.toThrow(/redirect .*edit_offer=/)
  expect(port.write).toHaveBeenCalledOnce()
  expect(port.write).toHaveBeenCalledWith('gridex_upsert_internal_contract_offer_v3', expect.objectContaining({
    p_company_id: CLIENT_A, p_actor_user_id: REGISTRAR, p_offer_id: null,
    p_payload: expect.objectContaining({ lifecycle_status: 'draft', energy_direction: 'production' }),
  }))
  return port.write.mock.calls[0][1].p_pricing_snapshot
}

it('keeps existing manual prices and asks for a choice before replacing a stored model', () => {
  const render = (production: Record<string, unknown>) => {
    const offer = {
      id: uid(301), company_id: CLIENT_A, contract_type: 'variable_monthly', lifecycle_status: 'published',
      commercial_snapshot: { production: { enabled: true, vat_rate: 0, ...production } },
    } as unknown as ContractOfferRow
    return renderToStaticMarkup(createElement(ContractOfferAdminForm, { companyId: CLIENT_A, offer, portfolios: [] }))
  }
  const old = render({ compensation_ore_per_kwh: 72.5 })
  expect(old).toContain('name="production_price_source"')
  expect(old).toContain('Använd bolagets prismodell')
  const field = old.match(/<input[^>]*name="production_compensation_ore_per_kwh"[^>]*>/)?.[0]
  expect(field).toContain('required=""')
  expect(field).toContain('value="72.5"')
  expect(old).toContain('Priset kan vara 0 öre/kWh men inte negativt.')
  const saved = render({ price_model_version_id: terms.id, price_model: quarter })
  expect(saved).toContain('Välj pris för utkastet')
  expect(saved).not.toContain('name="production_price_version"')
  expect(port.read).not.toHaveBeenCalled()
})

it('preserves an explicitly entered positive price without consulting the company or changing a legacy form', async () => {
  const form = draft()
  // 0 öre är ett giltigt pris (SIM-21), tomt och negativt är det inte.
  for (const price of ['', '-1']) {
    form.set('production_compensation_ore_per_kwh', price)
    expect(await submit(form)).toMatchObject({ status: 'error' })
  }
  form.set('production_compensation_ore_per_kwh', '0')
  expect((await save(form)).production).toMatchObject({ compensation_ore_per_kwh: 0, price_model: { kind: 'fixed', fixedOrePerKwh: '0' } })
  port.write.mockClear()
  form.set('production_compensation_ore_per_kwh', '72,5')
  const saved = await save(form)
  expect(saved.production).toMatchObject({
    compensation_ore_per_kwh: 72.5, price_model: { kind: 'fixed', fixedOrePerKwh: '72.5' },
  })
  expect(saved.production.price_model_version_id).toBeUndefined()
  expect(port.read).not.toHaveBeenCalled()
})

it('uses the same customer terms at preview and save, never a browser-supplied model or internal approver text', async () => {
  const model = {
    ...quarter, monthlyFeeSekExVat: '10', monthlyFeePartialMonth: 'per_day',
    negativePrice: 'pay_negative', accountingApproval: 'Internt godkännande', sharedUnusedCompensated: true,
  }
  port.read.mockResolvedValue(settings({ ...terms, price_model: model }))
  const shown = await preview()
  expect(port.permission.mock.calls).toEqual([['contracts.create', CLIENT_A], ['pricing.write', CLIENT_A]])
  expect(port.scope).toHaveBeenCalledWith(REGISTRAR, CLIENT_A)
  expect(port.operational).toHaveBeenCalledWith(CLIENT_A)
  expect(JSON.stringify(shown)).not.toContain(model.accountingApproval)
  const form = draft(shown.version)
  form.set('production_price_model', JSON.stringify({ ...model, adjustmentOrePerKwh: '99' }))
  const saved = await save(form)
  expect(port.read).toHaveBeenCalledTimes(2)
  expect(port.read).toHaveBeenLastCalledWith('ediel_read_production_settings_v1', {
    p_company_id: CLIENT_A, p_actor_user_id: REGISTRAR,
  })
  expect(saved.production).toMatchObject({
    price_model: model, price_model_version_id: terms.id, compensation_ore_per_kwh: null,
    compensation_sek_per_kwh: null, settlement_mode: 'self_billing', resolution: 'quarterly',
  })
  expect(saved.website_visibility.production_compensation).toBe(true)
  for (const phrase of ['kvartspris', 'avdrag 2,5', '10 kr exklusive moms', 'per dag', 'betalar kunden', 'oanvänd delad el ersätts']) {
    expect(shown.text).toContain(phrase)
    expect(saved.public_price_text).toContain(phrase)
  }
  expect(saved.public_price_text).not.toContain(model.accountingApproval)
})

it('rejects a replaced version even for identical prices, a changed model, a future version or closed production', async () => {
  const form = draft((await preview()).version)
  for (const next of [
    settings({ ...terms, id: uid(502) }),
    settings({ ...terms, price_model: { ...quarter, adjustmentOrePerKwh: '99' } }),
    settings({ ...terms, valid_from: '2026-11-02' }),
    settings({ ...terms, price_model: { ...quarter, negativePrice: 'pay_negative' } }),
    settings(null), settings(terms, false),
  ]) {
    port.read.mockResolvedValue(next)
    expect(await submit(form)).toMatchObject({ status: 'error' })
  }
  expect(await previewProductionPriceAction(CLIENT_A, false)).toHaveProperty('error')
  expect(port.write).not.toHaveBeenCalled()
})

it.each([
  ['production_offers_closed', 'Bolaget måste vara öppet'],
  ['production_price_version_changed', 'Hämta och kontrollera villkoren på nytt'],
])('returns the refusal at write time without retrying as a manual price, %s', async (message, text) => {
  const form = draft((await preview()).version)
  port.write.mockResolvedValueOnce({ data: null, error: { code: '23514', message } })
  expect(await submit(form)).toMatchObject({ status: 'error', message: expect.stringContaining(text) })
  expect(port.write).toHaveBeenCalledOnce()
})

it('binds the selection to its company and refuses conflicting or missing selections', async () => {
  const { version } = await preview()
  for (const [key, value] of [
    ['company_id', CLIENT_B], ['production_price_version', ''], ['production_price_source', 'manual'],
    ['production_price_source', 'other'], ['production_compensation_ore_per_kwh', '72'], ['production_enabled', ''],
  ]) {
    const form = draft(version)
    form.set(key, value)
    expect(await submit(form)).toMatchObject({ status: 'error' })
  }
  const duplicate = draft(version)
  duplicate.append('production_price_source', 'manual')
  expect(await submit(duplicate)).toMatchObject({ status: 'error' })
  expect(port.write).not.toHaveBeenCalled()
})

it('checks authority before returning any price', async () => {
  port.scope.mockRejectedValueOnce(new Error('Internal details'))
  const result = await previewProductionPriceAction(CLIENT_B, true)
  expect(port.permission.mock.calls).toEqual([['contracts.edit_draft', CLIENT_B], ['pricing.write', CLIENT_B]])
  expect(result).toHaveProperty('error')
  expect(JSON.stringify(result)).not.toContain('Internal details')
  expect(port.read).not.toHaveBeenCalled()
})

it('carries the admin price through a local signature and calculates with it after the company changes price', async () => {
  const selected = await save(draft((await preview()).version))
  const command = port.write.mock.calls[0][1]
  const { applyForwardMigration } = await import('./helpers/forwardMigration')
  const { createNewBusinessDatabase, seed } = await import('./helpers/newBusinessGateDatabase')
  const { prepareSigning, seedSignable, signOnline, tokenHash } = await import('./helpers/signableContractFixture')
  const db = await createNewBusinessDatabase()
  try {
    await prepareSigning(db)
    // The schema capture has no reference rows. Run the same rule inserts
    // and updates used by the offer writer in a provisioned installation.
    const { topLevelStatements } = await import('./helpers/forwardMigration')
    const statements = [
      'supabase/migrations/20260714160000_canonical_contract_runtime_completion.sql',
      'supabase/migrations/20260716140000_contract_legal_publication_single_source_completion.sql',
    ].flatMap(file => topLevelStatements(readFileSync(file, 'utf8')))
      .filter(sql => /^(?:insert into|update) public\.legal_requirement_rules\b/i.test(sql))
    expect(statements).toHaveLength(3)
    for (const sql of statements) await db.exec(sql)
    await applyForwardMigration(db, '20270120679286_production_offer_price_at_save')
    await applyForwardMigration(db, '20270120679288_signed_contract_source_check')
    await applyForwardMigration(db, '20270120679289_first_z03_owner_consent')
    await applyForwardMigration(db, '20270120679290_immediate_signed_switch')
    await applyForwardMigration(db, '20270120679291_production_receipt_terms_evidence')
    const asService = () => db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false); set role service_role`)
    const write = (company: string, snapshot = selected) => db.query<{ result: { ok: boolean; offer: { id: string } } }>(
      'select public.gridex_upsert_internal_contract_offer_v3($1,$2,$3,$4,$5) as result',
      [company, command.p_offer_id, JSON.stringify(command.p_payload), JSON.stringify(snapshot), command.p_actor_user_id],
    )
    await asService()
    await expect(write(CLIENT_A)).rejects.toMatchObject({ code: '23514', message: 'production_offers_closed' })
    await db.exec('reset role')
    await seed(db, `
      insert into gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by)
      values ('${CLIENT_A}',true,current_date-1,'Lokalt test','${REGISTRAR}'), ('${CLIENT_B}',true,current_date-1,'Lokalt test','${REGISTRAR}');
      insert into gridex_production_settings.term_versions(id,company_id,kind,price_model,valid_from,created_by)
      values ('${terms.id}','${CLIENT_A}','production_contract','${JSON.stringify(quarter)}',current_date-1,'${REGISTRAR}'),
        ('${uid(503)}','${CLIENT_B}','production_contract','${JSON.stringify(quarter)}',current_date-1,'${REGISTRAR}');`)
    await asService()
    const changed = { code: '23514', message: 'production_price_version_changed' }
    await expect(write(CLIENT_B)).rejects.toMatchObject(changed)
    await expect(write(CLIENT_A, { ...selected, production: { ...selected.production,
      price_model: { ...quarter, adjustmentOrePerKwh: '99' } } })).rejects.toMatchObject(changed)
    const { result } = (await write(CLIENT_A)).rows[0]
    expect(result.ok).toBe(true)
    await db.exec('reset role')
    // A later version does not modify or invalidate a saved offer, even
    // when it is signed after the new version is posted.
    await seed(db, `insert into gridex_production_settings.term_versions(id,company_id,kind,price_model,valid_from,created_by)
      values ('${uid(502)}','${CLIENT_A}','production_contract','${JSON.stringify({ ...quarter, adjustmentOrePerKwh: '99' })}',current_date-1,'${REGISTRAR}');`)
    await asService()
    await expect(write(CLIENT_A)).rejects.toMatchObject(changed)
    await db.exec('reset role')
    const offers = await db.query<{ id: string; commercial_snapshot: Record<string, unknown> }>(
      'select id,commercial_snapshot from contract_offers where company_id in ($1,$2)', [CLIENT_A, CLIENT_B],
    )
    expect(offers.rows).toHaveLength(1)
    expect(offers.rows[0].id).toBe(result.offer.id)
    const snapshot = offers.rows[0].commercial_snapshot
    expect(snapshot.production).toEqual(selected.production)
    const t = await seedSignable(db, 5000, CLIENT_A, { status: 'draft' })
    // Seed the synthetic publication and customer draft with the actual
    // stored price. Preparation and signature run with the normal checks.
    await seed(db, `
      delete from customer_contract_signature_requests where id='${t.request}';
      update public_contract_offers set energy_direction='production' where id='${t.offer}';
      update contract_product_versions set energy_direction='production' where id='${t.product}';
      update contract_publication_versions set energy_direction='production' where id='${t.version}';
      update customer_contracts set contract_price_snapshot_id=null, energy_direction='production',
        price_snapshot='${JSON.stringify(snapshot).replaceAll("'", "''")}'::jsonb where id='${t.contract}';
      delete from contract_price_snapshots where id='${t.snapshot}';
      insert into gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by)
        values('${CLIENT_A}',true,current_date-1,'Lokalt test','${REGISTRAR}');
      insert into public.company_email_settings(company_id,sender_email,sender_name,domain,verification_status,sender_mode,is_active)
        values('${CLIENT_A}','info@example.invalid','Test','example.invalid','verified','verified_domain',true);
      insert into public.company_email_templates(company_id,template_key,name,subject,body_html,body_text)
        values('${CLIENT_A}','contract.confirmation_sent','Test','Test','<p>Test</p>','Test');`)
    await asService()
    await db.query(
      `select gridex_prepare_customer_contract_signature_request_v1(
         $1,$2,$3,$4,'kund@example.invalid',now()+interval '1 day',$5,'internal')`,
      [CLIENT_A, t.customer, t.contract, tokenHash(t.token), REGISTRAR],
    )
    // This is a separate production contract. A consumption order answer
    // must be refused without consuming the request or changing its price.
    const receipt = async () => (await db.query<{ value: Record<string, unknown> }>(
      'select public.gridex_get_customer_contract_signature_receipt_v1($1) as value', [tokenHash(t.token)],
    )).rows[0].value
    const pending = await receipt()
    // Signature preparation strips null JSON fields from the published price.
    const expected = await db.query<{ production: Record<string, unknown> }>(
      'select jsonb_strip_nulls($1::jsonb) as production', [JSON.stringify(selected.production)],
    )
    const scope = {
      company_id: CLIENT_A, customer_id: t.customer, contract_id: t.contract,
      offer_reference: t.offerReference, contract_publication_version_id: t.version,
      legal_bundle_version_id: t.legal, price_plan_version_id: t.plan,
      pricing_snapshot: { production: expected.rows[0].production }, order_terms: null,
    }
    expect(pending).toMatchObject({
      ...scope, request_id: expect.any(String), status: 'pending_signature', signed_at: null,
    })
    await expect(signOnline(db, t)).rejects.toMatchObject({ message: 'order_offer_unavailable' })
    expect(await receipt()).toEqual(pending)

    // Match finalizeOnlineContractSignature when the receipt contains no
    // order terms and no metering method was requested. Explicit POA retained.
    const accepted = await db.query<{ value: Record<string, unknown> }>(
      'select public.gridex_finalize_customer_contract_signature_v2($1,$2,$3,$4,true,$5,$6) as value',
      [tokenHash(t.token), 'ip-summa', 'Provläsare', '192.0.2.8',
        ['supplier_switch', 'facility_information_lookup'], 'ops_online_poa_v1'],
    )
    expect(accepted.rows[0].value).toMatchObject({
      ...scope, request_id: pending.request_id, status: 'signed', signed_at: expect.any(String),
      already_signed: false, power_of_attorney_id: expect.any(String),
      pricing_snapshot_sha256: pending.pricing_snapshot_sha256,
      signature_snapshot_sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    await db.exec('reset role')
    const replacement = { ...quarter, adjustmentOrePerKwh: '99' }
    port.read.mockResolvedValue(settings({ ...terms, id: uid(502), price_model: replacement }))
    expect((await preview()).text).toContain('påslag 99')
    const signed = await db.query<{ id: string; production: Record<string, unknown>; verified: boolean }>(
      `select s.id, s.snapshot_json->'production' as production,
         s.snapshot_hash=encode(sha256(convert_to(s.snapshot_json::text,'UTF8')),'hex') as verified
       from contract_price_snapshots s join customer_contracts c on c.contract_price_snapshot_id=s.id and c.company_id=s.company_id
       where s.contract_id=$1 and s.company_id=$2 and s.customer_id=$3 and c.status='signed'`,
      [t.contract, CLIENT_A, t.customer],
    )
    expect(signed.rows).toMatchObject([{ verified: true, production: { price_model: quarter, price_model_version_id: terms.id } }])
    const at = (i: number) => new Date(Date.parse('2026-10-31T23:00:00Z') + i * 900000).toISOString()
    const basis: StatementBasis = {
      companyId: CLIENT_A, customerId: t.customer, contractId: t.contract, meteringPointId: t.meter, supplyPeriodId: uid(510),
      contractSnapshotId: signed.rows[0].id, contractProduction: signed.rows[0].production, cancelled: false,
      firstDay: '2026-11-01', lastDay: '2026-11-01', periodMonth: '2026-11', priceArea: 'SE3', isAgent: false,
      confirmedFeeVatPercent: null, exemptionWarningDistanceSek: null, mandates: [],
      models: [{ id: uid(502), sequence: 2, validFrom: '2026-11-01', model: replacement, selfBillingTerms: null }],
      vatStatuses: [{ id: uid(511), status: 'exempt', sequence: 1, validFrom: '2026-10-01', vatNumber: null,
        decisionDate: null, registeredForOtherBusiness: false, decisionRef: null, statedBy: 'Kunden', statedAt: '2026-10-01', createdAt: at(0) }],
      intervals: Array.from({ length: 96 }, (_, i) => ({
        id: String(i), sourceMessageId: 'source', start: at(i), end: at(i+1), kwh: i ? '0' : '10',
        qualityStatus: null, qualityEstablished: true, qualified: true, billingStatus: 'billable', billingGateStatus: 'eligible',
      })),
      spotPrices: [],
    }
    basis.spotPrices = basis.intervals.map(row => ({ id: row.id, start: row.start, source: 'source', orePerKwh: '20' }))
    // 10 kWh at 20 minus 2.5 öre, regardless of the new surcharge.
    expect(calculateStatement(basis)).toMatchObject({ amountSekIncVat: 1.75, invoiceable: true })
  } finally {
    await db.close()
  }
}, 180000)
