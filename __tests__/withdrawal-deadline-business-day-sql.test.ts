// Behaviour tests for supabase/migrations/20261210400000_withdrawal_deadline_business_day.sql and
// 20261210400100_audit19_requalify_withdrawal_case_writer.sql against the complete GEN export
// (supabase/schema.sql) in PGlite. The migration DO blocks run verbatim; the DB05 ownership
// install/restore envelope of the requalification is compared verbatim with its predecessor
// (20261207200200), not executed in PGlite's superuser session. Full non-superuser PG17 replay and
// an end-to-end gridex_register_contract_withdrawal_case_v1 call remain native-shard coverage.
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'

const FORWARD = readFileSync('supabase/migrations/20261210400000_withdrawal_deadline_business_day.sql', 'utf8')
const REQUAL = readFileSync('supabase/migrations/20261210400100_audit19_requalify_withdrawal_case_writer.sql', 'utf8')
const REQUAL_DONOR = readFileSync('supabase/migrations/20261207200200_audit19_requalify_erasure_plan_writer.sql', 'utf8')

const WRITER = 'public.gridex_register_contract_withdrawal_case_v1(uuid,uuid,uuid,uuid,uuid,uuid,uuid,timestamp with time zone,text,text,text,jsonb)'
const HELPER = 'gridex_ediel_retention.audit19_source_contract_v1(text)'
const BUSINESS_DAY = 'public.gridex_withdrawal_business_day_end_v1(timestamp with time zone)'
const WRITER_PRE = '9612c55e0a2fea108b7117f2aecce7174868cd53c3ddabbe0d7c47d17ec4bc9b'
const WRITER_POST = '5078399b53f66bf602581310cf298bf9814008490f004b95a186714dad394177'
const HELPER_PRE = '68cfb03edd1fc9fb2e9fd4d4b08e801ac772a0cf217a9f3feaf354cded165b67'
const HELPER_POST = 'ff859cabc65d6e5ea224936732752ececb00f6aacc6cc6371306e414d51b22ec'
const OLD_COMPARISON = "'withdrawalPossible',p_received_at<=signed_deadlines[1]::timestamptz"
const NEW_COMPARISON = "'withdrawalPossible',p_received_at<=public.gridex_withdrawal_business_day_end_v1(signed_deadlines[1]::timestamptz)"
const OLD_PIN = `"public.gridex_register_contract_withdrawal_case_v1":"${WRITER_PRE}"`
const NEW_PIN = `"public.gridex_register_contract_withdrawal_case_v1":"${WRITER_POST}"`

const envelope = (sql: string) => [
  ...sql.matchAll(/-- DB05_INSTALL_OWNER_SCOPE_BEGIN[\s\S]*?-- DB05_INSTALL_OWNER_SCOPE_END|-- DB05_INSTALL_OWNER_RESTORE_BEGIN[\s\S]*?-- DB05_INSTALL_OWNER_RESTORE_END/g),
].map(match => match[0])
// The requalification without BEGIN/COMMIT and without the DB05 ownership envelope.
const requalCore = REQUAL
  .replace(/-- DB05_INSTALL_OWNER_SCOPE_BEGIN[\s\S]*?-- DB05_INSTALL_OWNER_SCOPE_END/, '')
  .replace(/-- DB05_INSTALL_OWNER_RESTORE_BEGIN[\s\S]*?-- DB05_INSTALL_OWNER_RESTORE_END/, '')
  .replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '')

let db: PGlite

async function bodyHash(signature: string) {
  return (await db.query<{ h: string }>(`select encode(sha256(convert_to(prosrc,'UTF8')),'hex') h from pg_proc where oid=to_regprocedure($1)`, [signature])).rows[0]?.h ?? null
}

async function profile(signature: string) {
  return (await db.query<{ p: Record<string, unknown> }>(`select to_jsonb(p)-'prosrc' p from pg_proc p where oid=$1::regprocedure`, [signature])).rows[0]?.p
}

async function businessDayEnd(value: string) {
  return (await db.query<{ v: string }>(`select to_char(public.gridex_withdrawal_business_day_end_v1($1::timestamptz) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') v`, [value])).rows[0].v
}

// supabase/schema.sql may already be the GEN capture after these forwards; restore the predecessor.
async function restorePredecessor() {
  if (await bodyHash(WRITER) === WRITER_POST) {
    await db.exec(`do $r$ begin execute replace(pg_get_functiondef('${WRITER}'::regprocedure),
      ${`$q$${NEW_COMPARISON}$q$`}, ${`$q$${OLD_COMPARISON}$q$`}); end $r$;`)
  }
  await db.exec(`drop function if exists ${BUSINESS_DAY}`)
  if (await bodyHash(HELPER) === HELPER_POST) {
    await db.exec(`do $r$ declare b text; begin select prosrc into b from pg_proc where oid='${HELPER}'::regprocedure;
      execute format('CREATE OR REPLACE FUNCTION gridex_ediel_retention.audit19_source_contract_v1(action text) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS %L',
        replace(b, $p$${NEW_PIN}$p$, $p$${OLD_PIN}$p$)); end $r$;`)
  }
}

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await restorePredecessor()
  // Production ownership of the audit19 helper (the GEN export carries no owners).
  await db.exec(`alter function ${HELPER} owner to gridex_ediel_retention_owner`)
}, 600_000)

