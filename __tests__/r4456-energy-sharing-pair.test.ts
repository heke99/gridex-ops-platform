// r4456: GD1, GD2, GD3, GD4, GD5, GD6, NY.66, SV.10
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const ports = vi.hoisted(() => ({ rpc: vi.fn(), guard: vi.fn(), selected: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminActionAccess: ports.guard }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: ports.selected }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: ports.rpc,
  auth: { getUser: async () => ({data:{user:{id:id(11)}}}) } }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))
const id = (n: number) => `31000000-0000-4000-8000-${String(n).padStart(12, '0')}`
let db: PGlite
beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  for (const n of [1,3]) await seedTwoTenants(db, { companyA: id(n), companyB: id(n+1), adminA: id(n+10), adminB: id(n+11) },
    ['ediel.energy_sharing.manage'])
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid
    where t.tgname='e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql','20261001015945_ediel_process_journal_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await applyForwardMigration(db,'20261229100000_ediel_production_company_settings')
  await applyForwardMigration(db,'20261231800000_ediel_rule_edition_energy_sharing_wrong_recipient')
  await applyForwardMigration(db,'20270120409999_energy_sharing_pair_reviews')
  await applyForwardMigration(db,'20270120410002_sharing_review_reason')
  await db.exec(`grant usage on schema auth to authenticated;
    create or replace function public.gridex_ediel_smode_now_v1() returns timestamptz language sql stable as $$
      select '2027-03-01 11:00Z'::timestamptz $$;`)
  await db.transaction(async tx => {
    await tx.exec('set local session_replication_role=replica')
    for (const n of [1,2,3]) await tx.exec(`
      insert into public.customers(id,company_id,customer_number) values ('${id(n+20)}','${id(n)}','K-${n}'),('${id(n+80)}','${id(n)}','M-${n}');
      insert into public.metering_points(id,company_id,customer_id,site_id,ediel_metering_point_id,metering_point_id) values
        ('${id(n+40)}','${id(n)}','${id(n+20)}',gen_random_uuid(),'735000000000000001','735000000000000001'),
        ('${id(n+50)}','${id(n)}','${id(n+80)}',gen_random_uuid(),'735000000000000002','735000000000000002');
      insert into public.energy_sharing_cases(id,company_id,customer_id,metering_point_id,status,notified_at,sharing_start_date,confirmed_at,created_by)
       values ('${id(n+30)}','${id(n)}','${id(n+20)}','735000000000000001','bekraftad','2027-01-02','2027-01-01','2027-01-03','${id(n+10)}');
      insert into public.energy_sharing_case_points(id,company_id,case_id,metering_point_id,point_type,share,valid_from,created_by) values
       ('${id(n+60)}','${id(n)}','${id(n+30)}','735000000000000001','inmatning',0.8,'2027-01-01','${id(n+10)}'),
       ('${id(n+70)}','${id(n)}','${id(n+30)}','735000000000000002','uttag',0.6,'2027-01-01','${id(n+10)}');`)
  })
},300_000)
afterAll(async () => db?.close())
const checks = { GD1:true, GD2:true, GD3:true, GD4:true, GD5:true, GD6:true }
const base = { share:'0.3',validFrom:'2027-01-01',validTo:'2027-02-28',networkStart:'2026-01-01',requestDay:'2027-01-03',
  decisionReason:'Ny anmälan styrker fördelningen',evidenceReference:'Granskad handling A',checks,revoked:false }
async function asUser<T>(actor: number, sql: string, params: unknown[] = []) {
  return db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({ sub:id(actor),role:'authenticated' })])
    await tx.exec('set local role authenticated')
    return (await tx.query<{r:T}>(sql,params)).rows[0].r
  })
}
const save = (n: number, patch: Record<string,unknown> = {}, actor = n+10, target = n+70) =>
  asUser<string>(actor,'select public.gridex_record_energy_sharing_pair_v1($1,$2,$3,$4,$5) r',
    [id(n),id(n+30),id(n+60),id(target),JSON.stringify({ ...base,...patch })])
const read = async (n: number, on = '2027-01-04') =>
  (await db.query<{ r: unknown }>('select gridex_production_settings.sharing_review_v1($1,$2,$3,$4,$5) r',
    [id(n),id(n+30),id(n+60),id(n+70),on])).rows[0].r

it('använder endast styrkt andel för rätt punktpar, bolag och dag', async () => {
  for (const n of [1,2,3]) {
    expect(await read(n)).toBeNull()
    const reviewId = await save(n, { share: '0.'+n })
    expect(await read(n,'2027-01-01')).toEqual({ reviewId,share:'0.'+n,external:false })
    expect(await read(n,'2027-02-28')).toEqual({ reviewId,share:'0.'+n,external:false })
    expect(await read(n,'2027-03-01')).toBeNull()
  }
  const changed = await save(1,{ share:'0.25',validFrom:'2027-02-01' })
  expect(await read(1)).toBeNull()
  expect(await read(1,'2027-02-03')).toEqual({ reviewId:changed,share:'0.25',external:false })
  await expect(save(1,{ revoked:true,reviewId:id(99),evidenceReference:'Återkallelse' })).rejects.toThrow('energy_sharing_review_missing')
  await save(1,{ revoked:true,reviewId:changed,evidenceReference:'Återkallelse' })
  expect(await read(1,'2027-02-03')).toBeNull()
  expect(await read(2)).toMatchObject({ share:'0.2' })
})

