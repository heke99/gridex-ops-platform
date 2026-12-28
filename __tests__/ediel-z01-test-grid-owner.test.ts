import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { createHash, randomUUID } from 'node:crypto'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { pgliteServiceClient, prepareServiceRole } from './helpers/pgliteServiceClient'
import { luhnCheckDigit } from '../e2e/production/helpers/swedish-organization-number.mjs'
import { importActorRegistryXml } from '@/lib/actor-registry/importActorRegistry'
import { requireElRegistryRouteSource, verifyElRegistryActor } from '@/lib/actor-registry/registryMarketSource'
import { getGridOwner, resolveDynamicReceiver } from '@/lib/routes/dynamicReceiverResolver'
import { getGridOwnerFacilityVerification } from '@/lib/grid-owners/verification'
import { intakeGridOwnerEdielId, requireZ01TestBinding } from '@/lib/grid-owners/platformGridOwnerResolver'
import { supabaseService } from '@/lib/supabase/service'

const io = vi.hoisted(() => ({ db: null as Awaited<ReturnType<typeof createFullCanonicalDatabase>> | null, fail: '' }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: pgliteServiceClient(() => io.db!, {
    fault: ({ target }) => { if (io.fail === target) throw new Error('synthetic read failure') },
  }),
}))
vi.mock('server-only', () => ({}))

beforeAll(async () => {
  const db = io.db = await createFullCanonicalDatabase()
  await prepareServiceRole(db)
  await db.exec(`INSERT INTO gridex_correction_process.epochs(table_name)
    SELECT DISTINCT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE p.proname='capture_v1' AND p.pronamespace='gridex_correction_process'::regnamespace;
    INSERT INTO gridex_ediel_retention.process_class_catalog VALUES ('correction_process_fact_body', 'facts', 'fixture');
    INSERT INTO gridex_ediel_retention.record_class_catalog VALUES ('portal_domain_event_history', 'domain_events',
      'ediel.retention.portal_history', 'redact_portal_domain_event_personal', '{"actor_user_id": null, "payload": {}}');
    SET check_function_bodies=on; SET request.jwt.claims='{"role":"service_role"}'`)
}, 120_000)
afterEach(() => { io.fail = ''; vi.unstubAllEnvs() })
afterAll(async () => { await io.db?.close() })

