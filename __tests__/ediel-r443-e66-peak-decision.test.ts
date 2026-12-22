// r443: R04, AV10
// Avtalsvillkor, DGI-behörighet och operatörens beslut för separat maxeffekt i E66.
// Åtgärderna, sidan, tjänsten och SQL-funktionerna är verkliga: supabase/schema.sql
// plus 20261223510000 i PGlite, med supabase-js som klient. Utbytt gräns: inloggningen
// (guards), Nexts omdirigering och fyra registerprövningar med egna prov (mottagningens
// rollkvitto, uppdragets bedömning, Z14-källans aktualitet och tillståndets partskoppling).
import type { PGlite } from '@electric-sql/pglite'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommittedCall } from './helpers/committedServiceBridge'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const io = vi.hoisted(() => ({ db: null as unknown as PGlite, calls: [] as CommittedCall[], user: '', company: '', permissions: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { committedServiceClient } = await import('./helpers/committedServiceBridge')
  return { supabaseService: committedServiceClient(() => io.db, io.calls) }
})
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) } }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => title }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: async () => io.permissions.includes('metering.write') }))
vi.mock('@/lib/admin/guards', () => {
  const access = async () => ({ userId: io.user, companyId: io.company, permissions: io.permissions, isAdmin: true, isPlatformAdmin: false })
  return { requireAdminPageAccess: access, requireAdminActionAccess: access, requireCompanyOperationalActionAccess: access }
})

import { decideE66PeakAction, registerE66Av10TermsAction, revokeE66Av10TermsAction } from '@/app/admin/ediel/e66-peak-reviews/actions'
import E66PeakReviewsPage from '@/app/admin/ediel/e66-peak-reviews/page'
import { av10Period, listE66PeakReviews } from '@/lib/ediel/utilts/e66PeakReview'
import { applyForwardMigration } from './helpers/forwardMigration'

