// Tillägg till provstacken för mottagen Z04D: ett verifierat nätföretag och en förbrukningskund med
// leverans. Nätföretagets underlag går genom de riktiga funktionerna för arkivering och granskning.
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { NETWORK, id, type Company } from './supplyReceptionStack'

const DSO = id(70), REVIEWER = 60, SECRET = Buffer.alloc(32, 47)
export const CONSUMPTION = '735123456789012352', IDENTITY = '199001011234'
const quietly = (db: PGlite, sql: string) => db.exec(`set session_replication_role = replica; ${sql}; set session_replication_role = origin;`)

export async function seedNetworkCompany(db: PGlite) {
  // Kundens sammanfattning räknas om i en trigger längst in i kedjan. PGlite har för liten stack för det djupet
  // ("memory access out of bounds"). Allt annat på tabellen körs, och Postgres i nativeproven kör även den här.
  await db.exec('alter table customer_sites disable trigger trg_customer_sites_refresh_process_summary')
  // Registret som händelsetabellens spärr slår upp i fylls av migreringen, inte av schemafångsten.
  await db.exec(readFileSync('supabase/migrations/20261001012305_ediel_customer_record_class_retention.sql', 'utf8').match(/^INSERT INTO gridex_ediel_retention\.record_class_catalog[\s\S]*?;$/m)![0].replace(/;$/, ' on conflict do nothing;'))
  await quietly(db, `insert into platform_market_actors(id,name,status) values ('${DSO}','Synthetic network','active');
    insert into platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values ('${DSO}','EdielId','${NETWORK}',true);
    insert into platform_actor_roles(actor_id,actor_role,is_active) values ('${DSO}','grid_owner',true)`)
}

/** Bolagets eget, granskade underlag om nätföretaget. Uppladdare och granskare är olika personer. */
export async function qualifyNetwork(db: PGlite, c: Company, n: number) {
  const reviewer = id(REVIEWER + n), key = randomUUID(), representation = randomUUID(), hash = createHash('sha256').update('synthetic').digest('hex')
  const keys = ['communication.read', 'communication.write', 'customers.read', 'customers.write', 'contracts.read', 'contracts.write', 'ediel.network_registry.review']
  const list = keys.map(k => `'${k}'`).join(',')
  await quietly(db, `update companies set legal_name='Synthetic legal ${n}', org_number='55667700${n}${n}' where id='${c.id}';
    insert into permissions(key,name,is_active) select k,k,true from unnest(array[${list}]) k on conflict do nothing;
    insert into auth.users(id,email,email_confirmed_at) values ('${reviewer}','${reviewer}@example.invalid',now());
    insert into user_profiles(id,email,user_status) values ('${reviewer}','${reviewer}@example.invalid','active');
    insert into company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at,role_key) values ('${c.id}','${reviewer}','company_admin','active',true,now(),'company_admin');
    insert into user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
      select u.id,'${c.id}',p.id,p.key,'allow','active',true from permissions p, (values ('${reviewer}'::uuid),('${c.actor}'::uuid)) u(id)
      where p.key in (${list}) and not exists(select from user_permissions x where x.user_id=u.id and x.company_id='${c.id}' and x.permission_key=p.key);
    insert into gridex_network_registry_sources.issuer_keys(id,company_id,environment,network_actor_id,registry_version,legal_authority_reference,legal_authority_hash,receipt_signing_key,valid_from,valid_to)
      values ('${key}','${c.id}','test','${DSO}','SYNTHETIC REGISTRY','SYNTHETIC AUTHORITY','${hash}',decode('${SECRET.toString('hex')}','hex'),'2020-01-01','2099-01-01');
    insert into gridex_network_registry_sources.representations(id,company_id,environment,issuer_key_id,network_actor_id,legal_authority_reference,legal_authority_hash,valid_from,valid_to)
      values ('${representation}','${c.id}','test','${key}','${DSO}','SYNTHETIC REPRESENTATION','${hash}','2020-01-01','2099-01-01')`)
  const clause = { locator: 'page 1', quote: 'Synthetic registry confirms the network identity.' }
  const bytes = Buffer.from(`%PDF-1.7\n${c.key}\n${clause.quote}\n%%EOF`), sourceHash = createHash('sha256').update(bytes).digest('hex')
  const scope = { environment: 'test', networkActorId: DSO, validFrom: '2020-01-01T00:00:00Z', validUntil: '2098-01-01T00:00:00Z' }
  const service = <R,>(sql: string, params: unknown[]) => db.transaction(async tx => {
    await tx.exec('set local role service_role')
    return (await tx.query<{ r: R }>(sql, params)).rows[0].r
  })
  const claims = (await db.query<{ r: unknown }>('select gridex_network_registry_sources.claims_v1($1,$2::jsonb) r', [c.id, JSON.stringify(scope)])).rows[0].r
  const payload = Buffer.from(JSON.stringify({ format: 'ediel_network_registry_receipt_v1', receiptId: randomUUID(), claims, sourceHash, sourceReference: 'SYNTHETIC', sourceVersion: '1',
    registryVersion: 'SYNTHETIC REGISTRY', clause, issuedAt: '2020-01-02T00:00:00Z', expiresAt: '2098-06-01T00:00:00Z' }))
  const artifact = await service<{ artifactId: string; claimsHash: string; missing: string[] }>('select ediel_archive_network_registry_source_v1($1,$2,$3::jsonb) r', [c.id, c.actor, JSON.stringify({ ...scope,
    source: { bytesBase64: bytes.toString('base64'), mimeType: 'application/pdf', reference: 'SYNTHETIC', version: '1' },
    issuerReceipt: { keyId: key, representationId: representation, payloadBase64: payload.toString('base64'), signatureHex: createHmac('sha256', SECRET).update(payload).digest('hex') } })])
  const review = await service<{ status: string }>('select ediel_review_network_registry_source_v1($1,$2,$3,$4::jsonb) r', [c.id, reviewer, artifact.artifactId,
    JSON.stringify({ sourceHash, claimsHash: artifact.claimsHash, decision: 'approve', reason: 'Synthetic separate review', clause })])
  if (review.status !== 'authorized') throw new Error(`network not authorized: ${JSON.stringify([artifact, review])}`)
}

