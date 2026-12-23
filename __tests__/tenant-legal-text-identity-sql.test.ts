// AVT-001, 002, 003, 004, 007, 008, 040, 042, 052 against the complete exported schema.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

const migration = (file: string) => readFileSync(`supabase/migrations/${file}`, 'utf8')
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1)
const B = id(2)
const ACTOR = id(3)
const MIX = id(10)
const OTHER = id(11)
const B_PRODUCT = id(12)
const V = { mixPrivate: id(20), mixBusiness: id(21), other: id(22), b: id(23) }
const MODULE = 'billing_terms'

let db: PGlite
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]
const scalar = async <T>(sql: string, params: unknown[] = []) => Object.values((await one<Record<string, T>>(sql, params)) ?? {})[0] as T

const createOverride = (input: { company?: string; module?: string; mode?: string; version: string; title?: string; body?: string; publish?: boolean }) =>
  scalar<string>('select public.gridex_create_tenant_legal_override($1,$2,$3,$4,$5,$6,$7,$8)', [
    input.company ?? A, input.module ?? MODULE, input.mode ?? 'replacement', input.version,
    input.title ?? 'Fakturavillkor', input.body ?? '20 dagar', input.publish ?? false, ACTOR])
const createTemplate = (module: string, version: string, body: string, publish = false) =>
  scalar<string>('select public.gridex_create_legal_template_version($1,$2,$3,$4,$5,$6)', [module, version, 'Standard', body, publish, ACTOR])
const overrideRow = (rowId: string) => one<{ status: string; legal_mode: string; locked_at: string | null }>(
  'select * from public.tenant_legal_overrides where id=$1', [rowId])
const templateRow = (rowId: string) => one<{ status: string; locked_at: string | null; version_number: number }>(
  'select * from public.legal_template_versions where id=$1', [rowId])
const apply = (input: {
  company?: string; choice: string; products?: string[]; customerType?: string | null; version?: string; title?: string; body?: string
  base?: string | null; original?: string | null; validFrom?: string | null
}) => scalar<Record<string, unknown>>('select public.gridex_apply_tenant_legal_choice_v1($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [
  input.company ?? A, MODULE, input.choice, input.products ?? [], input.customerType ?? null, input.validFrom ?? null,
  input.version ?? null, input.title ?? null, input.body ?? null, input.base ?? null, input.original ?? null, ACTOR])
async function bundle(company: string, version: string) {
  const bundleId = await scalar<string>('select public.gridex_materialize_legal_bundle_version($1,$2,null,$3)', [company, version, ACTOR])
  const row = await one<{ unresolved_variables: string[] }>('select * from public.legal_bundle_versions where id=$1', [bundleId])
  const doc = await one<{ title: string; rendered_body: string; tenant_legal_override_id: string | null }>(
    'select * from public.legal_bundle_version_documents where legal_bundle_version_id=$1 and module_key=$2', [bundleId, MODULE])
  return { id: bundleId, unresolved: row.unresolved_variables, doc }
}
const standardId = () => scalar<string>(
  `select v.id from public.legal_template_versions v join public.legal_templates t on t.id=v.legal_template_id
   where t.module_key=$1 and v.status='published' order by v.version_number desc limit 1`, [MODULE])

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec(`
    set check_function_bodies = on;
    set session_replication_role = replica;
    insert into public.companies(id, name) values ('${A}','Bolag A'),('${B}','Bolag B');
    insert into public.tenant_legal_profiles(company_id, legal_name) values ('${A}','Bolag A AB'),('${B}','Bolag B AB');
    insert into public.legal_templates(module_key, name) values ('${MODULE}','Fakturavillkor'),('price_terms','Prisvillkor')
      on conflict (module_key) do nothing;
    delete from public.legal_template_versions;
    insert into public.contract_products(id, product_code, name, product_category, company_id) values
      ('${MIX}','mix','Mix Fast','electricity','${A}'),('${OTHER}','rorligt','Rörligt','electricity','${A}'),
      ('${B_PRODUCT}','mix','Mix Fast','electricity','${B}');
    insert into public.contract_product_versions(id, contract_product_id, version_number, customer_type, contract_type,
      pricing_model, content_sha256, energy_direction, required_legal_modules) values
      ('${V.mixPrivate}','${MIX}',1,'private','mixed','mixed','a','consumption',array['${MODULE}']),
      ('${V.mixBusiness}','${MIX}',2,'business','mixed','mixed','b','consumption',array['${MODULE}']),
      ('${V.other}','${OTHER}',1,'private','variable_monthly','monthly','c','consumption',array['${MODULE}']),
      ('${V.b}','${B_PRODUCT}',1,'business','mixed','mixed','d','consumption',array['${MODULE}']);
    set session_replication_role = origin;
    -- Retention custody of the event stream is outside this test.
    alter table public.domain_events disable trigger user;
  `)
  for (const file of ['20261231911000_legal_text_version_identity_and_audit.sql', '20261231912000_legal_text_choice_per_product.sql']) {
    await db.exec(migration(file))
  }
}, 300_000)
afterAll(async () => { await db?.close() })

