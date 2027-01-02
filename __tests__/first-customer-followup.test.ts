import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { disposableCustomerDatabase } from './helpers/disposableCustomerDatabase'
import { createRestartSweep } from './helpers/restartAfterCommit'
import { createNativeRestStack } from './helpers/nativeRestStack'
import { agentChain, configureSupplyFixture, principals } from './helpers/agentSupplyChain'
import { id, quietly, smtpEnvironment } from './helpers/supplyReceptionStack'
import { newCompany, registrar } from './helpers/customerStartCatalog'
import { applyForwardMigration } from './helpers/forwardMigration'
import { installJourneyMigrations } from './helpers/collection13Journey'
import { sendContractSignatureLinkAction } from '@/app/admin/customers/[id]/contracts/[contractId]/signature/actions'
import { tokenHash } from './helpers/signableContractFixture'
import { minimalPdf } from './helpers/minimalPdf'
import { initialIntakeActionState } from '@/app/admin/customers/actionState'
import { createCustomerAction } from '@/app/admin/customers/actions.part-3'
import { requireAdminCustomerIntakeContext } from '@/lib/customers/adminIntakeScope'
import { supabaseService } from '@/lib/supabase/service'
import { COMPANY_SIGNER_STATEMENT } from '@/lib/customer-contracts/organizationSigning'
import { endCustomerOnRequest } from '@/lib/customer-contracts/waitingNewBusiness'
import { reviewFinalInvoiceReceipt } from '@/lib/customer-legal/obligations'

const blocked = vi.hoisted(() => vi.fn(async () => { throw Error('Extern leverans förbjuden') }))
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail: blocked }) } }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(Error(decodeURIComponent(url)), { url }) },
  unstable_rethrow: (e: { url?: string }) => { if (e?.url) throw e },
}))
vi.mock('@/lib/platform/schemaReadiness', () => ({ assertPlatformSchemaReady: async () => undefined }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => stack.cookieStore, headers: async () => new Headers() }))
const interrupt = process.env.GRIDEX_RESTART_SWEEP === '1'
const stack = createNativeRestStack(process.env.GRIDEX_CUSTOMER_TEST_DIR ? disposableCustomerDatabase : undefined, interrupt)
// PGlite runs the planned move. PostgreSQL also handles an unannounced end
// without exhausting the embedded database's stack.
const plannedMove = !process.env.GRIDEX_CUSTOMER_TEST_DIR
const privateSupplier = {
  id: id(4500), actor: id(4504), key: 'Provel', n: 1 as const, brp: '52005', ediel: '42005',
  grid: id(4501), route: id(4502), profile: id(4503)
}
const businessSupplier = {
  id: id(4600), actor: id(4604), key: 'Provel B', n: 2 as const, brp: '52006', ediel: '42006',
  grid: id(4601), route: id(4602), profile: id(4603)
}
type Supplier = typeof privateSupplier | typeof businessSupplier
const days = { start: '2026-11-30', end: '2026-12-02' }
const chain = agentChain(stack, days)
const path = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')