export type Customer = { customer: string; site: string; point: string; period: string }
/** Förbrukningskund med anläggning och leverans. Avtal saknas med avsikt: mottagningsplikten kräver inget. */
export async function consumptionCustomer(db: PGlite, c: Company, facility: string,
  { identity = IDENTITY, status = 'active', from = '2026-01-01', to = null as string | null, direction = 'consumption', grid = NETWORK } = {}): Promise<Customer> {
  // Samma person är en och samma kund hos bolaget, även med flera anläggningar.
  const known = (await db.query<{ id: string }>('select id from customers where company_id=$1 and personal_number=$2', [c.id, identity])).rows[0]?.id
  const own: Customer = { customer: known ?? randomUUID(), site: randomUUID(), point: randomUUID(), period: randomUUID() }
  await quietly(db, `${known ? '' : `insert into customers(id,company_id,customer_type,first_name,last_name,full_name,personal_number,status) values ('${own.customer}','${c.id}','private','Synthetic','Customer','Synthetic Customer','${identity}','active');`}
    insert into customer_sites(id,company_id,customer_id,site_name,facility_id,site_type,status) values ('${own.site}','${c.id}','${own.customer}','Hem','${facility}','consumption','active');
    insert into metering_points(id,company_id,customer_id,site_id,meter_point_id,metering_point_id,site_facility_id,ediel_metering_point_id,status,measurement_type,product_direction,grid_area_code,grid_owner_ediel_id,grid_owner_id)
      values ('${own.point}','${c.id}','${own.customer}','${own.site}','${facility}','${facility}','${facility}','${facility}','active','${direction}','${direction}','TES','${grid}','${c.grid}');
    insert into customer_supply_periods(id,company_id,customer_id,metering_point_id,status,start_date,end_date,source)
      values ('${own.period}','${c.id}','${own.customer}','${own.point}','${status}','${from}',${to ? `'${to}'` : 'null'},'synthetic')`)
  return own
}