const uid = (n: number) => `6e000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const alfa = uid(0xa), beta = uid(0xb), operatorA = uid(0xa1), readerA = uid(0xa2), operatorB = uid(0xb1)
const gridActor = uid(0x90), actorA = uid(0x91), actorB = uid(0x92), profileA = uid(0x93)
const pointA = '735999260731000007', pointB = '735999260731000014', grid = '91100', legalA = '55001', legalB = '55002'
const customerA = uid(0xa3), siteA = uid(0xa4), meterA = uid(0xa5), ownerA = uid(0xa6), customerB = uid(0xb3), siteB = uid(0xb4), meterB = uid(0xb5), ownerB = uid(0xb6)
const peakSource = uid(0x101), timedSource = uid(0x102), dgiSource = uid(0x103), foreign = uid(0x104)
const queue = uid(0x105)

function wire(o: { app: string; legal: string; point: string; timed?: boolean; peakFirst?: boolean }) {
  const head = ["UNB+UNOC:3+" + grid + ":ZZ+" + o.legal + ":ZZ+260701:0800+IR1++" + o.app, 'UNH+1+UTILTS:D:02B:UN:E5SE5A', 'BGM+E66+DOC1+9+AB',
    'DTM+137:202607010800:203', 'DTM+735:?+0100:406', 'NAD+MS+' + grid + ':SVK:260', 'NAD+MR+' + o.legal + ':SVK:260', 'NAD+' + o.app.split('-')[1]]
  const ide = (id: string, product: string, unit: string, quantity: string[]) => ['IDE+24+' + id, 'LOC+172+' + o.point + '::9',
    'LIN+++' + product + ':::9', 'DTM+324:202606010000202607010000:719', 'MEA+AAZ++' + unit, 'SEQ++1', ...quantity]
  const peak = ide('PEAK1', '8716867000016', 'KWT', ['QTY+42:7.5', ...(o.timed ? ['DTM+597:202606151400:203'] : [])])
  const energy = ide('ENERGY1', '8716867000030', 'KWH', ['QTY+136:500'])
  const body = [...head, ...(o.peakFirst ? [...peak, ...energy] : [...energy, ...peak])]
  return [...body, `UNT+${body.length}+1`, 'UNZ+1+IR1'].map(s => s + "'").join('')
}

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries({ environment: 'test', ...values })) data.set(key, value)
  return data
}
async function target(action: Promise<unknown>): Promise<string> {
  try { await action } catch (error) {
    const url = (error as { url?: string }).url
    if (url) return new URL(url, 'https://x').search
    throw error
  }
  throw new Error('no redirect')
}
const terms = (o: Record<string, string> = {}) => registerE66Av10TermsAction(form({ object_id: pointA, role: 'DDQ', product: 'E66-peak',
  valid_from: '2026-01-01', valid_through: '', source_reference: 'AV10-ALFA-1', ...o }))
const decide = (source: string, decision: string, o: Record<string, string> = {}) =>
  decideE66PeakAction(form({ source_id: source, decision, reason: 'Avtalet är kontrollerat', previous_id: '', ...o }))
const asUser = (user: string, company: string, permissions = ['metering.read', 'metering.write']) => { io.user = user; io.company = company; io.permissions = permissions }
const own = (source?: string) => listE66PeakReviews({ companyId: io.company, environment: 'test', actorUserId: io.user }, source)
const rows = async <T>(sql: string, args: unknown[] = []) => (await io.db.query<T>(sql, args)).rows
// The sealed originals, the energy value and every message around them.
const untouched = () => rows(`select (select count(*)::int from public.ediel_messages) messages,
  (select jsonb_agg(v.value_kwh order by v.id) from public.metering_values v) energy,(select count(*)::int from public.billing_underlays) bills`)

beforeAll(async () => {
  io.db = await createFullCanonicalDatabase()
  const db = io.db
  await applyForwardMigration(db, '20261223510000_ediel_e66_av10_peak_decision')
  await db.exec('alter role service_role with bypassrls')
  await db.exec(`
    create table public.r443_contexts(source_id uuid primary key, ctx jsonb);
    create or replace function gridex_ediel_ack_replay.require_current_source_role_v2(c uuid, env text, source_id uuid) returns jsonb language plpgsql security definer set search_path to pg_catalog as $$
    declare found_ctx jsonb; begin select x.ctx into found_ctx from public.r443_contexts x where x.source_id=require_current_source_role_v2.source_id and x.ctx->>'companyId'=c::text and x.ctx->>'environment'=env;
      if found_ctx is null then raise exception 'ediel_ack_current_captured_role_unavailable' using errcode='42501'; end if; return found_ctx; end $$;
    create or replace function public.ediel_service_assignment_assessment_v1(p_provider_company_id uuid, p_assignment_id uuid) returns jsonb language sql as $$ select '{"status":"authorized"}'::jsonb $$;
    create or replace function public.ediel_permission_source_is_current_v1(p_company_id uuid, p_permission_id uuid, p_source_z14_message_id uuid) returns boolean language sql stable as $$ select true $$;
    create or replace function gridex_service_administration.permission_matches_assignment_v1(a public.ediel_service_assignments, p public.metering_permissions) returns boolean language sql as $$ select a.customer_id=p.customer_id $$;`)
  await db.exec('alter table public.metering_points disable trigger e035_process_after_write')
  await db.exec('set session_replication_role = replica')
  await db.query(`insert into auth.users(id,email_confirmed_at) select unnest($1::uuid[]),now()`, [[operatorA, readerA, operatorB]])
  await db.query(`insert into public.user_profiles(id,user_status) select unnest($1::uuid[]),'active'`, [[operatorA, readerA, operatorB]])
  await db.query(`insert into public.companies(id,name,status) values($1,'ALFA','active'),($2,'BETA','active')`, [alfa, beta])
  await db.query(`insert into public.company_memberships(company_id,user_id,membership_role,status,is_active,accepted_at) values
    ($1,$2,'member','active',true,now()),($1,$3,'member','active',true,now()),($4,$5,'member','active',true,now())`, [alfa, operatorA, readerA, beta, operatorB])
  await db.exec(`insert into public.permissions(key,name) values('metering.read','r'),('metering.write','w') on conflict do nothing`)
  await db.query(`insert into public.user_permissions(user_id,company_id,permission_id,permission_key,effect,status,is_active)
    select m.u,m.c,p.id,p.key,'allow','active',true from (values($1::uuid,$2::uuid,true),($3,$2,false),($4,$5,true)) m(u,c,w)
    join public.permissions p on p.key='metering.read' or (p.key='metering.write' and m.w)`, [operatorA, alfa, readerA, operatorB, beta])
  await db.query(`insert into public.platform_actor_identifiers(actor_id,identifier_type,identifier_value,is_verified) values($1,'EdielId',$2,true)`, [gridActor, grid])
  await db.query(`insert into public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from) values
    ($1,'test',$2,'EdielId',$3,'2025-01-01'),($4,'test',$5,'EdielId',$6,'2025-01-01')`, [alfa, actorA, legalA, beta, actorB, legalB])
  await db.query(`insert into public.tenant_actor_roles(company_id,environment,actor_id,role_code,valid_from) values
    ($1,'test',$2,'electricity_supplier','2025-01-01'),($1,'test',$2,'energy_service_company','2025-01-01'),($3,'test',$4,'electricity_supplier','2025-01-01')`, [alfa, actorA, beta, actorB])
  await db.query(`insert into public.grid_owners(id,company_id,name,ediel_id,environment,is_active,platform_market_actor_id,owner_code) values
    ($1,$2,'Synthetic grid','${grid}','test',true,$3,'${grid}'),($4,$5,'Synthetic grid','${grid}','test',true,$3,'${grid}')`, [ownerA, alfa, gridActor, ownerB, beta])
  await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,metering_point_id,meter_point_id,ediel_metering_point_id)
    values($1,$2,$3,$4,$4,$5,$6,$6,$6)`, [meterA, alfa, customerA, siteA, ownerA, pointA])
  // Varje mätpunkt hör till kundens anläggning; mätvärdet läses vid periodens slut (NOT NULL i produktionen).
  await db.query(`insert into public.metering_points(id,company_id,customer_id,site_id,customer_site_id,grid_owner_id,metering_point_id,meter_point_id) values($1,$2,$3,$6,$6,$4,$5,$5)`,
    [meterB, beta, customerB, ownerB, pointB, siteB])
  const add = async (id: string, company: string, role: string, raw: string, app: string, report: unknown) => {
    await db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,application_reference,raw_payload,validation_report,message_received_at)
      values($1,$2,'test','inbound','edifact','UTILTS','E66',$3,$4,$5::jsonb,'2026-07-02T08:00:00Z')`, [id, company, app, raw, JSON.stringify(report)])
    await db.query('insert into public.r443_contexts values($1,$2::jsonb)', [id, JSON.stringify({ companyId: company, environment: 'test', family: 'UTILTS', code: 'E66',
      actorRole: role, legalEdielId: company === alfa ? legalA : legalB, legalActorId: company === alfa ? actorA : actorB, applicationReference: app, facts: { profile: { id: profileA } } })])
  }
  const held = { utiltsRuntime: { manualReviewReason: 'AV10' } }
  await add(peakSource, alfa, 'electricity_supplier', wire({ app: '23-DDQ-E66-S', legal: legalA, point: pointA }), '23-DDQ-E66-S', held)
  await add(timedSource, alfa, 'electricity_supplier', wire({ app: '23-DDQ-E66-S', legal: legalA, point: pointA, timed: true, peakFirst: true }), '23-DDQ-E66-S', held)
  await add(dgiSource, alfa, 'energy_service_company', wire({ app: '23-DGI-E66-T', legal: legalA, point: pointA }), '23-DGI-E66-T', held)
  await add(foreign, beta, 'electricity_supplier', wire({ app: '23-DDQ-E66-S', legal: legalB, point: pointB }), '23-DDQ-E66-S', held)
  // The durable queue marks its hold in its own table, not in the report.
  await add(queue, alfa, 'electricity_supplier', wire({ app: '23-DDQ-E66-S', legal: legalA, point: pointA }), '23-DDQ-E66-S', {})
  await db.query(`insert into gridex_e66_intake.separate_peak_holds(source_id,company_id,environment,mailbox_id,reception_id,payload_sha256,profile_checksum,actor_id,lease_token,assessment_id,transaction_id,energy_transaction_id)
    values($1,$2,'test',$1,$1,repeat('a',64),repeat('b',64),$3,$1,$1,'PEAK1','ENERGY1')`, [queue, alfa, operatorA])
  await db.query(`insert into public.metering_values(company_id,customer_id,site_id,metering_point_id,source_ediel_message_id,period_start,period_end,read_at,value_kwh)
    values($1,$2,$3,$4,$5,'2026-05-31T23:00:00Z','2026-06-30T23:00:00Z','2026-06-30T23:00:00Z',500)`, [alfa, customerA, siteA, meterA, peakSource])
  await db.query(`insert into public.ediel_inbound_business_decisions(company_id,ediel_message_id,message_family,message_code,decision_status,matched_metering_point_id) values($1,$2,'UTILTS','E66','pending_review',$3)`, [alfa, peakSource, meterA])
  await db.exec('set session_replication_role = origin')
}, 180_000)
afterAll(() => io.db?.close())
beforeEach(() => {
  io.calls.length = 0
  asUser(operatorA, alfa)
})

describe('AV10 för E66 (R04)', () => {
  it('läser båda serierna ur originalet i båda ordningarna och håller dem utan eget avtal', async () => {
    const all = await own()
    expect(all.map(r => r.sourceId).sort()).toEqual([peakSource, timedSource, dgiSource, queue].sort())
    const find = (id: string) => all.find(r => r.sourceId === id)!
    expect(find(peakSource)).toMatchObject({ status: 'held', missing: ['agreement'], transactionId: 'PEAK1', energyTransactionId: 'ENERGY1',
      observations: [{ kw: '7.5', at: null }], meteringPointId: meterA, customerId: customerA, decision: null,
      series: { product: 'E66-peak', role: 'DDQ', actor: grid, legalPartyId: legalA, objectId: pointA, start: '2026-05-31T23:00:00Z', end: '2026-06-30T23:00:00Z' } })
    expect(find(timedSource)).toMatchObject({ series: { product: 'E66-timed-peak' }, observations: [{ kw: '7.5', at: '2026-06-15T13:00:00Z' }] })
    expect(find(queue)).toMatchObject({ status: 'held', series: { product: 'E66-peak' } })
    expect(find(dgiSource).missing).toEqual(['agreement', 'permission'])
  }, 30_000)

  it('ett annat bolags avtal ger ingen träff och godkännandet nekas utan verkan', async () => {
    asUser(operatorB, beta)
    expect(await target(terms({ object_id: pointB, source_reference: 'AV10-BETA-1' }))).toContain('ok=registered')
    expect((await own(foreign))[0]).toMatchObject({ status: 'matched', series: { companyId: beta } })
    asUser(operatorA, alfa)
    const before = await untouched()
    expect((await own(peakSource))[0]).toMatchObject({ status: 'held', missing: ['agreement'], terms: [] })
    expect(await target(decide(peakSource, 'approved'))).toContain('error=e66_peak_not_agreed')
    expect(io.calls.some(c => c.name === 'gridex_decide_e66_peak_v1')).toBe(false)
    // Även ett direkt anrop till databasen stoppas.
    await expect(io.db.query(`select public.gridex_decide_e66_peak_v1($1,'test',$2,$3,'approved','x')`, [alfa, operatorA, peakSource])).rejects.toThrow('e66_peak_not_agreed')
    expect(await rows('select id from gridex_e66_intake.separate_peak_decisions')).toEqual([])
    expect(await untouched()).toEqual(before)
  }, 30_000)

  it('kräver villkor för rätt effekttyp och hela perioden i svensk normaltid', async () => {
    expect(av10Period('2026-06-01', '2026-06-30')).toEqual({ validFrom: '2026-06-01T00:00:00+01:00', validTo: '2026-07-01T00:00:00+01:00' })
    expect(() => av10Period('2026-02-30', null)).toThrow('e66_av10_terms_invalid')
    expect(await target(terms({ product: 'E66-timed-peak', source_reference: 'AV10-TID' }))).toContain('ok=registered')
    expect((await own(peakSource))[0]).toMatchObject({ status: 'held', missing: ['agreement'] })
    expect((await own(timedSource))[0]).toMatchObject({ status: 'matched' })
    expect(await target(terms({ valid_through: '2026-06-29', source_reference: 'AV10-KORT' }))).toContain('ok=registered')
    const short = (await own(peakSource))[0]
    expect(short).toMatchObject({ status: 'held', missing: ['agreement'] })
    const id = String(short.terms.find(t => t.reference === 'AV10-KORT')!.agreementId)
    expect(await target(terms({ source_reference: 'AV10-DUBBEL' }))).toContain('error=e66_av10_terms_overlap')
    expect(await target(revokeE66Av10TermsAction(form({ agreement_id: id, reason: 'Fel slutdatum' })))).toContain('ok=revoked')
    expect(await target(terms({ valid_through: '2026-06-30' }))).toContain('ok=registered')
    expect((await own(peakSource))[0]).toMatchObject({ status: 'matched', missing: [], agreementId: expect.any(String) })
  }, 30_000)

  it('sparar beslutet en gång, låter det ändras och rör varken energi, kvittens eller faktura', async () => {
    const before = await untouched()
    expect(await target(decide(peakSource, 'approved'))).toContain('ok=approved')
    expect(await target(decide(peakSource, 'approved'))).toContain('ok=approved') // samma formulär igen
    const saved = await rows<{ id: string; decision: string; agreement_id: string; previous_id: string | null }>(
      'select id,decision,agreement_id,previous_id from gridex_e66_intake.separate_peak_decisions where source_id=$1', [peakSource])
    expect(saved).toEqual([{ id: expect.any(String), decision: 'approved', agreement_id: expect.any(String), previous_id: null }])
    expect(await rows('select decision_status,metadata->\'e66PeakDecision\'->>\'decision\' d from public.ediel_inbound_business_decisions where ediel_message_id=$1', [peakSource]))
      .toEqual([{ decision_status: 'ready_to_answer', d: 'approved' }])
    // En inaktuell sida kan inte skriva över beslutet.
    expect(await target(decide(peakSource, 'rejected', { reason: 'Ny prövning' }))).toContain('error=e66_peak_decision_changed')
    expect(await target(decide(peakSource, 'rejected', { reason: 'Ny prövning', previous_id: saved[0].id }))).toContain('ok=rejected')
    expect((await own(peakSource))[0].decision).toMatchObject({ decision: 'rejected', reason: 'Ny prövning', decidedBy: operatorA })
    await expect(io.db.query('update gridex_e66_intake.separate_peak_decisions set reason=$1', ['x'])).rejects.toThrow()
    expect(await rows(`select action,count(*)::int n from public.audit_logs where company_id=$1 and entity_type='e66_peak_decision' group by 1 order by 1`, [alfa]))
      .toEqual([{ action: 'e66_peak_approved', n: 1 }, { action: 'e66_peak_rejected', n: 1 }])
    expect(await untouched()).toEqual(before)
  }, 30_000)

  it('DGI kräver också aktuell behörighet för just effektserien', async () => {
    expect(await target(terms({ role: 'DGI', source_reference: 'AV10-DGI' }))).toContain('ok=registered')
    expect((await own(dgiSource))[0]).toMatchObject({ status: 'held', missing: ['permission'], permission: null })
    expect(await target(decide(dgiSource, 'approved'))).toContain('error=e66_peak_not_agreed')
    const [assignment, link, permission, grant, z14] = [1, 2, 3, 4, 5].map(n => uid(0x200 + n))
    await io.db.exec('set session_replication_role = replica')
    const span = `'2026-01-01','2026-12-31'`
    await io.db.query(`insert into public.ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,environment,mode,purpose,object_ids,product_ids,field_sets,data_start,data_end,valid_from,valid_to,status,scope_basis_version)
      values($1,$2,$3,$4,$5,$6,$7,'test','V','analys',$8,array['8716867000016','8716867000030'],array['quantity'],${span},'2026-01-01','2030-01-01','active',1)`,
    [assignment, alfa, beta, actorA, profileA, customerA, gridActor, [pointA]])
    await io.db.query('insert into public.ediel_assignment_permission_links(id,company_id,assignment_id,permission_id) values($1,$2,$3,$4)', [link, alfa, assignment, permission])
    await io.db.query(`insert into public.metering_permissions(id,company_id,customer_id,status,inbound_z14_message_id) values($1,$2,$3,'active',$4)`, [permission, alfa, customerA, z14])
    await io.db.query(`insert into public.ediel_messages(id,company_id,environment,direction,message_family,message_code) values($1,$2,'test','inbound','PRODAT','Z14')`, [z14, alfa])
    await io.db.query(`insert into public.metering_permission_sites(company_id,metering_permission_id,customer_id,facility_id,status,start_at,metadata) values($1,$2,$3,$4,'active','2026-01-01',$5::jsonb)`,
      [alfa, permission, customerA, pointA, JSON.stringify({ source: 'inbound_prodat_z14', edielMessageId: z14, mode: 'S17', product: '8716867000016' })])
    // Endast energiprodukten: ingen behörighet för maxeffekten.
    await io.db.query(`insert into public.ediel_data_access_grants(id,company_id,beneficiary_company_id,assignment_id,permission_link_id,object_ids,product_ids,fields,purpose,data_start,data_end,valid_from,valid_to,status)
      values($1,$2,$3,$4,$5,$6,array['8716867000030'],array['quantity'],'analys',${span},'2026-01-01','2030-01-01','active')`, [grant, alfa, beta, assignment, link, [pointA]])
    expect((await own(dgiSource))[0].missing).toEqual(['permission'])
    await io.db.query(`update public.ediel_data_access_grants set product_ids=array['8716867000016','8716867000030'] where id=$1`, [grant])
    await io.db.exec('set session_replication_role = origin')
    expect((await own(dgiSource))[0]).toMatchObject({ status: 'matched', permission: grant })
    await io.db.exec('set session_replication_role = replica')
    await io.db.query(`update public.ediel_data_access_grants set status='revoked',revoked_at=now() where id=$1`, [grant])
    await io.db.exec('set session_replication_role = origin')
    expect(await target(decide(dgiSource, 'approved'))).toContain('error=e66_peak_not_agreed')
    expect(await target(decide(dgiSource, 'rejected'))).toContain('ok=rejected')
  }, 30_000)

  it('släpper varken in ett annat bolag, en läsande användare eller en direkt klient', async () => {
    asUser(operatorB, beta)
    expect((await own()).map(r => r.sourceId)).toEqual([foreign])
    expect(await own(peakSource)).toEqual([])
    expect(await target(decide(peakSource, 'rejected'))).toContain('error=e66_peak_review_not_found')
    asUser(operatorB, alfa)
    await expect(own()).rejects.toThrow('e66_peak_operator_required')
    asUser(readerA, alfa, ['metering.read'])
    expect((await own()).length).toBe(4)
    expect(await target(decide(timedSource, 'approved'))).toContain('error=e66_peak_operator_required')
    expect(await target(terms())).toContain('error=e66_peak_operator_required')
    expect(await rows(`select r,bool_or(has_function_privilege(r,p.oid,'EXECUTE')) x from pg_proc p,unnest(array['anon','authenticated']) r
      where p.proname in ('gridex_read_e66_peak_reviews_v1','gridex_decide_e66_peak_v1','gridex_register_e66_av10_terms_v1','gridex_revoke_e66_av10_terms_v1') group by r order by r`))
      .toEqual([{ r: 'anon', x: false }, { r: 'authenticated', x: false }])
  }, 30_000)

  it('sidan visar prövning och beslut och ger läsaren inga formulär', async () => {
    const page = async () => renderToStaticMarkup(await E66PeakReviewsPage({ searchParams: Promise.resolve({ environment: 'test', error: 'e66_peak_not_agreed' }) }))
    const html = await page()
    expect(html).toContain('Punkt ' + pointA)
    expect(html).toContain('2026-06-01 00:00 till 2026-07-01 00:00')
    expect(html).toContain('Eget tilläggsavtal täcker punkten och hela perioden.')
    expect(html).toContain('Maxeffekten kan inte godkännas.')
    expect(html).toContain('Avslagen')
    expect(html).not.toContain(pointB)
    asUser(readerA, alfa, ['metering.read'])
    const reader = await page()
    expect(reader).toContain('Punkt ' + pointA)
    expect(reader).not.toContain('<form')
  }, 30_000)
})