it('avvisar ofullständig prövning, saknade bevis, datumfel och andra bolags punkter', async () => {
  for (const key of Object.keys(checks)) await expect(save(1,{ checks:{...checks,[key]:false} })).rejects.toThrow(/energy_sharing_/)
  for (const patch of [{share:null},{share:'0'},{share:'1.01'},{share:'0.0000001'},{decisionReason:'  '},{decisionReason:null},{decisionReason:undefined},{evidenceReference:' '},
    {validFrom:'2026-12-31'},{validTo:'2026-12-31'},{networkStart:'2027-01-02'},{requestDay:'2026-12-31'},{requestDay:'2027-03-02'}])
    await expect(save(1,patch)).rejects.toThrow(/energy_sharing_/)
  await expect(save(1,{},12)).rejects.toThrow('energy_sharing_forbidden')
  await expect(save(1,{},11,72)).rejects.toThrow(/energy_sharing_/)
  await expect(asUser(11,'select 1 from gridex_production_settings.energy_sharing_pair_reviews')).rejects.toThrow(/permission denied/)
})

it('avvisar skyddad mottagare och låter inte en ändrad registeruppgift ärva gammal prövning', async () => {
  await save(2)
  await db.query("update public.energy_sharing_cases set updated_at=updated_at+interval '1 second' where company_id=$1",[id(2)])
  expect(await read(2)).toBeNull()
  await db.exec(`set session_replication_role=replica;
    insert into public.customer_protected_identities(company_id,customer_id) values ('${id(3)}','${id(83)}');
    set session_replication_role=origin;`)
  await expect(save(3)).rejects.toThrow('energy_sharing_forbidden')
})

it('visar enbart senaste prövning för eget bolag utan skyddshinder', async () => {
  const overview = (actor: number, company: number) => asUser<Record<string,unknown>[]>(actor,
    'select public.gridex_energy_sharing_pair_overview_v1($1,$2) r',[id(company),[id(31),id(32),id(33)]])
  const latest = await save(1)
  expect(await overview(11,1)).toEqual([expect.objectContaining({ decisionReason:base.decisionReason, decidedBy:id(11), decidedAt:expect.any(String),reviewId:latest,share:'0.3',caseId:id(31) })])
  await expect(overview(12,1)).rejects.toThrow('energy_sharing_forbidden')
  expect(await overview(13,3)).toEqual([])
})

it('visar separata punkter utan förvald andel och kontrollerar bolaget vid sparande', async () => {
  vi.stubGlobal('React',React)
  try {
    const { PairReview } = await import('@/app/admin/ediel/energy-sharing/PairReview')
    const { savePairReview } = await import('@/app/admin/ediel/energy-sharing/pair-review-actions')
    const html = renderToStaticMarkup(React.createElement(PairReview,{ companyId:id(1),caseId:id(31),reviews:[],
      points:['inmatning','uttag'].map((point_type,i) => ({ id:id(i+61),point_type,metering_point_id:'73500000000000000'+(i+1),
        valid_from:'2027-01-01',valid_to:null })) }))
    expect(html).toContain('uppmätt inmatning')
    expect(html).toContain('name="share"')
    expect(html).toContain('name="decisionReason"')
    expect(html).not.toMatch(/name="share"[^>]*value=/)
    const form = new FormData()
    const { checks, ...fields } = base
    for (const [k,v] of Object.entries({ ...fields, companyId:id(1),caseId:id(31),inputPointId:id(61),outputPointId:id(71),share:'0,3' }))
      if (v !== null) form.set(k,String(v))
    for (const key of Object.keys(checks)) form.set(key,'yes')
    ports.guard.mockResolvedValue({ companyId:id(1),userId:id(11) })
    ports.selected.mockResolvedValue(id(2))
    await expect(savePairReview(form)).rejects.toThrow()
    expect(ports.rpc).not.toHaveBeenCalled()
    ports.selected.mockResolvedValue(id(1))
    ports.rpc.mockResolvedValue({data:id(91),error:null})
    await expect(savePairReview(form)).rejects.toThrow('ok=1')
    expect(ports.rpc).toHaveBeenCalledWith('gridex_record_energy_sharing_pair_v1',expect.objectContaining({
      p_company_id:id(1),p_case_id:id(31),p_input_point_id:id(61),p_output_point_id:id(71),p_review:expect.objectContaining(base),
    }))
  } finally { vi.unstubAllGlobals() }
})

it('läser den styrkta fördelningen i en skrivskyddad transaktion även med kopplat nätunderlag', async () => {
  const reviewId = await save(1)
  await db.transaction(async tx => {
    await tx.exec(`set local session_replication_role=replica;
      insert into public.ediel_service_assignments(id,company_id,beneficiary_company_id,provider_actor_id,actor_profile_id,customer_id,dso_actor_id,
        environment,mode,purpose,object_ids,product_ids,field_sets,data_start,valid_from,status,scope_basis_version)
      values ('${id(125)}','${id(1)}','${id(4)}',gen_random_uuid(),gen_random_uuid(),'${id(21)}',gen_random_uuid(),
        'test','V','analys',array['735000000000000001'],array['8716867000030'],array['quantity'],'2026-01-01','2026-01-01','active',1);
      insert into public.energy_sharing_service_links(company_id,case_id,assignment_id,created_by)
       values ('${id(1)}','${id(31)}','${id(125)}','${id(11)}');
      insert into public.ediel_service_evidence(company_id,assignment_id,kind,source_reference,source_sha256,source_version,valid_from,
        status,approved_by,approved_at,approved_assignment_version,permission_network_contract_start)
       values ('${id(1)}','${id(125)}','dso_contract','Test',repeat('a',64),'1','2026-01-01',
         'verified','${id(11)}',now(),1,'2026-01-01')`)
  })
  await db.exec('begin read only')
  try {
    expect((await db.query('show transaction_read_only')).rows).toEqual([{transaction_read_only:'on'}])
    expect(await read(1)).toEqual({reviewId,share:'0.3',external:false})
    expect(await read(1,'2027-03-01')).toBeNull()
  } finally { await db.exec('rollback') }
})
