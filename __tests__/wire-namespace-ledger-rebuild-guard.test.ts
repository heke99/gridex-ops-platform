// ediel-defect: A-NAMNRYMD-TRIGGER
// CI guard for the S1-C legacy ledger: a migration after 20261208530000 that
// changes keys(text), wire_tokens_v1(text) or utilts_reference_constraints_v1()
// must rebuild the ledger with inspect_legacy_v1() later in the same file.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const { findViolations } = createRequire(import.meta.url)('../scripts/check-wire-namespace-ledger-rebuild.cjs') as {
  findViolations: (files: Array<{ name: string; sql: string }>) => string[]
}

const LATER = '20991231000000_synthetic.sql'
const REBUILD = 'SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();'
const KEYS = `CREATE OR REPLACE FUNCTION "gridex_ediel_wire_namespace"."keys"(p_raw text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$ BEGIN RETURN '[]'; END $$;`
const check = (sql: string, name = LATER) => findViolations([{ name, sql }])
// Each change fails alone and passes with a later rebuild in the same file.
const changes: Record<string, string> = {
  createQuoted: KEYS,
  createUnqualifiedUpper: `SET search_path = gridex_utilts_binding;\ncreate   or replace\tFUNCTION WIRE_TOKENS_V1 ( p text ) returns jsonb language sql as $$ select null::jsonb $$;`,
  alterSetOption: `ALTER FUNCTION gridex_ediel_wire_namespace.keys(text) SET search_path = public, pg_catalog;`,
  renameAway: `ALTER FUNCTION gridex_ediel_wire_namespace.keys(text) RENAME TO keys_old;`,
  renameInto: `ALTER FUNCTION gridex_ediel_wire_namespace.keys_v2(text) RENAME TO keys;`,
  setSchemaInto: `ALTER FUNCTION public.wire_tokens_v1(text) SET SCHEMA gridex_utilts_binding;`,
  executeCaller: `DO $d$BEGIN EXECUTE 'SELECT 1'; END $d$;\nCREATE FUNCTION public.f(p text) RETURNS jsonb LANGUAGE sql AS $$ SELECT gridex_utilts_binding.wire_tokens_v1(p) $$;`,
  bodyReplacement: `DO $x$DECLARE f record; BEGIN SELECT p.prosrc, pg_get_functiondef(p.oid) d INTO f FROM pg_proc p
 WHERE p.oid = to_regprocedure('gridex_ediel_ack_guide.utilts_reference_constraints_v1()');
 EXECUTE replace(f.d, f.prosrc, f.prosrc); END $x$;`,
  executeFormat: `DO $d$BEGIN EXECUTE format('CREATE OR REPLACE FUNCTION %I.%I(p text) RETURNS jsonb LANGUAGE sql AS $b$ SELECT NULL::jsonb $b$','gridex_ediel_wire_namespace','keys'); END $d$;`,
  executeConcatenated: `DO $d$BEGIN EXECUTE 'CREATE OR REPLACE FUNCTION gridex_ediel_'||'wire_namespace.'||'ke'||'ys(p text) RETURNS jsonb LANGUAGE sql AS $b$ SELECT NULL::jsonb $b$'; END $d$;`,
  editionsMutation: `UPDATE gridex_ediel_ack_guide.editions SET projection = projection;`,
  editionsUpsert: `INSERT INTO gridex_ediel_ack_guide.editions(source_version,input_manifest,projection) VALUES('a','{}','{}') ON CONFLICT (source_version) DO UPDATE SET projection = EXCLUDED.projection;`,
  editionsColumn: `ALTER TABLE gridex_ediel_ack_guide.editions ALTER COLUMN projection TYPE jsonb USING '{}'::jsonb;`,
}

describe('wire-namespace ledger rebuild guard', () => {
  for (const [name, sql] of Object.entries(changes)) {
    it(`fails ${name} without a rebuild and passes it with a later rebuild`, () => {
      expect(check(sql)).toHaveLength(1)
      expect(check(`BEGIN;\n${sql}\n${REBUILD}\nCOMMIT;`)).toEqual([])
    })
  }

  it('does not accept a rebuild in a comment, in a literal, behind an escaped quote, or before the change', () => {
    expect(check(`${KEYS}\n-- ${REBUILD}\n/* ${REBUILD} */`)).toHaveLength(1)
    expect(check(`${KEYS}\nSELECT 'gridex_ediel_wire_namespace.inspect_legacy_v1()';`)).toHaveLength(1)
    expect(check(`${KEYS}\nSELECT E'it\\'s'; -- ${REBUILD}\nSELECT 'x';`)).toHaveLength(1)
    expect(check(`${REBUILD}\n${KEYS}`)).toHaveLength(1)
  })

  it('ignores callers, comments, other functions, and migrations up to the ledger migration', () => {
    expect(check(`SELECT gridex_ediel_wire_namespace.keys('UNB+x''');\n-- ${KEYS}\n/* ALTER FUNCTION gridex_ediel_wire_namespace.keys(text) RENAME TO x; */`)).toEqual([])
    expect(check(`CREATE OR REPLACE FUNCTION public.keys_report(p text) RETURNS text LANGUAGE sql AS $$ SELECT p $$;`)).toEqual([])
    expect(check(KEYS, '20261208530000_ediel_wire_namespace_legacy_ledger.sql')).toEqual([])
    expect(check(KEYS, '20261002233500_earlier.sql')).toEqual([])
  })

  it('does not count a schema name alone, non-dynamic EXECUTE, other functions moved into a schema, or edition guards', () => {
    expect(check(`DO $d$BEGIN EXECUTE format('ALTER TABLE %I.x ENABLE ROW LEVEL SECURITY','gridex_ediel_ack_guide'); END $d$;`)).toEqual([])
    expect(check(`DO $d$BEGIN v_mode := 'jsonb_object_keys'; EXECUTE 'SELECT 1'; END $d$;`)).toEqual([])
    expect(check(`GRANT EXECUTE ON FUNCTION gridex_ediel_wire_namespace.keys(text) TO service_role;\nREVOKE EXECUTE ON FUNCTION gridex_utilts_binding.wire_tokens_v1(text) FROM PUBLIC;`)).toEqual([])
    expect(check(`CREATE TRIGGER t BEFORE INSERT ON public.x FOR EACH ROW EXECUTE FUNCTION public.f();\nSELECT gridex_utilts_binding.wire_tokens_v1('x');`)).toEqual([])
    expect(check(`SELECT has_function_privilege('anon','gridex_ediel_wire_namespace.keys(text)','EXECUTE');`)).toEqual([])
    expect(check(`ALTER FUNCTION public.persist_v1(uuid) SET SCHEMA gridex_utilts_binding;`)).toEqual([])
    expect(check(`ALTER TABLE gridex_ediel_ack_guide.editions ENABLE ROW LEVEL SECURITY;\nINSERT INTO gridex_ediel_ack_guide.editions(source_version,input_manifest,projection) VALUES('b','{}','{}');`)).toEqual([])
  })

  it('passes the repository migrations', () => {
    const directory = join(__dirname, '..', 'supabase', 'migrations')
    const files = readdirSync(directory).filter((name) => name.endsWith('.sql'))
      .map((name) => ({ name, sql: readFileSync(join(directory, name), 'utf8') }))
    expect(findViolations(files)).toEqual([])
  }, 60_000)
})
