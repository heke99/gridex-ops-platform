import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

const migration = readFileSync('supabase/migrations/20270120680730_column_read_shapes.sql', 'utf8')

// The tiny functions have the same direct reads as the real routines. The
// native and alternate stores must have identical results, ACLs and boundaries.
it.each([false, true])('reads date and string lists with alternate storage = %s', async alternate => {
  const db = new PGlite()
  try {
    await db.exec(`
      SET timezone = 'America/Los_Angeles';
      CREATE TABLE public.customer_supply_periods (
        company_id int, customer_id int, metering_point_id int, status text,
        start_date ${alternate ? 'timestamptz' : 'date'}, end_date ${alternate ? 'timestamptz' : 'date'}
      );
      INSERT INTO public.customer_supply_periods VALUES
        (1,1,1,'active',${alternate ? "'2027-02-28T23:00:00Z','2027-03-31T22:00:00Z'" : "'2027-03-01','2027-04-01'"}),
        (1,2,2,'cancelled',null,null),(2,3,3,'active',null,null);
      CREATE FUNCTION public.gridex_customer_portfolio_active_counts() RETURNS text LANGUAGE plpgsql AS $$
      BEGIN
        RETURN (SELECT string_agg(sp.start_date::text || '/' || sp.end_date::text, ',')
          FROM public.customer_supply_periods sp WHERE sp.company_id=1 AND sp.status <> 'cancelled');
      END $$;

      CREATE TABLE public.contract_product_versions(price_areas ${alternate ? 'jsonb' : 'text[]'});
      CREATE TABLE public.integration_api_clients(scopes ${alternate ? 'jsonb' : 'text[]'}, launch_blockers ${alternate ? 'text[]' : 'jsonb'});
      INSERT INTO public.contract_product_versions VALUES (${alternate ? "'[\"SE2\",\"SE1\"]'" : "ARRAY['SE2','SE1']"});
      INSERT INTO public.integration_api_clients VALUES
        (${alternate ? `'["read","write"]',ARRAY[]::text[]` : `ARRAY['read','write'],'[]'`});
      CREATE FUNCTION public.gridex_supported_price_areas_v1() RETURNS text LANGUAGE plpgsql AS $$
      BEGIN
        RETURN (SELECT CASE WHEN cardinality(coalesce(v.price_areas,'{}'::text[]))>0 THEN
          (SELECT string_agg(area, ',') FROM unnest(v.price_areas) area) END FROM public.contract_product_versions v);
      END $$;
      CREATE FUNCTION public.gridex_assert_staff_command_v1(s text) RETURNS boolean
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
      BEGIN
        RETURN (SELECT s=ANY(client.scopes) FROM public.integration_api_clients client);
      END $$;
      REVOKE ALL ON FUNCTION public.gridex_assert_staff_command_v1(text) FROM PUBLIC;
      CREATE FUNCTION public.authenticate_integration_request_v1() RETURNS boolean LANGUAGE plpgsql AS $$
      BEGIN
        RETURN (SELECT jsonb_typeof(coalesce(client.launch_blockers,'[]'::jsonb))='array'
          AND jsonb_array_length(coalesce(client.launch_blockers,'[]'::jsonb))=0 FROM public.integration_api_clients client);
      END $$;
    `)
    const acl = () => db.query(`SELECT proacl::text, prosecdef, proconfig::text FROM pg_proc
      WHERE oid='public.gridex_assert_staff_command_v1(text)'::regprocedure`)
    const before = await acl()
    await db.exec(migration)
    await db.exec(migration)
    expect((await acl()).rows).toEqual(before.rows)
    const read = () => db.query(`SELECT public.gridex_customer_portfolio_active_counts() AS span,
      public.gridex_supported_price_areas_v1() AS areas, public.gridex_assert_staff_command_v1('write') AS can_write,
      public.gridex_assert_staff_command_v1('delete') AS can_delete, public.authenticate_integration_request_v1() AS ready`)
    expect((await read()).rows).toEqual([{ span: '2027-03-01/2027-04-01', areas: 'SE2,SE1', can_write: true, can_delete: false, ready: true }])
    await db.exec(`UPDATE public.integration_api_clients SET scopes = null, launch_blockers = ${alternate ? "ARRAY['hold']" : `'["hold"]'`}`)
    expect((await read()).rows[0]).toMatchObject({ can_write: null, can_delete: null, ready: false })
    if (alternate) {
      for (const invalid of ['[1]', '["write",false]', '[["write"]]', '{}', 'null']) {
        await db.query('UPDATE public.integration_api_clients SET scopes=$1::jsonb', [invalid])
        await expect(read()).rejects.toThrow()
      }
    }
  } finally {
    await db.close()
  }
}, 60_000)