describe('AVT-001 och 002: en sparad version är just den versionen', () => {
  it('ett tillägg med samma text som ett ersättningsutkast blir en egen publicerad version', async () => {
    const draft = await createOverride({ company: B, module: 'price_terms', version: '1', mode: 'replacement' })
    const addendum = await createOverride({ company: B, module: 'price_terms', version: '2', mode: 'addendum', publish: true })
    expect(addendum).not.toBe(draft)
    expect(await overrideRow(addendum)).toMatchObject({ status: 'published', legal_mode: 'addendum' })
    expect(await overrideRow(draft)).toMatchObject({ status: 'draft', legal_mode: 'replacement' })
  })

  it('publicering av ett sparat utkast publicerar raden, och ett nytt försök ger samma rad', async () => {
    const draft = await createOverride({ company: B, module: 'price_terms', version: '3' })
    expect(await createOverride({ company: B, module: 'price_terms', version: '3', publish: true })).toBe(draft)
    expect((await overrideRow(draft)).status).toBe('published')
    expect((await overrideRow(draft)).locked_at).toBeTruthy()
    expect(await createOverride({ company: B, module: 'price_terms', version: '3', publish: true })).toBe(draft)
  })

  it('en annan text under samma versionsnamn stoppas', async () => {
    await expect(createOverride({ company: B, module: 'price_terms', version: '3', body: '30 dagar', publish: true }))
      .rejects.toThrow('tenant_legal_version_conflict')
    await expect(createOverride({ company: B, module: 'price_terms', version: '3', mode: 'addendum', publish: true }))
      .rejects.toThrow('tenant_legal_version_conflict')
  })

  it('samma standardtext fungerar i två avtalsdelar, och ny etikett ger en ny version', async () => {
    const billing = await createTemplate(MODULE, '1', 'Standard {{legal_name}}', true)
    const price = await createTemplate('price_terms', '1', 'Standard {{legal_name}}', true)
    expect(price).not.toBe(billing)
    const next = await createTemplate(MODULE, '2', 'Standard {{legal_name}}')
    expect(next).not.toBe(billing)
    expect((await templateRow(next)).version_number).toBe((await templateRow(billing)).version_number + 1)
    expect(await createTemplate(MODULE, '2', 'Standard {{legal_name}}', true)).toBe(next)
    expect((await templateRow(next)).status).toBe('published')
    await expect(createTemplate(MODULE, '2', 'Annan text', true)).rejects.toThrow('legal_template_version_conflict')
  })
})

describe('AVT-008: ändring och revision i samma transaktion', () => {
  it('varje steg har en revisionsrad med vem och nytt läge', async () => {
    const draft = await createOverride({ company: B, module: 'price_terms', version: 'rev' })
    await db.query('select public.gridex_archive_draft_tenant_legal_override($1,$2,$3)', [B, draft, ACTOR])
    const rows = (await db.query<{ action: string; actor_user_id: string; new_status: string; company_id: string }>(
      `select * from public.audit_logs where resource_type='tenant_legal_overrides' and resource_id=$1 order by created_at, new_status desc`, [draft])).rows
    expect(rows.map((row) => row.new_status).sort()).toEqual(['archived', 'draft'])
    expect(rows.every((row) => row.actor_user_id === ACTOR && row.company_id === B)).toBe(true)
  })

  it('kan revisionen inte sparas så sparas inte heller texten', async () => {
    await db.exec(`create function public.test_refuse_audit() returns trigger language plpgsql as $$ begin raise exception 'audit_down'; end $$;
      create trigger test_refuse_audit before insert on public.audit_logs for each row execute function public.test_refuse_audit();`)
    try {
      await expect(createOverride({ company: B, module: 'price_terms', version: 'nere', publish: true })).rejects.toThrow('audit_down')
      expect(await scalar<number>(`select count(*)::int from public.tenant_legal_overrides where version_label='nere'`)).toBe(0)
    } finally {
      await db.exec('drop trigger test_refuse_audit on public.audit_logs; drop function public.test_refuse_audit()')
    }
  })
})

