// GRIDEX-AUD-006 native proof: a directory lookup miss is storable without a
// fingerprint, exactly once per tenant/actor/address, never with certificate
// material, and found rows still require a fingerprint.
import {randomUUID} from 'node:crypto'
import {expect, it} from 'vitest'
import {isolatedNativeSql as sql} from './helpers/isolated-native-sql'

const lit = (v: string | null) => v === null ? 'NULL' : `'${v.replaceAll("'", "''")}'`
function tryInsert(columns: Record<string, string | null>) {
  const keys = Object.keys(columns)
  return sql<{r: string}>(`DO $t$ BEGIN
    INSERT INTO public.ediel_certificate_directory_cache(${keys.join(',')}) VALUES(${keys.map(k => lit(columns[k])).join(',')});
    RAISE EXCEPTION USING ERRCODE='P0001', MESSAGE='ok';
   EXCEPTION WHEN OTHERS THEN PERFORM set_config('t.r', SQLSTATE||':'||SQLERRM, false); END $t$;
   SELECT jsonb_build_object('r', current_setting('t.r'))`).r
}

function scope() {
  const company = randomUUID()
  // Schema-only isolated database has no seed rows for company lifecycle
  // triggers; the synthetic tenant row is fixture input, inserted untriggered.
  sql(`BEGIN;SET LOCAL session_replication_role=replica;INSERT INTO public.companies(id,name,status) VALUES(${lit(company)},'Synthetic miss tenant','active');COMMIT`)
  return {company_id: company, smtp_email: `${randomUUID()}@example.invalid`, lookup_status: 'not_found'}
}

it('stores a lookup miss without a fingerprint', () => {
  expect(tryInsert(scope())).toBe('P0001:ok')
})

it('keeps one miss row per tenant/actor/address but isolates tenants', () => {
  const a = scope()
  sql(`INSERT INTO public.ediel_certificate_directory_cache(company_id,smtp_email,lookup_status) VALUES(${lit(a.company_id)},${lit(a.smtp_email)},'not_found')`)
  expect(tryInsert(a)).toMatch(/^23505:/)
  expect(tryInsert({...scope(), smtp_email: a.smtp_email})).toBe('P0001:ok')
})

it('rejects certificate material on a miss row', () => {
  expect(tryInsert({...scope(), sha256_fingerprint: 'AB'})).toMatch(/^23514:/)
  expect(tryInsert({...scope(), public_certificate_pem: 'PEM'})).toMatch(/^23514:/)
})

it('still requires a fingerprint on found rows', () => {
  expect(tryInsert({...scope(), lookup_status: 'found'})).toMatch(/^23514:|^23502:/)
  expect(tryInsert({...scope(), lookup_status: 'found', sha256_fingerprint: 'AB'})).toBe('P0001:ok')
})