async function register() {
  const db = stack.db()
  // Samma roller som i kundintaget. agentChain har redan läst in grunddata för gallring och rättelser.
  await db.exec('grant usage on schema extensions to service_role')
  await db.exec(path('20260819070622_pr164_review_remediation_v2')
    .match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
  await db.exec(path('20260802203000_canonical_runtime_consistency_hardening')
    .match(/insert into public\.canonical_tenant_access_role_mapping[\s\S]*?;/i)![0])
  await db.exec(readFileSync('scripts/sql/staff-native-role-catalog-fixture.sql', 'utf8'))
  // Spela inte om äldre rollistor efter att nya rättigheter har tillkommit.
  await db.exec(path('20260522_customer_flow_access_repair'))
  await db.exec(path('20260924003708_communication_permission_registry_completion'))
  if (plannedMove) {
    await applyForwardMigration(db, '20261202170100_customer_move_out_self_service_and_handler_permission.sql')
    await applyForwardMigration(db, '20261202190000_staff_role_profile_move_out_admins.sql')
  }
  await installJourneyMigrations(db)
  await db.query("insert into auth.users(id,email,email_confirmed_at) values ($1,'registrering@example.invalid',now())", [registrar])
  await db.query("insert into user_profiles(id,email,user_status,must_change_password) values ($1,'registrering@example.invalid','active',false)", [registrar])
  await db.query("insert into admin_users(user_id,role,is_active) values ($1,'super_admin',true)", [registrar])
  await registerSupplier(privateSupplier)
  await registerSupplier(businessSupplier)
}

async function registerSupplier(company: Supplier) {
  const db = stack.db()
  await newCompany(db, company.id, company.actor, company.n)
  // PostgreSQL has its own wall clock. Align the recorded date of the accepted
  // invitation to the fixture timeline, without changing its status or role.
  if (process.env.GRIDEX_CUSTOMER_TEST_DIR) {
    const accepted = await db.query(`update company_memberships set accepted_at='2026-10-28T08:00:00Z'
      where company_id=$1 and user_id=$2 and accepted_at is not null and status='active'
      and is_active and membership_role='company_admin' returning user_id`, [company.id, company.actor])
    expect(accepted.rows).toEqual([{ user_id: company.actor }])
  }
  expect((await db.query(`select s.sender_email=u.email as own_sender, s.domain from company_email_settings s
    join auth.users u on u.id=$2 where s.company_id=$1`, [company.id, company.actor])).rows)
    .toEqual([{ own_sender: true, domain: 'example.invalid' }])
  await db.query(`update company_email_settings set verification_status='verified',verified_at=now(),
    sender_mode='verified_domain',readiness_status='ready' where company_id=$1`, [company.id])
  await configureSupplyFixture(db, company, 'file_export')
  await quietly(db, `update companies set status='active', is_active=true, operating_environment='test',
    lifecycle_status='active', is_paused=false where id='${company.id}';
    insert into tenant_counterparty_relations(company_id,environment,counterparty_actor_id,relation_type,is_enabled,valid_from,edi_agreement_reference,edi_agreement_signed_on,mandate_roles,svk_approved_on)
    values ('${company.id}','test','${principals[0].actor}','ediel_transport_agent',true,'2025-01-01','EDI-${company.ediel}','2025-01-01','{electricity_supplier}','2025-01-01')`)
  stack.signIn(company.actor, company.id)
  const { actor, companyId } = await requireAdminCustomerIntakeContext()
  expect(companyId).toBe(company.id)
  expect(actor).toMatchObject({ userId: company.actor, isPlatformAdmin: false, roles: ['company_admin'] })
  expect(actor.permissions).toContain('contracts.request_signature')
  expect(actor.permissions).toContain('communication.send')
  expect(actor.permissions).toContain('communication.read')
  if (plannedMove) {
    expect(actor.permissions).toContain('customers.move_out.register')
    expect(actor.permissions).toContain('masterdata.write')
  }
  expect((await db.query(`select public.gridex_actor_has_company_permission($1,$2,'communication.send')
      and public.gridex_actor_has_company_permission($1,$2,'communication.read') as allowed`,
    [company.actor, company.id])).rows).toEqual([{ allowed:true }])
  expect(actor.permissions).not.toContain('contracts.create')
  expect((await db.query('select 1 from user_permissions where company_id=$1', [company.id])).rows).toEqual([])
}

async function intake(company: Supplier) {
  const business = company.n === 2
  const point = business ? '735999888000000109' : '735999888000000093'
  const customerType = business ? 'business' : 'private'
  const form = new FormData()
  for (const [k, v] of Object.entries({
    companyId: company.id, intakeFlowType: 'switch', customerType,
    personalNumber: '199001011239', email: point + '@example.invalid', street: 'Street', postalCode: '12345', city: 'Town',
    country: 'SE', facilityId: point, meterPointId: point, gridAreaCode: 'TES', gridOwnerId: company.grid,
    priceAreaCode: 'SE3', contractTypeOverride: 'fixed', fixedPriceOrePerKwh: business ? '140' : '120', overrideReason: 'Provavtal',
    requestedStartMode: 'specific_date', contractStartDate: days.start, contractSigningMethod: 'draft',
    authorizationStatus: 'signed', authorizationValidFrom: '2026-10-01', authorizationValidTo: '2027-01-31',
  })) form.set(k, v)
  if (business) {
    form.delete('personalNumber')
    form.set('companyName', 'Syntetisk Kund AB')
    form.set('orgNumber', '9999901250')
  } else {
    form.set('firstName', 'Syntetisk')
    form.set('lastName', 'Kund')
  }
  const identity = String(form.get(business ? 'orgNumber' : 'personalNumber'))
  for (const field of ['signedPowerOfAttorneyFile']) {
    form.set(field, new File([new Uint8Array(minimalPdf(field))], field + '.pdf', { type: 'application/pdf' }))
  }
  const r = await createCustomerAction(initialIntakeActionState, form)
  expect(r.status, JSON.stringify(r)).toBe('success')
  const customer = r.createdCustomerId!
  expect((await stack.db().query(`select customer_type, personal_number, org_number
    from customers where company_id=$1 and id=$2`, [company.id, customer])).rows).toEqual([{
      customer_type: customerType, personal_number: business ? null : identity, org_number: business ? identity : null,
    }])
  expect((await stack.db().query(`select id,status,signed_at is not null as signed from customer_contracts
    where company_id=$1 and customer_id=$2`, [company.id, customer])).rows)
    .toEqual([{ id: r.createdContractId, status: 'draft', signed: false }])
  const sign = new FormData()
  sign.set('customer_id', customer)
  sign.set('contract_id', r.createdContractId!)
  sign.set('signature_command_id', id(business ? 4608 : 4508))
  sign.set('recipient_email', point + '@example.invalid')
  await expect(sendContractSignatureLinkAction(sign)).rejects.toThrow('färdigställa')
  const [poa] = (await stack.db().query<{ reference: string }>(`select reference from powers_of_attorney
    where company_id=$1 and customer_id=$2 and status='signed'`, [company.id, customer])).rows
  expect(poa.reference).toBeTruthy()
  async function signSaved(legal: string) {
    const db = stack.db()
    await quietly(db, `insert into legal_bundle_version_documents(id,legal_bundle_version_id,module_key,title,rendered_body,content_sha256,template_version,unresolved_variables)
      values('${id(business ? 4620 : 4520)}','${legal}','power_of_attorney','Fullmakt','Påhittad fullmaktstext',
      encode(sha256(convert_to('Fullmakt'||chr(10)||'Påhittad fullmaktstext','UTF8')),'hex'),'v1','{}')`)
    await db.exec(`set role service_role; set request.jwt.claims='{"role":"service_role"}'`)
    try {
      const hash = tokenHash('Lokal provkund ' + company.n)
      const request = await db.query(`select public.gridex_prepare_customer_contract_signature_request_v1(
        $1,$2,$3,$4,$5,now()+interval '1 day',$6,'internal')->>'ok' as ok`,
        [company.id, customer, r.createdContractId, hash, point + '@example.invalid', company.actor])
      expect(request.rows).toEqual([{ ok: 'true' }])
      if (business) {
        await db.query('select public.gridex_record_company_signer_v1($1,$2,$3,$4)',
          [hash, 'Syntetisk företrädare', 'Firmatecknare', COMPANY_SIGNER_STATEMENT])
      }
      const finish = () => db.query<{ receipt: { already_signed?: boolean } }>(`select public.gridex_finalize_customer_contract_signature_v4(
        $1,'ip-summa','Provläsare','192.0.2.8',true,$2,'ops_online_poa_v1',null,$3::jsonb) as receipt`,
        [hash, ['supplier_switch', 'facility_information_lookup'], business ? null : JSON.stringify({ payment_obligation: { version: 'payment_obligation_v1', accepted: true } })])
      // One atomic SQL call. Drop its receipt, then use the same token again.
      if (interrupt) await finish()
      const signed = await finish()
      if (interrupt) expect(signed.rows[0].receipt.already_signed).toBe(true)
      expect((await db.query(`select status,signed_at is not null as signed from customer_contracts
        where company_id=$1 and customer_id=$2 and id=$3`, [company.id, customer, r.createdContractId])).rows,
        JSON.stringify(signed.rows)).toEqual([{ status: 'signed', signed: true }])
      if (business) {
        const proof = await db.query(`select status, fullmakt_snapshot->'company_signer' as signer
          from powers_of_attorney where company_id=$1 and customer_id=$2 and customer_contract_id=$3
          and source='ops_online_signature'`, [company.id, customer, r.createdContractId])
        expect(proof.rows).toEqual([{ status: 'signed', signer: expect.objectContaining({
          name: 'Syntetisk företrädare', role: 'Firmatecknare',
          statement: COMPANY_SIGNER_STATEMENT, authority_mode: 'accept_statement',
        }) }])
      }
    } finally { await db.exec('reset role') }
  }
  return chain.switchIn(company, 'regular', {
    customer, site: r.createdSiteId!, pointId: r.createdMeteringPointId!,
    contract: r.createdContractId!, point, identity, customerType, reference: poa.reference, signSaved
  })
}

const files = new Map<string, Blob>()
let restoreStorage: (() => void) | undefined

beforeAll(async () => {
  for (const [k, v] of Object.entries(smtpEnvironment)) vi.stubEnv(k, v)
  const storage = vi.spyOn(supabaseService.storage, 'from').mockImplementation(() => ({
    upload: async (name: string, file: Blob) => {
      files.set(name, file)
      return { data: { path: name }, error: null }
    },
    download: async (name: string) => ({ data: files.get(name), error: null }),
  }) as unknown as ReturnType<typeof supabaseService.storage.from>)
  restoreStorage = () => storage.mockRestore()
  let time = Date.parse('2026-10-28T08:00:00Z')
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => ++time)
  try { await chain.start({ journey: true }); await register() } finally { clock.mockRestore() }
}, 600_000)