describe('AVT-003, 004, 040, 042, 052: bolaget väljer text per produkt', () => {
  it('en egen text för Mix Fast företag hos A ändrar inget annat', async () => {
    const before = { other: await bundle(A, V.other), mixPrivate: await bundle(A, V.mixPrivate), b: await bundle(B, V.b) }
    const original = await scalar<{ id: string; content_sha256: string }>(
      'select public.gridex_save_tenant_legal_original_v1($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [A, MODULE, 'villkor.pdf', 'application/pdf', Buffer.from('%PDF original').toString('base64'), 'Bolag A, avtalsansvarig', '2026-12-01', 'Behörig firmatecknare', ACTOR])
    expect(original.content_sha256).toMatch(/^[0-9a-f]{64}$/)
    const saved = await apply({ choice: 'own_replacement', products: [MIX], customerType: 'business', version: 'mix-1', title: 'Företagsvillkor', body: 'Egen text {{legal_name}}', original: original.id })
    expect(saved).toMatchObject({ company_id: A, module_key: MODULE, choice: 'own_replacement', version_label: 'mix-1', legal_mode: 'replacement', status: 'published' })
    expect(saved.content_sha256).toMatch(/^[0-9a-f]{64}$/)
    expect((await bundle(A, V.mixBusiness)).doc).toMatchObject({ title: 'Företagsvillkor', rendered_body: 'Egen text Bolag A AB' })
    expect((await bundle(A, V.other)).id).toBe(before.other.id)
    expect((await bundle(A, V.mixPrivate)).id).toBe(before.mixPrivate.id)
    expect((await bundle(B, V.b)).id).toBe(before.b.id)
    expect(await scalar('select original_id from public.tenant_legal_overrides where id=$1', [saved.tenant_legal_override_id])).toBe(original.id)
    // A retry changes nothing.
    const again = await apply({ choice: 'own_replacement', products: [MIX], customerType: 'business', version: 'mix-1', title: 'Företagsvillkor', body: 'Egen text {{legal_name}}', original: original.id })
    expect(again.choice_ids).toEqual(saved.choice_ids)
  })

  it('ett tillägg ligger kvar på den standardversion det skrevs till och har läsbar rubrik', async () => {
    const base = await standardId()
    await apply({ choice: 'standard_with_addendum', products: [OTHER], version: 'till-1', title: 'Tillägg', body: 'Extra villkor', base })
    const first = await bundle(A, V.other)
    expect(first.doc.title).toBe('Standard – med tillägg från Bolag A AB')
    expect(first.doc.rendered_body).toBe('Standard Bolag A AB\n\nTillägg från Bolag A AB\nExtra villkor')
    await createTemplate(MODULE, '3', 'Ny standard {{legal_name}}', true)
    expect((await bundle(A, V.other)).id).toBe(first.id)
    expect((await bundle(A, V.mixPrivate)).doc.rendered_body).toBe('Ny standard Bolag A AB')
  })

  it('tillbaka till standard är en ny rad och gamla paket är kvar oförändrade', async () => {
    const old = await bundle(A, V.mixBusiness)
    const saved = await apply({ choice: 'standard', products: [MIX], customerType: 'business' })
    expect(saved).toMatchObject({ choice: 'standard', tenant_legal_override_id: null })
    expect((await bundle(A, V.mixBusiness)).doc.rendered_body).toBe('Ny standard Bolag A AB')
    expect(await one('select rendered_body from public.legal_bundle_version_documents where legal_bundle_version_id=$1', [old.id]))
      .toEqual({ rendered_body: 'Egen text Bolag A AB' })
    expect(await scalar<number>('select count(*)::int from public.tenant_legal_module_choices where contract_product_id=$1', [MIX])).toBe(2)
    await expect(db.exec('delete from public.tenant_legal_module_choices')).rejects.toThrow('append_only')
  })

  it('en vald egen text som inte längre gäller stoppar bara den produkten', async () => {
    const saved = await apply({ choice: 'own_replacement', products: [MIX], customerType: 'private', version: 'mix-2', title: 'Privat', body: 'Privat text' })
    await db.exec(`begin; select set_config('gridex.version_transition','on',true);
      update public.tenant_legal_overrides set status='archived' where id='${saved.tenant_legal_override_id}'; commit;`)
    expect((await bundle(A, V.mixPrivate)).unresolved).toEqual([`missing_document:${MODULE}`])
    expect((await bundle(A, V.mixBusiness)).unresolved).toEqual([])
    expect(await scalar('select problem from public.gridex_pick_legal_source_v1($1,$2,$3)', [A, V.mixPrivate, MODULE])).toBe('own_text_missing')
  })

  it('ett annat bolags produkt eller original kan inte användas', async () => {
    await expect(apply({ choice: 'standard', products: [B_PRODUCT] })).rejects.toThrow('legal_choice_product_not_in_company')
    const original = await scalar<{ id: string }>('select public.gridex_save_tenant_legal_original_v1($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [B, MODULE, 'b.txt', 'text/plain', Buffer.from('b').toString('base64'), 'Bolag B', '2026-12-01', 'Behörig', ACTOR])
    await expect(apply({ choice: 'own_replacement', version: 'x', title: 'x', body: 'x', original: original.id })).rejects.toThrow('legal_choice_original_not_in_company')
  })

  it('publicerade erbjudanden vars låsta text inte längre gäller listas', async () => {
    const locked = await bundle(A, V.mixBusiness)
    await db.exec(`set session_replication_role = replica;
      insert into public.contract_offers(id, company_id, offer_version, name, slug, contract_type, energy_direction, lifecycle_status,
        contract_product_id, contract_product_version_id, legal_bundle_version_id, vat_rate, version_snapshot)
      values ('${id(40)}','${A}','v1','Mix Fast Företag','mix','mixed','consumption','published','${MIX}','${V.mixBusiness}','${locked.id}',0.25,'{}'),
        ('${id(41)}','${A}','v1','Mix Fast Privat','mix-privat','mixed','consumption','draft','${MIX}','${V.mixPrivate}',null,0.25,'{}');
      set session_replication_role = origin;`)
    const status = () => one<{ offer_kind: string; offer_name: string; outdated_modules: string[] }>(
      'select * from public.gridex_published_offer_legal_status_v1($1)', [A])
    expect(await status()).toMatchObject({ offer_kind: 'internal', offer_name: 'Mix Fast Företag', outdated_modules: [] })
    await apply({ choice: 'own_replacement', products: [MIX], customerType: 'business', version: 'mix-3', title: 'Ny', body: 'Ny text' })
    expect((await status()).outdated_modules).toEqual([MODULE])
    expect((await db.query('select * from public.gridex_published_offer_legal_status_v1($1)', [B])).rows).toEqual([])
    // The publishing check runs with the replaced selection block.
    const readiness = await scalar<{ blockers: Array<{ code: string }> }>(
      `select public.gridex_validate_contract_readiness_v2($1,$2,'publish_version',null)`, [A, id(40)])
    expect(readiness.blockers.map((row) => row.code)).not.toContain('required_legal_module_missing')
    const stopped = await scalar<{ blockers: Array<{ code: string }> }>(
      `select public.gridex_validate_contract_readiness_v2($1,$2,'publish_version',null)`, [A, id(41)])
    expect(JSON.stringify(stopped.blockers)).toContain('ska ha bolagets egen text, men den är inte publicerad')
  })

  it('bara servern får anropa funktionerna och läsa originalen utan bolagstillhörighet', async () => {
    const open = (await db.query<{ proname: string }>(`select p.proname from pg_proc p where p.pronamespace='public'::regnamespace
      and p.proname in ('gridex_apply_tenant_legal_choice_v1','gridex_save_tenant_legal_original_v1','gridex_pick_legal_source_v1',
        'gridex_published_offer_legal_status_v1','gridex_create_tenant_legal_override','gridex_legal_text_audit_v1')
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))`)).rows
    expect(open).toEqual([])
    expect(await scalar(`select has_table_privilege('anon','public.tenant_legal_originals','select')`)).toBe(false)
  })
})
