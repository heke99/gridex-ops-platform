// Manual staging fixture only. Z03 and replies are synthetic wires in memory.
// The supply period comes from the ordinary invoice test center, never a forged sent record.
import { assertDraftFreeze } from './lib/staging-draft-safety.mjs'
import { it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { targetError } from './lib/staging-c1-proof-findings.mjs'
import type { CanonicalOnboardingSuccess } from '@/lib/customers/canonicalOnboarding'
import { checkOnboardingEvent, isFixedTestOffer, archiveReceipt, shortTestLease, isolatedMonthlyToggle, fixture, month, start, network, must, calendar, draftMatches, makeSwitch, verifiedTestPoaReference, monthWire, sha, allowRequest } from './lib/staging-customer-to-draft.mjs'

type Boundary = {companyId:string; customerId:string; billingUnderlayId:string; billingMonth:string; environment:string; actorUserId:string}
const stop = vi.hoisted(() => ({ boundary:new Error('A4_INTERNAL_ONLY'), calls: [] as Boundary[], refused:0 }))
// Test Center normally continues to an export item with a default provider.
// Stop BEFORE this call. Never substitute a successful invoice or switch response.
vi.mock('@/lib/billing/invoiceReviewPrepare', () => ({
  prepareInvoiceDraftsForReview: async (input:Boundary) => { stop.calls.push(input); throw stop.boundary },
}))
vi.mock('nodemailer', () => ({default:{createTransport: () => { stop.refused++; throw new Error('A4_SMTP') }}}))

const noOutput = [
  'customer_invoices','invoice_export_items','invoice_export_runs','pricing_runs','contract_charge_ledger',
  'event_outbox','ediel_outbox','tenant_email_outbox','manual_email_outbox','outbound_requests','supplier_switch_requests',
  'ediel_production_send_approvals','ediel_mailboxes','ediel_route_profiles','ediel_actor_settings',
  'tenant_counterparty_relations','integration_api_clients','webhook_subscriptions','company_invitations','customer_portal_identities',
] as const
const noInput = ['domain_events','customers','customer_contracts','customer_sites','metering_points','metering_values',
  'customer_supply_periods','billing_underlays','powers_of_attorney','ediel_messages','inbound_email_messages',
  'billing_automation_runs'] as const
const companyFields = 'id,outbound_frozen,live_approved_at,test_mailbox,production_ediel_id,ediel_shared_transport_mode,updated_at,updated_by,billing_settings,slug,metadata,status,is_active,is_paused,lifecycle_status,archived_at,lifecycle_state_version,operating_environment,default_environment,live_ediel_enabled,ediel_production_enabled,ediel_first_live_send_approved_at,ediel_production_enabled_at,production_mailbox,ediel_mailbox,ediel_customer_intake_edifact_mode,ediel_primary_production_route_profile_id,invoice_export_enabled,invoice_export_target_system,billing_provider_environment,billing_automation_enabled,ediel_id'

it('one disposable staging tenant, zero external effects, one internal draft', async () => {
  const env = process.env
  const run = env.A4_FIXTURE || ''
  const actorUserId = env.GRIDEX_E2E_ACTOR_USER_ID || ''
  const project = env.GRIDEX_E2E_SUPABASE_URL || ''
  must(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REPOSITORY === 'heke99/gridex-ops-platform' &&
    /^[a-f0-9]{32}$/.test(run) && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '') && env.GITHUB_SHA === env.A4_APPROVED_SHA &&
    env.GRIDEX_C1_TARGET === 'staging' && !targetError(env) && project === env.NEXT_PUBLIC_SUPABASE_URL &&
    env.GRIDEX_E2E_ALLOW_OUTBOUND === 'NO' && !!env.RUNNER_TEMP, 'context')
  const original = globalThis.fetch
  const checkFreeze = () => assertDraftFreeze(env, project, original)
  vi.stubGlobal('fetch', (input:RequestInfo|URL, init?:RequestInit) => {
    const req = new Request(input,init)
    try { allowRequest(req.url,req.method,project) } catch (error) { stop.refused++; throw error }
    return original(req,{redirect:'error'})
  })
  const {supabaseService:db} = await import('@/lib/supabase/service')
  const {readInternalMonthlyDrafts} = await import('@/lib/billing/internalMonthlyDrafts')
  const {readMonthlyDraftSettings,saveMonthlyDraftSettings} = await import('@/lib/billing/monthlyDraftSettings')
  const {runMonthlyBillingAutomationForCompany} = await import('@/lib/billing/monthlyAutomation')
  const {assertInvoiceTestCompanyAndOffer,markInvoiceTestCustomerGraph} = await import('@/lib/ediel/testing/invoiceTestCenterWorkspace')
  const {createCustomerGraph} = await import('@/app/admin/customers/actions.part-2')
  const {savePowerOfAttorney} = await import('@/lib/operations/db')
  const {getSignedPowerOfAttorneyCoverage} = await import('@/lib/operations/powerOfAttorneyWorkflow')
  const {assertRawTestEdifactPreflight,importRawEdifactAndRunTestCenterChain} = await import('@/lib/ediel/testing/testCenterRawEdifactImport')
  const {resolveTenantForInboundEdiel} = await import('@/lib/inbound-mail/inboundTenantResolver')
  const {materializeInvoiceTestEdifactMasterdata} = await import('@/lib/ediel/testing/invoiceTestEdifactMaterialization')
  const audit = {sha:env.GITHUB_SHA, attempt:1, run:env.GITHUB_RUN_ID, month, complete:false, cleaned:false,
    phase:'preflight', z03:'not_run', z04:'not_run', synthetic:true, monthlyRestore:'not_attempted', outboxesVerifiedEmpty:false, drafts:0}
  const company = async () => {
    const r = await db.from('companies').select(companyFields).eq('slug','gridex-a4-'+run)
      .contains('metadata',{a4_proof_run:run,test_only:true,e2e:true}).single()
    if (r.error || !r.data || r.status !== 200) throw new Error('A4_fixture_required')
    return r.data
  }
  const first = await company()
  const companyId = fixture(first,run)
  const [profile,identifier,role]=await Promise.all([
    db.from('tenant_ediel_profiles').select('company_id,environment,market,is_enabled,metadata,valid_from,valid_to').eq('company_id',companyId).single(),
    db.from('tenant_actor_identifiers').select('company_id,environment,actor_id,identifier_type,identifier_value,subaddress,valid_from,valid_to').eq('company_id',companyId).single(),
    db.from('tenant_actor_roles').select('company_id,environment,actor_id,role_code,valid_from,valid_to').eq('company_id',companyId).single(),
  ])
  must(!profile.error && !identifier.error && !role.error,'identity_read')
  shortTestLease(profile.data,identifier.data,role.data,companyId,run)
  let onboarding:CanonicalOnboardingSuccess|undefined
  const checkEmpty = async (tables:readonly (typeof noInput[number] | typeof noOutput[number])[]) => {
    for (const table of tables) {
      const result = await db.from(table).select('company_id',{head:true,count:'exact'}).eq('company_id',companyId)
      must(!result.error && result.status === 200 && result.count === 0,'nonempty_'+table)
    }
    if (onboarding) {
      const events = await db.from('domain_events')
        .select('id,company_id,event_type,aggregate_type,aggregate_id,idempotency_key,subject_customer_id,payload')
        .eq('company_id',companyId).limit(2)
      must(!events.error && events.status === 200,'onboarding_read')
      checkOnboardingEvent(events.data,onboarding,companyId)
      // A queue row can have a null company_id. Also check the verified event itself.
      const queue=await db.from('event_outbox').select('domain_event_id',{head:true,count:'exact'})
        .eq('domain_event_id',onboarding.outbox_event_id)
      must(!queue.error && queue.status === 200 && queue.count === 0,'onboarding_queue')
    }
    const outgoing = await db.from('ediel_messages').select('id',{head:true,count:'exact'})
      .eq('company_id',companyId).eq('direction','outbound')
    must(!outgoing.error && outgoing.count === 0 && !stop.refused,'outbound')
  }
  const internal = async (enabled:boolean) => {
    must(fixture(await company(),run,enabled) === companyId, 'identity')
    const s = await readMonthlyDraftSettings(companyId,actorUserId)
    if (!s?.internal || !s.active || s.enabled !== enabled || s.needsIntegration || s.needsRenewal) throw new Error('A4_inactive')
    return s
  }
  await internal(false)
  await checkEmpty([...noOutput,...noInput])
  const offer = await db.from('canonical_internal_contract_offers_v')
    .select('id,contract_type,fixed_price_ore_per_kwh,monthly_fee_sek,invoice_fee_sek,vat_rate,website_channel_status,api_channel_status,energy_direction')
    .eq('company_id',companyId).eq('slug','a4-fixed-'+run).single()
  if (offer.error || !offer.data?.id || !isFixedTestOffer(offer.data)) throw new Error('A4_fixed_only')
  const contractOfferId = offer.data.id
  await assertInvoiceTestCompanyAndOffer({companyId,contractOfferId})
  const receive = async (wire:string) => {
    const parsed = assertRawTestEdifactPreflight(wire,month)
    const resolved = await resolveTenantForInboundEdiel({mailboxCompanyId:companyId, environment:'test', parsed})
    must(parsed.senderEdielId === network && parsed.receiverEdielId === '41002' &&
      resolved.status === 'resolved' && resolved.companyId === companyId,'tenant')
    return parsed
  }
  // Resolve the unique test recipient and check availability before creating anything.
  await receive(monthWire(makeSwitch(companyId,run,'CHECK')))
  const toggle = isolatedMonthlyToggle({companyId,actorUserId,run,read:company,settings:internal,
    save:(version:string,enabled:boolean) => saveMonthlyDraftSettings(companyId,actorUserId,version,enabled)})
  let created:string|undefined
  try {
    audit.phase='customer'
    const email = 'a4-'+run+'@example.invalid'
    await checkFreeze()
    const customer = await createCustomerGraph({
      actorUserId,companyId,contractOfferId,customerType:'private',intakeFlowType:null,firstName:'Syntetisk',lastName:'Kund',
      email,phone:'0701740605',siteName:'A4 '+run,facilityId:null,meterPointId:null,siteType:'consumption',priceAreaCode:'SE3',gridAreaCode:'TES',
      currentSupplierUnknown:true,contractStartDate:start,contractStatus:'pending_signature',street:'Street',postalCode:'12345',
      city:'Town',country:'SE',expectedStartDate:start,confirmedStartDate:start,startDateSource:'manual_admin',
      customerConfirmationStatus:'confirmed',invoiceEmail:email,invoiceReference:'A4',billingLevel:'customer',
      consolidatedInvoice:false,billingAddressSameAsSite:true,duplicateResolution:'create_separate_confirmed',
      duplicateOverrideReason:'Empty disposable invoice test fixture',intakeCreateMode:'create',optionalFeeLines:[],
      signedAgreementFile:null,signedPowerOfAttorneyFile:null,gridInvoiceFile:null,postCreateAction:'open_customer',
    } as never,{onCoreCommitted:async core=>{created=core.customer_id;onboarding=core}})
    const customerId=customer.id, siteId=customer.__createdSiteId, contractId=customer.__createdContractId
    if (!siteId || !contractId || !customerId || created !== customerId || !customer.__createdNewCustomer ||
      customer.__createdMeteringPointId || customer.__signingLink) throw new Error('A4_new_only')
    audit.phase='contract'
    must(!!onboarding,'onboarding_receipt')
    await checkEmpty(noOutput)
    await checkFreeze()
    await markInvoiceTestCustomerGraph({companyId,customerId,siteId,meteringPointId:null,contractId,actorUserId})
    const contract = await db.from('customer_contracts').select('id,status,starts_at,invoice_fee_sek,contract_offer_id')
      .eq('company_id',companyId).eq('customer_id',customerId).eq('id',contractId).single()
    must(!contract.error && contract.data?.status === 'pending_signature' && contract.data.starts_at?.slice(0,10) === start &&
      contract.data.invoice_fee_sek === 0 && contract.data.contract_offer_id === contractOfferId,'contract')
    audit.phase='synthetic_poa'
    await checkFreeze()
    const poa = await savePowerOfAttorney(db,{
      companyId, customer_id:customerId, site_id:siteId,scope:'supplier_switch',status:'signed',
      signed_at:'2026-09-15T10:00:00Z',valid_from:'2026-09-15',valid_to:'2027-01-31',
      reference:'A4P'+run.toUpperCase(),signedScopes:['supplier_switch','metering_data'],switchContract:{id:contractId,pointId:null},
      notes:'A4 synthetic fixture only. Not a real authorisation.',
    })
    const signed = await getSignedPowerOfAttorneyCoverage({companyId,customerId,powerOfAttorneyId:poa.id})
    must(poa.company_id === companyId && poa.site_id === siteId && poa.customer_id === customerId &&
      signed?.signedScopes.includes('supplier_switch') && signed.coverage.coversMeteringData,'poa')
    const linked = await db.from('powers_of_attorney').select('reference,power_of_attorney_reference')
      .eq('company_id',companyId).eq('customer_id',customerId).eq('id',poa.id).eq('contract_id',contractId)
      .eq('site_id',siteId).eq('status','signed').is('revoked_at',null).single()
    if (linked.error || linked.data?.reference !== poa.reference) throw new Error('A4_missing_reference')
    const reference=verifiedTestPoaReference(run,linked.data)
    audit.phase='wire'
    const x = makeSwitch(companyId,run,reference)
    calendar(x)
    audit.z03='render_only'
    audit.z04='synthetic_validation_only'
    const rawEdifact = monthWire(x)
    const parsed = await receive(rawEdifact)
    must(parsed.locations['172']?.length === 1 && parsed.locations['172'][0] === x.point, 'point')
    const scope = {companyId,customerId,actorUserId}
    audit.phase='test_supply_period'
    await checkFreeze()
    const bound = await materializeInvoiceTestEdifactMasterdata({...scope,parsed,sourceSha256:sha(rawEdifact)})
    const checkSupply = async () => {
      const period = await db.from('customer_supply_periods').select('id,start_date,end_date,actual_start_date,actual_end_date,source')
        .eq('company_id',companyId).eq('customer_id',customerId).eq('status','active').eq('contract_id',contractId)
        .eq('metering_point_id',bound.meteringPointId).single()
      const p=period.data
      must(!period.error && p?.id === bound.supplyPeriodId && p?.source === 'invoice_test_center_edifact' &&
        p.start_date === start && p.actual_start_date === start && p.end_date === null && p.actual_end_date === null,'delivery_period')
      const c=await db.from('customer_contracts').select('id,status').eq('company_id',companyId).eq('customer_id',customerId)
        .eq('id',contractId).eq('metering_point_id',bound.meteringPointId).eq('customer_site_id',siteId).single()
      must(!c.error && ['signed','active'].includes(String(c.data?.status)),'test_signature')
    }
    await checkSupply()
    await checkEmpty(noOutput)
    await checkFreeze()
    audit.phase='metering'
    try {
      await importRawEdifactAndRunTestCenterChain({...scope,billingMonth:month,rawEdifact})
      throw new Error('A4_unexpected_provider_path')
    } catch (error) {
      if (error !== stop.boundary) throw error
    }
    const [scopeAtBoundary] = stop.calls
    must(stop.calls.length === 1 && scopeAtBoundary.actorUserId === actorUserId && scopeAtBoundary.companyId === companyId &&
      scopeAtBoundary.customerId === customerId && scopeAtBoundary.environment === 'test' && scopeAtBoundary.billingMonth === month,'boundary')
    const billingUnderlayId = scopeAtBoundary.billingUnderlayId
    const row = await db.from('billing_underlays').select('id,total_kwh,missing_values_count,source_meter_value_count,price_area')
      .eq('company_id',companyId).eq('customer_id',customerId).eq('id',billingUnderlayId).eq('metering_point_id',bound.meteringPointId)
      .eq('underlay_year',2026).eq('underlay_month',11).single()
    must(!row.error && row.data?.price_area === 'SE3' && row.data.total_kwh === 1000 && row.data.missing_values_count === 0 && Number(row.data.source_meter_value_count)>0,'month')
    await checkSupply()
    await checkEmpty(noOutput)
    audit.phase='internal_only'
    await checkFreeze()
    audit.monthlyRestore='unknown'
    await toggle.enable()
    await checkFreeze()
    const result = await runMonthlyBillingAutomationForCompany({companyId,billingMonth:month,actorUserId})
    if (result.status !== 'completed' || result.failed || result.blocked || result.internalDrafts?.length !== 1) throw new Error('A4_month')
    const [draft] = result.internalDrafts
    draftMatches(draft,{companyId,customerId,billingUnderlayId})
    const reread = await readInternalMonthlyDrafts(companyId,month,[billingUnderlayId])
    must(reread.length === 1 && reread[0].id === draft.id,'saved_draft')
    await checkSupply()
    must(stop.calls.length === 1,'provider')
    await checkEmpty(noOutput)
    await checkFreeze()
    audit.drafts=1
    audit.phase='done'
    audit.complete=true
  } finally {
    try {
      // Preserve the existing guarded shutdown and archive even if the freeze check failed.
      await toggle.restore()
      await internal(false)
      audit.monthlyRestore='disabled'
      const customers=await db.from('customers').select('id').eq('company_id',companyId).limit(2)
      must(!customers.error && customers.data?.length === (created ? 1 : 0) && (!created || customers.data?.[0]?.id===created),'ownership')
      await checkEmpty(noOutput)
      {
        const status='archived'
        const old = await company()
        const version = Number(old.lifecycle_state_version)
        must(fixture(old,run)===companyId && Number.isSafeInteger(version) && version===Number(first.lifecycle_state_version),'state')
        const moved=await db.rpc('canonical_transition_tenant_lifecycle',{p_company_id:companyId,p_target_status:status,
          p_expected_state_version:version,p_actor_user_id:actorUserId,p_reason:'A4 disposable test fixture',
          p_idempotency_key:'a4:'+run+':'+status} as never)
        const receipt=Array.isArray(moved.data)?moved.data[0]:moved.data
        const after=await company()
        must(!moved.error,'cleanup')
        archiveReceipt(receipt,after,companyId,version,run)
      }
      await checkEmpty(noOutput)
      await checkFreeze()
      audit.outboxesVerifiedEmpty=true
      audit.cleaned=true
    } finally {
      vi.unstubAllGlobals()
      writeFileSync(join(env.RUNNER_TEMP!,'a4-receipt.json'),JSON.stringify({
        ...audit, archivedWithHistory:audit.cleaned, requiresLeaseExpiryCheck:true,ok:audit.complete && audit.cleaned && !stop.refused,
        refused:stop.refused, internalOnly:true, switchPersisted:false, externalCounterpartyTested:false,
      })+'\n',{flag:'wx',mode:0o600})
    }
  }
})
