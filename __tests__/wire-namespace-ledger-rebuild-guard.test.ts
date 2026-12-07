// ediel-defect: A-NAMNRYMD-TRIGGER
// CI guard for the S1-C legacy ledger: a migration after 20261208530000 that
// redefines keys(text), wire_tokens_v1(text) or utilts_reference_constraints_v1()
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

describe('wire-namespace ledger rebuild guard', () => {
  it('fails a later migration that redefines keys(text) without rebuilding the ledger', () => {
    expect(check(KEYS)).toHaveLength(1)
  })

  it('passes the same migration when it rebuilds the ledger after the redefinition', () => {
    expect(check(`BEGIN;\n${KEYS}\n${REBUILD}\nCOMMIT;`)).toEqual([])
  })

  it('does not accept a rebuild that is only a comment or comes before the redefinition', () => {
    expect(check(`${KEYS}\n-- ${REBUILD}\n/* ${REBUILD} */`)).toHaveLength(1)
    expect(check(`${REBUILD}\n${KEYS}`)).toHaveLength(1)
  })

  it('recognises unqualified names under the schema search path and body replacement via pg_get_functiondef', () => {
    expect(check(`SET search_path = gridex_utilts_binding;\nCREATE FUNCTION wire_tokens_v1(p_raw text) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$;`)).toHaveLength(1)
    const replace = `DO $x$DECLARE f record; BEGIN SELECT p.prosrc, pg_get_functiondef(p.oid) d INTO f FROM pg_proc p
 WHERE p.oid = to_regprocedure('gridex_ediel_ack_guide.utilts_reference_constraints_v1()');
 EXECUTE replace(f.d, f.prosrc, f.prosrc); END $x$;`
    expect(check(replace)).toHaveLength(1)
    expect(check(`${replace}\n${REBUILD}`)).toEqual([])
  })

  it('ignores callers, comments, and migrations up to the ledger migration', () => {
    expect(check(`SELECT gridex_ediel_wire_namespace.keys('UNB+x''');\n-- ${KEYS}`)).toEqual([])
    expect(check(KEYS, '20261208530000_ediel_wire_namespace_legacy_ledger.sql')).toEqual([])
    expect(check(KEYS, '20261002233500_earlier.sql')).toEqual([])
  })

  it('passes the repository migrations', () => {
    const directory = join(__dirname, '..', 'supabase', 'migrations')
    const files = readdirSync(directory).filter((name) => name.endsWith('.sql'))
      .map((name) => ({ name, sql: readFileSync(join(directory, name), 'utf8') }))
    expect(findViolations(files)).toEqual([])
  })
})
