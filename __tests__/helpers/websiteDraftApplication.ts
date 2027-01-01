import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { expect } from 'vitest'
import type { IntegrationApiClient } from '@/lib/integrations/apiAuth'
import type { PublicContractOffer } from '@/lib/website/publicContracts'
import type { WebsiteQuoteRecord } from '@/lib/pricing/websiteQuotes'
import { ApplicationSchema } from '@/lib/website/customerApplicationSchemas'
import { assessWebsiteApplicationReadiness } from '@/lib/website/applicationReview'
import { normalizeRawApplication } from '@/lib/website/customerApplicationCore'
import { onboardCanonicalWebsiteCustomerGraph } from '@/lib/website/customerApplicationOnboarding'
import { websiteSettlementForContract } from '@/lib/pricing/websiteSettlement'
import type { principals } from './agentSupplyChain'

type Principal = (typeof principals)[number]

// A published catalog, the accepted quote and the pending reservation are external inputs.
// No customer, contract, point, supply, readings or billing rows are seeded here.
export async function websiteDraftApplication(db: PGlite, c: Principal, business = false) {
  const [catalog, assignment, product, pub, legal, publication, version, offer, book, plan, source, application] =
    Array.from({ length: 12 }, () => randomUUID())
  const kind = business ? 'business' : 'private'
  const energy = 'consumption'
  const point = ['735999888000000017', '735999888000000024', '735999888000000031', '735999888000000048', '735999888000000055', '735999888000000062', '735999888000000079'][c.n - 1]
  const number = 'WEB-' + point
  const identity = business ? '5560360793' : '199001011239'
  const price = 100 + c.n * 20
  const email = point + '@example.invalid'
  const address = { street: 'Street', postal_code: '12345', city: 'Town', country: 'SE' }
  const rawBody = {
    customer: {
      billing_street: 'Street', billing_postal_code: '12345', billing_city: 'Town', email, customer_type: kind, ...(business ? { company_name: 'Syntetisk Kund AB', org_number: identity }
        : { first_name: 'Syntetisk', last_name: 'Kund', personal_number: identity })
    },
    site: { ...address, facility_id: point, grid_owner_id: c.grid, grid_area_code: 'TES', price_area_code: 'SE3' },
    metering_point: { site_facility_id: point, metering_point_id: point, grid_owner_id: c.grid, grid_area_code: 'TES', price_area_code: 'SE3' },
    grid_owner_id: c.grid, grid_area_code: 'TES', price_area_code: 'SE3', grid_owner_verification_status: 'verified',
    resolution_status: 'grid_area_master_validated', consents: { terms: true },
    requested_start_mode: 'specific_date', requested_start_date: '2026-11-30', contract: { requested_start_date: '2026-11-30' },
    price_plan_id: plan, offer_reference: 'PROV-' + publication, price_option_reference: 'fast', quote_reference: 'Q-' + point,
    invoice_delivery_method: 'email', selected_component_references: [], site_count: 1, annual_consumption_kwh: 5000,
    external_customer_id: point, settlement: websiteSettlementForContract({ contractType: 'fixed' }),
  }
  const body = ApplicationSchema.parse(normalizeRawApplication(rawBody))
  const client: IntegrationApiClient = {
    id: randomUUID(), company_id: c.id, name: 'Syntetisk webb', status: 'active', key_prefix: 'test',
    secret_hash: 'test-placeholder', scopes: ['website:applications'], allowed_ips: [], rate_limit_per_minute: 10, expires_at: null
  }
  await db.exec('set session_replication_role=replica')
  try {
    await db.exec(`
      insert into tenant_contract_assignments(id,company_id,contract_product_version_id,status,website_publication_allowed)
        values('${assignment}','${c.id}','${product}','active',true);
      insert into contract_publications(id,assignment_id,channel,status) values('${pub}','${assignment}','website','published');
      insert into contract_products(id,product_code,name,product_category,energy_direction) values('${catalog}','${catalog}','Fast','electricity','${energy}');
      insert into contract_product_versions(id,contract_product_id,version_number,status,locked_at,power_of_attorney_required,customer_type,contract_type,pricing_model,content_sha256,energy_direction)
        values('${product}','${catalog}',1,'approved',now(),false,'${kind}','fixed','fixed',encode(sha256('1-${product}'),'hex'),'${energy}');
      insert into tenant_contract_channels(assignment_id,channel,status) values('${assignment}','website','active');
      insert into contract_offers(id,company_id,name,slug,offer_version,contract_product_id,contract_product_version_id,lifecycle_status,is_active,status,vat_rate,energy_direction)
        values('${source}','${c.id}','Fast','fast-${product}','v1','${catalog}','${product}','published',true,'active',0.25,'${energy}');
      insert into price_books(id,company_id,name) values('${book}','${c.id}','Prisbok');
      insert into price_plans(id,company_id,name,plan_code) values('${plan}','${c.id}','Prisplan','plan-${product}');
      insert into price_plan_versions(id,company_id,price_plan_id,version_number,status,locked_at,content_sha256)
        values('${version}','${c.id}','${plan}',1,'published',now(),encode(sha256('2-${version}'),'hex'));
      insert into legal_bundle_versions(id,company_id,contract_product_version_id,version_number,legal_mode,content_sha256,status,locked_at,unresolved_variables,rendered_snapshot)
        values('${legal}','${c.id}','${product}',1,'ops_standard',encode(sha256('3-${legal}'),'hex'),'published',now(),'{}','{"schema":"gridex_legal_bundle_v5"}');
      insert into contract_publication_versions(id,contract_publication_id,version_number,contract_product_version_id,price_plan_version_id,legal_bundle_version_id,status,locked_at,offer_reference,legacy_public_contract_offer_id,customer_type,channel,content_sha256,energy_direction,publication_snapshot)
        select '${publication}','${pub}',1,'${product}','${version}','${legal}','published',now(),'PROV-${publication}','${offer}','${kind}','website',encode(sha256(convert_to(j::text,'UTF8')),'hex'),'${energy}',j
        from (select jsonb_build_object('source_contract_offer_id','${source}') j) x;
      insert into public_contract_offers(id,company_id,price_plan_id,price_plan_version_id,public_name,contract_type,billing_model,customer_type,fixed_price_ore_per_kwh,price_areas,spot_weight_percent,fixed_weight_percent,
        price_book_id,contract_product_id,contract_product_version_id,legal_bundle_version_id,contract_publication_version_id,source_contract_offer_id,energy_direction,publication_status,lifecycle_status,website_enabled,is_public,power_of_attorney_required)
        values('${offer}','${c.id}','${plan}','${version}','Fast','fixed','fixed','${kind}',${price},'{SE3}',0,100,
          '${book}','${catalog}','${product}','${legal}','${publication}','${source}','${energy}','published','published',true,true,false);
      insert into website_contract_quotes(company_id,quote_reference,offer_reference,contract_product_id,contract_product_version_id,contract_publication_version_id,
        legal_bundle_version_id,price_book_id,price_plan_id,price_plan_version_id,customer_type,energy_direction,price_area,annual_consumption_kwh,start_date,
        quote_hash,quote_hash_version,pricing_snapshot_schema_version,quote_snapshot,valid_until,price_option_reference,area_price_reference,invoice_delivery_method,resolved_base_components)
        values('${c.id}','Q-${point}','PROV-${publication}','${catalog}','${product}','${publication}','${legal}','${book}','${plan}','${version}',
          '${kind}','${energy}','SE3',5000,'2026-11-30',repeat('a',64),'v3_commercial_selection','gridex_contract_pricing_v6_selection',
          '{"selected_component_references":[],"price_option_reference":"fast","area_price_reference":"SE3","invoice_delivery_method":"email","site_count":1}',now()+interval '1 hour','fast','SE3','email',
          '[{"source_type":"fixed","weight_percent":100,"fixed_price_sek_per_kwh":${price / 100},"price_area":"SE3","label":"Fast pris"}]');
    `)
    await db.query(`insert into website_customer_applications(id,company_id,external_customer_id,status,payload,application_number)
      values($1,$2,$3,'processing',$4,$5)`, [application, c.id, point, JSON.stringify(body), number])
  } finally { await db.exec('set session_replication_role=origin') }
  const [publicOffer] = (await db.query<PublicContractOffer>('select * from canonical_public_contract_offers_v where company_id=$1 and id=$2', [c.id, offer])).rows
  const [websiteQuote] = (await db.query<WebsiteQuoteRecord>('select * from website_contract_quotes where company_id=$1 and quote_reference=$2', [c.id, rawBody.quote_reference])).rows
  expect(publicOffer).toBeDefined()
  const graph = await onboardCanonicalWebsiteCustomerGraph({
    client, body, rawBody, externalCustomerId: point, applicationRowId: application,
    applicationNumber: number, publicOffer, offerReference: rawBody.offer_reference, websiteQuote,
    readiness: assessWebsiteApplicationReadiness(body), legalVersions: [], structuredPoa: null,
    agreementAcceptedAt: '2026-11-01T10:00:00Z', idempotencyKey: number
  })
  const { customer_id: customer, site_id: site, metering_point_id: pointId, contract_id: contract, price_snapshot_id: snapshot } = graph.result
  expect((await db.query(`select q.status,q.consumed_application_id,a.contract_id,a.customer_id,a.customer_site_id,a.metering_point_id,
    c.customer_type,m.product_direction,s.id as snapshot,s.source,s.valid_from::text
    from website_customer_applications a join website_contract_quotes q on q.company_id=a.company_id and q.consumed_application_id=a.id
    join customers c on c.id=a.customer_id and c.company_id=a.company_id
    join metering_points m on m.id=a.metering_point_id and m.company_id=a.company_id
    join contract_price_snapshots s on s.contract_id=a.contract_id and s.company_id=a.company_id where a.company_id=$1 and a.id=$2`,
    [c.id, application])).rows).toEqual([{
      status: 'consumed', consumed_application_id: application, contract_id: contract,
      customer_id: customer, customer_site_id: site, metering_point_id: pointId, customer_type: kind,
      product_direction: energy, snapshot, source: 'website_customer_applications', valid_from: '2026-11-30'
    }])
  return { customer, site: site!, pointId: pointId!, contract: contract!, point, identity, reference: 'POA-' + number, version, snapshot: snapshot! }
}