describe('20261210400000: ångerfristens vardagsflytt i registreringen', () => {
  let writerBefore: Record<string, unknown> | undefined
  let sourceBefore = ''

  it('utgår från exakt förbilden och omkvalificeringen vägrar innan kroppen bytts', async () => {
    expect(await bodyHash(WRITER)).toBe(WRITER_PRE)
    expect(await bodyHash(HELPER)).toBe(HELPER_PRE)
    writerBefore = await profile(WRITER)
    sourceBefore = (await db.query<{ s: string }>(`select prosrc s from pg_proc where oid=$1::regprocedure`, [WRITER])).rows[0].s
    await db.exec('begin')
    await expect(db.exec(requalCore)).rejects.toThrow(/audit19_requal_exact_repo_source_owner_acl_header_required/)
    await db.exec('rollback')
  })

  it('byter exakt jämförelsen och bevarar ägare, SECURITY DEFINER, search_path och behörigheter', async () => {
    await db.exec(FORWARD)
    expect(await bodyHash(WRITER)).toBe(WRITER_POST)
    expect(await profile(WRITER)).toEqual(writerBefore)
    const after = (await db.query<{ s: string }>(`select prosrc s from pg_proc where oid=$1::regprocedure`, [WRITER])).rows[0].s
    expect(after).toBe(sourceBefore.replace(OLD_COMPARISON, NEW_COMPARISON))
    const grants = (await db.query<{ anon: boolean; auth: boolean; service: boolean }>(`select has_function_privilege('anon',$1::regprocedure,'execute') anon,
      has_function_privilege('authenticated',$1::regprocedure,'execute') auth, has_function_privilege('service_role',$1::regprocedure,'execute') service`, [WRITER])).rows[0]
    expect(grants).toEqual({ anon: false, auth: false, service: true })
  })

  it('den nya funktionen är IMMUTABLE, utan SECURITY DEFINER, med låst search_path och utan publik EXECUTE', async () => {
    const row = (await db.query<{ volatile: string; secdef: boolean; config: string[]; anon: boolean; auth: boolean; pub: boolean }>(`
      select p.provolatile volatile, p.prosecdef secdef, p.proconfig config,
        has_function_privilege('anon',p.oid,'execute') anon, has_function_privilege('authenticated',p.oid,'execute') auth,
        exists(select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) pub
      from pg_proc p where p.oid=$1::regprocedure`, [BUSINESS_DAY])).rows[0]
    expect(row).toEqual({ volatile: 'i', secdef: false, config: ['search_path=pg_catalog'], anon: false, auth: false, pub: false })
  })

  it.each([
    // Rå dag 14 (slutet av dagen, så som signeringen sparar) på en lördag -> måndag.
    { stored: '2026-11-07T22:59:59.999999Z', expected: '2026-11-09T22:59:59.999999Z' },
    // Vardag är oförändrad (sommartid).
    { stored: '2026-05-18T21:59:59.999999Z', expected: '2026-05-18T21:59:59.999999Z' },
    // Midsommarafton 2026 -> måndag 22 juni.
    { stored: '2026-06-19T21:59:59.999999Z', expected: '2026-06-22T21:59:59.999999Z' },
    // Långfredag 2026 -> tisdag efter annandag påsk (sommartid börjar 29 mars).
    { stored: '2026-04-03T21:59:59.999999Z', expected: '2026-04-07T21:59:59.999999Z' },
    // Julafton 2026 -> måndag 28 december.
    { stored: '2026-12-24T22:59:59.999999Z', expected: '2026-12-28T22:59:59.999999Z' },
    // Nyårsafton 2035 (måndag) -> onsdag 2 januari 2036.
    { stored: '2035-12-31T22:59:59.999999Z', expected: '2036-01-02T22:59:59.999999Z' },
    // Lördag 31 oktober 2026 (alla helgons dag) över vintertid -> måndag 2 november.
    { stored: '2026-10-31T22:59:59.999999Z', expected: '2026-11-02T22:59:59.999999Z' },
  ])('flyttar $stored till $expected', async ({ stored, expected }) => {
    expect(await businessDayEnd(stored)).toBe(expected)
  })

  it('ger samma sista dag som lib/time/withdrawalDeadline.ts för varje dag 2026–2035', async () => {
    const rows = (await db.query<{ d: string; shifted: string }>(`
      select to_char(d,'YYYY-MM-DD') d,
        to_char((public.gridex_withdrawal_business_day_end_v1(((d + 1)::timestamp at time zone 'Europe/Stockholm') - interval '1 microsecond')
          at time zone 'Europe/Stockholm')::date,'YYYY-MM-DD') shifted
      from (select g::date d from generate_series('2026-01-01'::date,'2035-12-31'::date,'1 day') g) days`)).rows
    expect(rows).toHaveLength(3652)
    const mismatches = rows.filter(row => withdrawalLastDayForDisplay(row.d) !== row.shifted)
    expect(mismatches).toEqual([])
  })

  it('omkvalificerar exakt audit19-pinnen och bevarar DB05-kuvertet ordagrant', async () => {
    expect(envelope(REQUAL)).toEqual(envelope(REQUAL_DONOR).map(part => part.replaceAll('plan_requal', 'withdrawal_requal')))
    const helperBefore = await profile(HELPER)
    await db.exec(requalCore)
    expect(await bodyHash(HELPER)).toBe(HELPER_POST)
    expect(await profile(HELPER)).toEqual(helperBefore)
    const contracts = (await db.query<{ v: string }>(`select split_part(prosrc,'$contracts$',2)::jsonb->>'public.gridex_register_contract_withdrawal_case_v1' v
      from pg_proc where oid=$1::regprocedure`, [HELPER])).rows[0].v
    expect(contracts).toBe(WRITER_POST)
  })
})
