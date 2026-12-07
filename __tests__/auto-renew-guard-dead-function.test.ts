// simulation: 20261029-3f1a8ab1/claude-track2/002
//
// Lifecycle note: finding 002 called public.gridex_customer_contracts_auto_renew_guard()
// dead code because no migration attached it and public.gridex_add_months_timestamptz
// was never created. Production and staging do attach it
// (trg_gridex_customer_contracts_auto_renew_guard, BEFORE INSERT OR UPDATE, FOR EACH ROW)
// and do carry the helper (observed catalog image:
// scripts/helpers/ediel-poa-contract-trigger-profile.native.json). The only attachment in
// the migration chain is therefore the live capture
// 20261203090000_capture_live_contract_auto_renew_guard.sql, which also creates the helper
// and is a no-op where both already exist. No other migration may attach the guard, and
// schema.sql may carry at most that one production trigger.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(__dirname, '..')
const MIGRATIONS_DIR = join(ROOT, 'supabase/migrations')
const SCHEMA_FILE = join(ROOT, 'supabase/schema.sql')

const ATTACH_PATTERN =
  /execute\s+(?:function|procedure)\s+(?:(?:"?public"?)\s*\.\s*)?"?gridex_customer_contracts_auto_renew_guard"?\s*\(/i

function findAutoRenewGuardAttachments(sql: string): string[] {
  const hits: string[] = []
  for (const statement of sql.split(';')) {
    if (/create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger/i.test(statement) && ATTACH_PATTERN.test(statement)) {
      hits.push(statement.trim().slice(0, 300))
    }
  }
  return hits
}

const CAPTURE_MIGRATION = '20261203090000_capture_live_contract_auto_renew_guard.sql'
const LIVE_TRIGGER =
  /^create\s+trigger\s+trg_gridex_customer_contracts_auto_renew_guard\s+before\s+insert\s+or\s+update\s+on\s+public\.customer_contracts\s+for\s+each\s+row\s+execute\s+function\s+public\.gridex_customer_contracts_auto_renew_guard\(\)$/i

function extraAttachmentMessage(file: string, hits: string[]): string {
  return (
    `${file} attaches public.gridex_customer_contracts_auto_renew_guard() as a trigger. ` +
    `Only ${CAPTURE_MIGRATION} may attach it, with the production definition ` +
    '(simulation finding 20261029-3f1a8ab1/claude-track2/002, live drift capture).\n' +
    hits.join('\n---\n')
  )
}

function normalize(statement: string): string {
  return statement.replace(/\s+/g, ' ').trim()
}

describe('gridex_customer_contracts_auto_renew_guard is attached only by the live capture (finding 002)', () => {
  it('detects a synthetic CREATE TRIGGER attaching the guard (negative case)', () => {
    const variants = [
      'CREATE TRIGGER t BEFORE INSERT OR UPDATE ON public.customer_contracts FOR EACH ROW EXECUTE FUNCTION public.gridex_customer_contracts_auto_renew_guard();',
      'create or replace trigger t before update on customer_contracts for each row execute procedure gridex_customer_contracts_auto_renew_guard();',
      'CREATE TRIGGER t BEFORE INSERT ON "public"."customer_contracts" FOR EACH ROW EXECUTE FUNCTION "public"."gridex_customer_contracts_auto_renew_guard"();',
      'CREATE TRIGGER t\n  BEFORE INSERT ON public.customer_contracts\n  FOR EACH ROW\n  EXECUTE   FUNCTION  public . gridex_customer_contracts_auto_renew_guard ( );',
    ]
    for (const sql of variants) {
      expect(findAutoRenewGuardAttachments(sql), sql).toHaveLength(1)
    }
  })

  it('does not flag the function definition or grants', () => {
    const sql =
      'create or replace function public.gridex_customer_contracts_auto_renew_guard() returns trigger language plpgsql as $f$ begin return new; end $f$;\n' +
      'GRANT ALL ON FUNCTION public.gridex_customer_contracts_auto_renew_guard() TO service_role;'
    expect(findAutoRenewGuardAttachments(sql)).toEqual([])
  })

  it('no migration other than the live capture attaches the guard as a trigger', () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      if (file === CAPTURE_MIGRATION) continue
      const hits = findAutoRenewGuardAttachments(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'))
      expect(hits, extraAttachmentMessage(`supabase/migrations/${file}`, hits)).toEqual([])
    }
  })

  it('the live capture attaches the guard once, with the production definition, and creates the helper', () => {
    const sql = readFileSync(join(MIGRATIONS_DIR, CAPTURE_MIGRATION), 'utf8')
    // Executed CREATE TRIGGER statements only; the post-check compares string literals.
    const executed = findAutoRenewGuardAttachments(sql)
      .map((hit) => normalize(hit.replace(/^\s*--.*$/gm, '')))
      .filter((hit) => /^(?:if\s+v_trigger_oid\s+is\s+null\s+then\s+)?create\s+trigger/i.test(hit))
    expect(executed).toHaveLength(1)
    expect(executed[0].slice(executed[0].search(/create\s+trigger/i))).toMatch(LIVE_TRIGGER)
    expect(sql).toMatch(/CREATE FUNCTION public\.gridex_add_months_timestamptz\(base_value timestamp with time zone, months_int integer\)/)
  })

  it('supabase/schema.sql attaches the guard at most once, with the production definition', () => {
    const hits = findAutoRenewGuardAttachments(readFileSync(SCHEMA_FILE, 'utf8'))
    expect(hits.length, extraAttachmentMessage('supabase/schema.sql', hits)).toBeLessThanOrEqual(1)
    for (const hit of hits) expect(normalize(hit.slice(hit.search(/create\s+trigger/i)))).toMatch(LIVE_TRIGGER)
  })
})