// The independent shared production proof runs in the native supplier suite.
async function fixture() {
  const actorId = randomUUID(), actorUserId = randomUUID(), companyId = randomUUID(), ownerId = randomUUID()
  const edielId = '60010', sender = '40010'
  const name = 'Synthetic normal grid ' + actorId, org = '5590' + edielId
  const db = io.db!
  await db.exec(`INSERT INTO public.companies(id,name,status) VALUES ('${companyId}','Synthetic Z01','active');
    INSERT INTO auth.users(id,email,email_confirmed_at) VALUES ('${actorUserId}','${actorUserId}@example.invalid',now());
    INSERT INTO public.user_profiles(id,email,full_name,user_status) VALUES ('${actorUserId}','${actorUserId}@example.invalid','Synthetic actor','active')
      ON CONFLICT(id) DO UPDATE SET user_status='active';
    INSERT INTO public.platform_market_actors(id,name,status,match_status,visible_to_tenants) VALUES ('${actorId}','${name}','active','verified',true);
    INSERT INTO public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) VALUES ('${actorId}','EdielId','${edielId}',true);
    INSERT INTO public.platform_actor_roles(actor_id,actor_role,is_active) VALUES ('${actorId}','grid_owner',true);
    INSERT INTO public.tenant_ediel_profiles(company_id,environment,market,is_enabled,valid_from)
      VALUES ('${companyId}','test','electricity',true,now()-interval '1 day');
    INSERT INTO public.ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id)
      VALUES ('${companyId}','test','Synthetic supplier','${sender}','${sender}');
    INSERT INTO public.grid_owners(id,company_id,name,ediel_id,environment,is_active,lifecycle_status,owner_code,technical_owner_only)
      VALUES ('${ownerId}','${companyId}','${name}','${edielId}','test',
        true,'active','${edielId}',false);
    INSERT INTO public.platform_actor_certificates(actor_id,environment,purpose,status,fingerprint_sha256,ediel_id,valid_to,raw_certificate_pem)
      VALUES ('${actorId}','production','encryption','valid','synthetic','${edielId}','2099-01-01','synthetic-readiness-only')`)
  await db.exec(`INSERT INTO public.platform_actor_routes(actor_id,message_family,environment,status,is_verified,application_reference,
    communication_type,communication_address,metadata,source) VALUES ('${actorId}','PRODAT','production','active',true,'23-DDQ-PRODAT',
    'email','grid-production@example.invalid','{"subaddress_status":"not_required_confirmed"}','manual')`)
  const route = `<EDIFACTDetails Type="PRODAT"><Environment>test</Environment><ApplicationReference>23-DDQ-PRODAT</ApplicationReference><PartyId>${edielId}</PartyId><InterchangePartyId>${edielId}</InterchangePartyId><CommunicationAddress Type="SMTP">recipient@example.invalid</CommunicationAddress></EDIFACTDetails>`
  const xml = `<Market Code="EL" Country="SE"><Company><Name>${name}</Name><Key Type="EdielId">${edielId}</Key><Key Type="OrgNo">${org}${luhnCheckDigit(org)}</Key><Role>DSO</Role>${route}</Company></Market>`
  expect(await intakeGridOwnerEdielId(companyId, ownerId)).toBeNull()
  const grant = randomUUID()
  try {
    await db.exec(`INSERT INTO public.admin_users(id,user_id,role,is_active) VALUES ('${grant}','${actorUserId}','platform_admin',true)`)
    const result = await importActorRegistryXml({ xml, uploadedBy: actorUserId, sourceFilename: 'synthetic-z01-registry.xml' })
    const ids = Reflect.get(result, 'routeIds') as string[]
    expect(ids).toHaveLength(1)
    const test = await requireElRegistryRouteSource(ids[0])
    expect(test).toMatchObject({ actorId, legalEdielId: edielId, sourceSha256: createHash('sha256').update(xml).digest('hex'),
      wire: { environment: 'test', family: 'PRODAT', partyId: edielId, interchangePartyId: edielId, address: 'recipient@example.invalid' } })
    expect(await verifyElRegistryActor({ actorUserId, actorId, routeId: test.routeId }))
      .toEqual({ actorId, routeIds: [test.routeId], market: 'EL', autoSendAllowed: false })
    return { companyId, ownerId, sender, edielId, source: test, actorUserId }
  } finally {
    await db.exec(`DELETE FROM public.admin_users WHERE id='${grant}'`)
    expect((await db.query(`SELECT public.canonical_actor_is_platform_admin('${actorUserId}') AS allowed`)).rows).toEqual([{ allowed: false }])
  }
}

