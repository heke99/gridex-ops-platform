import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it } from 'vitest'

const sql = (name: string) => readFileSync('supabase/migrations/' + name + '.sql', 'utf8')
function extract(source: string, start: string, end: string) {
  const pos = source.indexOf(start)
  const stop = source.indexOf(end, pos)
  if (pos < 0 || stop < 0) throw new Error(start)
  return source.slice(pos, stop + end.length)
}

describe('Company terms revisions', () => {
  it('preserves locked history and resolves retries by company, module, version and mode', async () => {
    const db = new PGlite()
    const schema = sql('20260714130000_canonical_contract_legal_publication_model')
    const rpc = sql('20260716183000_contract_canonical_finalization')
    const patch = sql('20261217201500_tenant_legal_override_identity')
    const a = '10000000-0000-4000-8000-000000000001'
    const b = '10000000-0000-4000-8000-000000000002'
    const actor = '10000000-0000-4000-8000-000000000003'
    const save = async (version: string, publish: boolean, mode='replacement', company=a, body='20 dagar', key='billing_terms') => {
      const result = await db.query<{ id: string }>(
        'select public.gridex_create_tenant_legal_override($1,$2,$3,$4,$5,$6,$7,$8) as id',
        [company,key,mode,version,'Villkor',body,publish,actor])
      return result.rows[0].id
    }
    const row = async (id: string) => (await db.query<{status:string,locked_at:Date|null}>('select * from public.tenant_legal_overrides where id=$1',[id])).rows[0]
    try {
      await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create table public.companies(id uuid primary key);
        insert into public.companies values ('${a}'), ('${b}');
        create table public.legal_templates(module_key text,status text);
        insert into public.legal_templates values ('billing_terms','active'),('price_terms','active');
        ${extract(schema,'create table if not exists public.tenant_legal_overrides (',');')}
        alter table public.tenant_legal_overrides add column version_label text;
        ${extract(rpc,'create or replace function public.gridex_publish_tenant_legal_override(', 'end $$;')}
        ${extract(rpc,'create or replace function public.gridex_archive_draft_tenant_legal_override(', 'end $$;')}
        insert into public.tenant_legal_overrides(company_id,module_key,legal_mode,title,body,content_sha256,status,locked_at,version_label)
          values ('${a}','billing_terms','replacement','Villkor','20 dagar',encode(sha256(convert_to(E'Villkor\\n20 dagar','UTF8')),'hex'),'published',now(),'old');
      `)
      const original = (await db.query<{id:string}>('select * from public.tenant_legal_overrides')).rows[0]
      await db.exec(patch)
      await db.exec(patch)
      const id = await save('1',false)
      expect(await save('1',false)).toBe(id)
      expect((await row(id)).status).toBe('draft')
      expect(await save('1',true)).toBe(id)
      const published = await row(id)
      expect(published).toMatchObject({status:'published',reviewed_by:actor})
      expect(published.locked_at).toBeTruthy()
      expect(await save('1',true)).toBe(id)
      await expect(save('1',false)).rejects.toThrow('not_reusable')
      await expect(save('1',true,'addendum')).rejects.toThrow('version_conflict')
      await expect(save('1',true,'replacement',a,'30 dagar')).rejects.toThrow('version_conflict')
      await expect(save('',true)).rejects.toThrow('version_required')
      expect(await save('2',true,'addendum')).not.toBe(id)
      expect(await save('1',true,'replacement',b)).not.toBe(id)
      expect(await save('1',true,'replacement',a,'20 dagar','price_terms')).not.toBe(id)
      const draft = await save('3',false)
      await expect(db.query('select public.gridex_publish_tenant_legal_override($1,$2,$3)',[b,draft,actor])).rejects.toThrow('not_publishable')
      await db.query('select public.gridex_archive_draft_tenant_legal_override($1,$2)',[a,draft])
      await expect(save('3',true)).rejects.toThrow('not_reusable')
      // Exercise the real materializer against the two companies and a single product.
      await db.exec(`
        create function public.digest(text,text) returns bytea language sql as
          'select sha256(convert_to($1,''UTF8''))';
        alter table legal_templates add column id uuid default gen_random_uuid();
        create table legal_template_versions(id uuid primary key default gen_random_uuid(),legal_template_id uuid,
          version_number int,title text,body text,status text,locked_at timestamptz,published_at timestamptz);
        insert into legal_template_versions(legal_template_id,version_number,title,body,status,locked_at,published_at)
          select id,1,'Standard','Standard {{company_name}}','published',now(),now() from legal_templates;
        create table tenant_legal_profiles(company_id uuid,legal_name text);
        insert into tenant_legal_profiles values ('${a}','Bolag A'), ('${b}','Bolag B');
        create table contract_product_versions(id uuid primary key,required_legal_modules text[]);
        insert into contract_product_versions values ('${actor}',array['billing_terms']);
        ${extract(schema,'create table if not exists public.legal_bundle_versions (',');')}
        ${extract(schema,'create table if not exists public.legal_bundle_version_documents (',');')}
        alter table legal_bundle_versions add column tenant_legal_profile_snapshot jsonb,add column tenant_legal_profile_sha256 text;
        alter table legal_bundle_version_documents add column origin text,add column template_key text,
          add column template_version text,add column tenant_customized boolean,add column unresolved_variables text[];
        ${extract(rpc,'create or replace function public.gridex_render_legal_document(', 'end $$;')}
        ${extract(rpc,'create or replace function public.gridex_materialize_legal_bundle_version(', 'end $$;')}
      `)
      const build = async (company:string) => (await db.query<{id:string}>(
        'select public.gridex_materialize_legal_bundle_version($1,$2,null,$3) id',[company,actor,actor])).rows[0].id
      const document = async (bundle:string) => (await db.query<{rendered_body:string,tenant_legal_override_id:string}>(
        'select * from legal_bundle_version_documents where legal_bundle_version_id=$1',[bundle])).rows[0]
      const bundleA = await build(a)
      const bundleB = await build(b)
      const docA = await document(bundleA)
      expect(docA.rendered_body).toContain('Standard Bolag A')
      expect(docA.rendered_body).toContain('20 dagar')
      expect((await document(bundleB)).rendered_body).toBe('20 dagar')
      expect(await build(a)).toBe(bundleA)
      await save('4',true,'replacement',a,'Nya villkor {{company_name}}')
      expect((await document(await build(a))).rendered_body).toBe('Nya villkor Bolag A')
      expect(await document(bundleA)).toEqual(docA)
      expect(await build(b)).toBe(bundleB)
      expect(await row(original.id)).toEqual(original)
      expect(await row(id)).toEqual(published)
    } finally { await db.close() }
  }, 30000)
})