afterAll(async () => {
  restoreStorage?.()
  vi.useRealTimers()
  await stack.stop()
  vi.unstubAllEnvs()
  expect(blocked).not.toHaveBeenCalled()
  expect(stack.unsupported).toEqual([])
})

it.each([
  { name: 'Privatkund', company: privateSupplier },
  { name: 'Företag', company: businessSupplier },
])('$name hos ett nytt elhandelsbolag från registrering till bekräftat avslut', async ({ company }) => {
    const fileCount = files.size
    vi.setSystemTime(new Date('2026-11-01T11:00:00Z'))
    stack.signIn(company.actor, company.id)
    const a = await intake(company)
    expect(files.size).toBeGreaterThan(fileCount)
    const qualifier = company.n === 2 ? 'SE1' : 'SE2'
    expect(a.qualifier).toBe(qualifier)
    expect((await stack.db().query(`select position($3 in raw_payload)>0 as matched from ediel_messages
      where company_id=$1 and id=$2 and environment='test' and message_code='Z03'`,
      [company.id, a.z03, a.identity + ':' + qualifier + ':260'])).rows).toEqual([{ matched: true }])
    vi.setSystemTime(new Date('2026-12-10T09:00:00Z'))
    stack.signIn(company.actor, company.id)
    let verifiedLock = false
    const sweep = interrupt ? createRestartSweep(stack.calls, async stage => {
      if (stage !== 'invoice') return
      const key = 'billing-monthly-prepare:' + company.id + ':2026-11'
      const db = stack.db()
      const { rows } = await db.query<{ lock_token: string }>(`select lock_token from public.automation_locks
        where company_id=$1 and lock_key=$2 and expires_at > now() and metadata->>'domain'='invoice_review_prepare'`,
        [company.id, key])
      if (!rows.length) return // Reply lost after the release itself.
      const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
      const { MonthIncompleteError } = await import('@/lib/billing/monthIncomplete')
      await expect(prepareInvoiceDraftsForReview({
        companyId: company.id, actorUserId: company.actor, billingMonth: '2026-11', environment: 'test', provider: 'file_export',
      })).rejects.toBeInstanceOf(MonthIncompleteError)
      // Simulate six hours passing for this precise lease only. Its actual
      // successor must perform the normal expiry check and reacquire the lock.
      const expired = await db.query(`update public.automation_locks set
        locked_at=locked_at-interval '7 hours', expires_at=expires_at-interval '7 hours'
        where company_id=$1 and lock_key=$2 and lock_token=$3 returning expires_at < now() as expired`,
        [company.id, key, rows[0].lock_token])
      expect(expired.rows).toEqual([{ expired: true }])
      verifiedLock = true
    }) : undefined
    const period = await chain.activate(a, sweep?.run)
    await chain.readings(a, days.start, 24, sweep ? { runStage: sweep.run } : {})
    await chain.invoice(a, '2026-11', period, 24, sweep?.run)
    if (sweep) {
      // A sweep must actually interrupt every part of the chain. Detailed
      // output contains only operation names and ordinals, no input values.
      console.info('gridex_restart_checkpoints', sweep.stops)
      expect(verifiedLock).toBe(true)
      for (const prefix of ['Z04 ', 'activation ', 'E66-metering ', 'underlays ', 'pricing ', 'invoice ']) {
        expect(sweep.stops.some(item => item.startsWith(prefix)), prefix).toBe(true)
      }
      const counts = await stack.db().query(`select
        (select count(*)::int from powers_of_attorney where company_id=$1 and customer_id=$2
          and customer_contract_id=$3 and source='ops_online_signature') as mandates,
        (select count(*)::int from supplier_switch_requests where company_id=$1 and customer_id=$2 and contract_id=$3) as switches,
        (select count(*)::int from customer_supply_periods where company_id=$1 and contract_id=$3) as periods,
        (select count(*)::int from normalized_metering_values where company_id=$1 and customer_id=$2) as readings,
        (select count(distinct period_start)::int from normalized_metering_values where company_id=$1 and customer_id=$2) as intervals,
        (select count(*)::int from customer_invoices where company_id=$1) as invoices,
        (select count(*)::int from invoice_export_items where company_id=$1) as items,
        (select count(*)::int from invoice_export_attempts where company_id=$1) as attempts`,
        [company.id, a.customer, a.contract])
      expect(counts.rows).toEqual([{ mandates: 1, switches: 1, periods: 1, readings: 24, intervals: 24, invoices: 1, items: 1, attempts: 0 }])
    }
    vi.setSystemTime(new Date('2026-12-11T09:00:00Z'))
    await chain.readings({ ...a, c: { ...company, n: 2 * company.n } }, days.start)
    const result = await stack.db().query(`select sum(quantity_kwh)::int as kwh,count(*)::int as n
      from normalized_metering_values where company_id=$1 and customer_id=$2 and revision_status='current'`, [company.id, a.customer])
    expect(result.rows).toEqual([{ kwh: 48 * company.n, n: 24 }])
    // Privatkunden flyttar, medan företaget säger upp sitt avtal.
    if (company.n === 1) {
      if (plannedMove) await chain.planMove(a, '2026-12-01')
      await chain.moveOut(a, period)
    }
    const db = stack.db()
    const invoices = async () => (await db.query(`select i.customer_id, i.customer_contract_id, u.supply_period_id,
      u.underlay_month as month, i.total_kwh::float8 as kwh, i.amount_inc_vat::float8 as amount,
      p.status, i.status as item, i.attempt_count as attempts, i.sent_at, p.invoice_number
      from customer_invoices p join invoice_export_items i on p.company_id=i.company_id and p.invoice_export_item_id=i.id
      join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id
      where p.company_id=$1 order by u.underlay_month,i.total_kwh`, [company.id])).rows
    stack.signIn(company.actor, company.id)
    const corrections = (await db.query<{ id: string; basis: string }>(`select t.id, u.id as basis from customer_operation_tasks t
      join billing_underlays u on u.company_id=t.company_id and u.id::text=t.metadata->>'billingUnderlayId'
      where t.company_id=$1 and t.customer_id=$2 and t.task_type='billing_underlay_correction_review' and t.status='open'
      and u.supply_period_id=$3 and u.underlay_month=11`,[company.id,a.customer,period])).rows
    expect(corrections).toHaveLength(1)
    const { releaseCorrectedUnderlay } = await import('@/lib/billing/underlayCorrectionDecision')
    const release = await releaseCorrectedUnderlay({ companyId:company.id, actorUserId:company.actor, action:'void_draft',
      taskId:corrections[0].id, underlayId:corrections[0].basis, partnerChecked:false,
      reason:'Nätägaren har rättat mätvärdena för 30 november.' })
    expect(release.recalculable).toBe(true)
    const input = { companyId: company.id, billingMonth: '2026-11' }
    const { generateBillingUnderlaysForMonth } = await import('@/lib/billing/underlayEngine')
    const { calculatePricingPreviewForBillingMonth } = await import('@/lib/pricing/engine')
    const { prepareInvoiceDraftsForReview } = await import('@/lib/billing/invoiceReviewPrepare')
    const ready = await generateBillingUnderlaysForMonth({ ...input, createdBy: company.actor })
    expect(ready.readyForPricing, JSON.stringify(ready)).toBe(1)
    const prices = await calculatePricingPreviewForBillingMonth({ ...input, persist: true })
    expect(prices, JSON.stringify(prices.errors)).toMatchObject({ priced: 1, errors: [] })
    const prepare = (billingMonth:string) => prepareInvoiceDraftsForReview({ ...input, billingMonth, environment:'test',provider:'file_export', actorUserId:company.actor })
    const draft = await prepare('2026-11')
    expect(draft, JSON.stringify(draft)).toMatchObject({ created: 1, failed: 0, errors: [] })
    if (company.n === 2) {
      const { error } = await endCustomerOnRequest({
        companyId: company.id, customerId: a.customer, actorUserId: company.actor,
        endedBy: 'customer', mode: 'terminate', moveOutDate: '2026-12-01',
        reason: 'Uppsägning', note: 'Registrerad av handläggare',
      })
      expect(error).toBeNull()
      expect((await db.query(`select c.status, sp.metadata->>'planned_end_reason' as reason, sp.source_end_message_id
        from customers c join customer_supply_periods sp on (sp.company_id,sp.customer_id)=(c.company_id,c.id)
        where c.company_id=$1 and c.id=$2 and sp.id=$3`, [company.id, a.customer, period])).rows)
        .toEqual([{ status: 'terminated', reason: 'terminate', source_end_message_id: null }])
      // Kundens begäran och nätägarens besked måste kunna styrkas var för sig.
      const admission = async () => (await db.query(`select
          gridex_billing_source.ordinary_ended_supply_v1(sp,ct,sp.market_start_at,$3) as accepted,
          gridex_billing_source.ordinary_ended_supply_v1(
            jsonb_populate_record(sp,jsonb_build_object('company_id',$4::uuid)),ct,sp.market_start_at,$3) as other_company,
          gridex_billing_source.ordinary_ended_supply_v1(
            jsonb_populate_record(sp,jsonb_build_object('source_end_message_id',null)),ct,sp.market_start_at,$3) as missing,
          gridex_billing_source.ordinary_ended_supply_v1(
            jsonb_populate_record(sp,jsonb_build_object('market_end_at',$3::timestamptz+interval '1 day')),
            ct,sp.market_start_at,$3) as different_end
        from customer_supply_periods sp join customer_contracts ct on (ct.company_id,ct.id)=(sp.company_id,sp.contract_id)
        where sp.company_id=$1 and sp.id=$2 and ct.customer_id=$5`,
        [company.id, period, '2026-12-01T23:00:00Z', privateSupplier.id, a.customer])).rows
      const denied = { accepted: false, other_company: false, missing: false, different_end: false }
      expect(await admission()).toEqual([denied])
      await chain.moveOut(a, period)
      expect(await admission()).toEqual([{ ...denied, accepted: true }])
      // Kvarvarande marknadsbesked räcker inte om intyget om kundens begäran saknas.
      await db.exec('begin')
      try {
        const hidden = await db.query(`update customer_lifecycle_events set payload=payload-'end_request'
          where company_id=$1 and customer_id=$2 and event_type='terminate'
            and payload#>>'{end_request,by}'='customer' returning id`, [company.id, a.customer])
        expect(hidden.rows).toHaveLength(1)
        expect(await admission()).toEqual([denied])
      } finally { await db.exec('rollback') }
    }
    await chain.readings(a,'2026-12-01')
    await chain.invoice(a,'2026-12', period, 24)
    // Slutdygnets underlag måste komma från samma avtal, mätpunkt och bekräftade leveransperiod.
    const final = (await db.query<{ invoice: string; ended: string }>(`select p.id as invoice,
        sp.end_date::text as ended, count(distinct item.source_normalized_metering_value_id)::int as readings,
        min(item.period_start) as first, max(item.period_end) as last, sp.market_end_at as confirmed
      from customer_invoices p join invoice_export_items i on (i.company_id,i.id)=(p.company_id,p.invoice_export_item_id)
      join billing_underlays u on (u.company_id,u.id)=(i.company_id,i.billing_underlay_id)
      join billing_underlay_items item on (item.company_id,item.billing_underlay_id)=(u.company_id,u.id)
      join customer_supply_periods sp on (sp.company_id,sp.id)=(u.company_id,u.supply_period_id)
      where p.company_id=$1 and i.customer_id=$2 and i.customer_contract_id=$3 and sp.id=$4 and sp.metering_point_id=$5
        and u.underlay_year=2026 and u.underlay_month=12 and p.status='draft' and sp.status='ended'
        and sp.source_end_message_id is not null group by p.id, sp.end_date, sp.market_end_at`,
      [company.id, a.customer, a.contract, period, a.pointId])).rows
    expect(final).toEqual([{
        invoice: expect.any(String), ended: '2026-12-02',
        readings: 24, first: new Date('2026-11-30T23:00Z'), last: new Date('2026-12-01T23:00Z'),
        confirmed: new Date('2026-12-01T23:00Z'),
      }])
    expect(reviewFinalInvoiceReceipt({
      scope: { company: company.id, customer: a.customer, contract: a.contract, invoice: final[0].invoice, meteringPoint: a.pointId },
      endedOn: final[0].ended, today: '2026-12-11', issuedOn: null, sentOn: null, receipt: null,
      ekApplicable: company.n === 1, readings: 'collected',
    })).toMatchObject({ issueStatus: 'pending', receiptStatus: 'pending' })
    for(const month of ['2026-11','2026-12']) expect(await prepare(month)).toMatchObject({created:0, failed:0, alreadyPrepared:1})
    const current = { customer_id: a.customer, customer_contract_id: a.contract, supply_period_id: period,
      status: 'draft', item: 'pending', attempts: 0, sent_at: null, invoice_number: null }
    // Rättelsen dubblar novemberförbrukningen. Varje kund behåller sitt avtalade pris.
    const original = company.n === 1 ? { kwh: 24, amount: 36 } : { kwh: 48, amount: 84 }
    const corrected = company.n === 1 ? { kwh: 48, amount: 72 } : { kwh: 96, amount: 168 }
    expect(await invoices()).toEqual([
      { ...current, month: 11, ...original, status: 'void', item: 'cancelled' },
      { ...current, month: 11, ...corrected },
      { ...current, month: 12, ...original },
    ])
    expect((await db.query('select 1 from invoice_export_attempts where company_id=$1', [company.id])).rows).toEqual([])
    expect((await db.query(`select status from customer_operation_tasks where company_id=$1 and customer_id=$2
      and metering_point_id=$3 and task_type='final_invoice_pending'`,[company.id,a.customer,a.pointId])).rows).toEqual([{status:'open'}])
}, interrupt ? 1_800_000 : 600_000)