it('binds a single verified test distributor, its current source, site and exact Z01 profile', async () => {
  const { companyId, ownerId, sender, edielId, source, actorUserId } = await fixture()
  const db = io.db!, customerId = randomUUID(), siteId = randomUUID(), communicationRouteId = randomUUID(), routeProfileId = randomUUID()
  await db.exec(`UPDATE public.grid_owners SET platform_market_actor_id='${source.actorId}' WHERE id='${ownerId}' AND company_id='${companyId}';
    INSERT INTO public.customers(id,company_id,name,first_name,last_name,customer_number,customer_type,source,is_test_data)
      VALUES ('${customerId}','${companyId}','Synthetic Z01','Synthetic','Z01','SYN-Z01','private','invoice_test_center',true);
    INSERT INTO public.customer_sites(id,company_id,customer_id,site_name,facility_id,grid_owner_id,grid_area_code,price_area_code,status,is_test_data)
      VALUES ('${siteId}','${companyId}','${customerId}','Synthetic site','735999999999999993','${ownerId}','TES','SE3','active',true);
    INSERT INTO public.communication_routes(id,company_id,route_name,route_scope,grid_owner_id,environment_type,target_system,is_active,target_email,route_type,auth_config)
      VALUES ('${communicationRouteId}','${companyId}','Synthetic Z01','customer_masterdata','${ownerId}','bilateral_test','ediel',true,
        'recipient@example.invalid','ediel_partner','{"platform_actor_route_id":"${source.routeId}"}');
    INSERT INTO public.ediel_route_profiles(id,company_id,communication_route_id,route_name,environment,message_standard,sender_ediel_id,receiver_ediel_id,
      application_reference,is_enabled,is_active,payload_format,transport_security_mode,smtp_to,receiver_email,message_family,business_code,message_code,
      receiver_source,transport_type,metadata,is_test_route,is_production_route,environment_type)
      VALUES ('${routeProfileId}','${companyId}','${communicationRouteId}','Synthetic Z01','test','edifact','${sender}','${edielId}','23-DDQ-PRODAT',
        true,true,'edifact','unencrypted','recipient@example.invalid','recipient@example.invalid','PRODAT','Z01','Z01','selected_metering_point_grid_owner',
        'smtp','{"platform_actor_route_id":"${source.routeId}"}',true,false,'bilateral_test')`)
  const scope = { companyId, ownerId, customerId, siteId, environment: 'test' }
  const expected = { companyId, ownerId, communicationRouteId, routeProfileId, edielId, senderEdielId: sender, sourceSha256: source.sourceSha256 }
  const resolve = () => requireZ01TestBinding({ ...scope, expected })
  expect(await intakeGridOwnerEdielId(companyId, ownerId)).toBeNull()
  expect(await getGridOwnerFacilityVerification(ownerId, companyId)).toEqual({ verificationStatus: 'verified', verifiedForCustomerFlow: true, edielId })
  expect(await getGridOwner(ownerId, { companyId, environment: 'production' })).toBeNull()
  expect(await getGridOwner(ownerId, { companyId: randomUUID(), environment: 'test' })).toBeNull()
  vi.stubEnv('GRIDEX_CUSTOMER_DATA_EDIEL_ENVIRONMENT', 'production')
  await expect(resolve()).rejects.toThrow('environment_not_resolved')
  vi.stubEnv('GRIDEX_CUSTOMER_DATA_EDIEL_ENVIRONMENT', 'test')
  vi.stubEnv('GRIDEX_EDIEL_ENVIRONMENT', 'production')
  await expect(resolve()).rejects.toThrow('environment_not_resolved')
  vi.stubEnv('GRIDEX_EDIEL_ENVIRONMENT', 'test')
  expect(await resolve()).toEqual(expected)
  const { resolveCustomerSiteGridOwner } = await import('@/lib/customer-operations/automation.part-1')
  const site = { companyId, customerId, siteId }
  expect(await resolveCustomerSiteGridOwner({ ...site, z01Test: true })).toMatchObject({ state: 'verified', z01TestBinding: expected })
  expect(await resolveDynamicReceiver({ companyId, environment: 'test', businessProcess: 'customer_masterdata', messageFamily: 'PRODAT',
    messageCode: 'Z01', gridOwnerId: ownerId })).toMatchObject({ status: 'resolved', receiverEdielId: edielId })
  await db.exec(`INSERT INTO public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) VALUES('${companyId}','test','${actorUserId}','electricity_supplier',now()-interval '1 day');
    INSERT INTO public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
      VALUES ('${companyId}','test','${actorUserId}','EdielId','${sender}',now()-interval '1 day');
    INSERT INTO public.ediel_actor_settings(company_id,environment,actor_name,actor_ediel_id,ediel_id)
      VALUES ('${companyId}','production','Synthetic archive supplier','${sender}','${sender}');
    INSERT INTO public.ediel_route_profiles(company_id,environment,route_name,message_family)
      VALUES ('${companyId}','production','Synthetic PRODAT','PRODAT'), ('${companyId}','production','Synthetic UTILTS','UTILTS');
    UPDATE public.ediel_route_profiles SET smtp_host='127.0.0.1',smtp_port=2525,mailbox='sender@example.invalid' WHERE id='${routeProfileId}' `)
  const { resolveDecisionBackedOutboundContext } = await import('@/lib/ediel/flows/routeDecisionContext')
  const { getGridOwnerById } = await import('@/lib/masterdata/db')
  const gridOwner = await getGridOwnerById(supabaseService, ownerId, companyId)
  const routeContext = await resolveDecisionBackedOutboundContext({ actorUserId, companyId, customerId, siteId, gridOwner,
    requestType: 'customer_masterdata', messageFamily: 'PRODAT', messageCode: 'Z01', preferredRouteId: communicationRouteId, environment: 'test' })
  expect(routeContext).toMatchObject({ environment: 'test', senderEdielId: sender, receiverEdielId: edielId,
    applicationReference: '23-DDQ-PRODAT', route: { id: communicationRouteId }, routeDecision: { edielRouteProfileId: routeProfileId } })
  for (const change of [{ ownerId: randomUUID() }, { companyId: randomUUID() }, { siteId: randomUUID() }, { customerId: randomUUID() },
    { environment: 'production' }, { routeId: randomUUID() }, { expected: { ...expected, routeProfileId: randomUUID() } },
    { expected: { ...expected, sourceSha256: '0'.repeat(64) } }]) {
    await expect(requireZ01TestBinding({ ...scope, expected, ...change })).rejects.toThrow('environment_not_resolved')
  }
  for (const table of ['customer_sites', 'companies', 'tenant_ediel_profiles', 'grid_owners', 'gridex_verified_grid_owners_v', 'ediel_actor_settings',
    'ediel_route_profiles', 'platform_market_actors', 'platform_actor_identifiers', 'platform_actor_routes', 'communication_routes',
    'tenant_actor_identifiers', 'actor_registry_conflicts', 'grid_owner_verification_reviews', 'platform_actor_import_issues',
    'ediel_registry_dispatch_source_v1', 'ediel_registry_route_source_v1']) {
    io.fail = table
    await expect(resolve(), table).rejects.toThrow('environment_not_resolved')
    io.fail = ''
  }
  const held = async (change: string, undo: string) => {
    await db.exec(change)
    await expect(resolve(), change).rejects.toThrow('environment_not_resolved')
    await db.exec(undo)
    expect(await resolve()).toEqual(expected)
  }
  const update = (set: string) => `UPDATE public.ediel_route_profiles SET ${set} WHERE id='${routeProfileId}'`
  await held(update('is_enabled=false'), update('is_enabled=true'))
  await held(update("valid_to=now()-interval '1 day'"), update('valid_to=null'))
  await held(update('is_production_route=true'), update('is_production_route=false'))
  await held(update("smtp_to='grid-production@example.invalid'"), update("smtp_to='recipient@example.invalid'"))
  await held(`UPDATE public.grid_owners SET manual_review_required=true WHERE id='${ownerId}'`,
    `UPDATE public.grid_owners SET manual_review_required=false WHERE id='${ownerId}'`)
  await held(`UPDATE public.grid_owners SET verification_status='unresolved_duplicate' WHERE id='${ownerId}'`,
    `UPDATE public.grid_owners SET verification_status='needs_ediel_id' WHERE id='${ownerId}'`)
  await held(`UPDATE public.platform_actor_routes SET communication_address='recipient@example.invalid'
    WHERE actor_id='${source.actorId}' AND environment='production'`,
    `UPDATE public.platform_actor_routes SET communication_address='grid-production@example.invalid'
    WHERE actor_id='${source.actorId}' AND environment='production'`)
  const stop = randomUUID()
  await held(`INSERT INTO public.actor_registry_conflicts(id,company_id,grid_owner_id,conflict_type,title,message,status)
    VALUES ('${stop}','${companyId}','${ownerId}','synthetic','Stop','Stop','acknowledged')`,
    `DELETE FROM public.actor_registry_conflicts WHERE id='${stop}'`)
  const duplicate = randomUUID()
  await held(`INSERT INTO public.grid_owners(id,name,owner_code,ediel_id,environment,is_active,lifecycle_status)
    VALUES ('${duplicate}','Synthetic collision','DUP','${edielId}','production',true,'active')`,
    `DELETE FROM public.grid_owners WHERE id='${duplicate}'`)
}, 60_000)
