import { readFileSync } from 'node:fs'

// Install only in a new disposable database. Use the same production functions,
// trigger and migration for the PGlite cases and the two-session PostgreSQL proof.
export function poaEndedStateFixture() {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  function functionSql(name: string) {
    const start = schema.indexOf('CREATE FUNCTION public.' + name + '(')
    const end = schema.indexOf('$$;', start)
    if (start < 0 || end < 0) throw new Error('Missing function ' + name)
    return schema.slice(start, end + 3)
  }
  const stamp = schema.match(/CREATE TRIGGER powers_of_attorney_revocation_stamp_tg [^;]+;/)
  if (!stamp) throw new Error('Missing stamp trigger')
  return `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.powers_of_attorney(
      id int PRIMARY KEY,company_id int,customer_id int,status text,revoked_at timestamptz,
      valid_to date,valid_until date,expires_at timestamptz,signed_at timestamptz,notes text,
      contract_id int,scope text,reference text,accepted_source text,accepted_at timestamptz,
      legal_bundle_version_document_id uuid,legal_text_version_id uuid,signed_scope_snapshot jsonb,
      fullmakt_snapshot jsonb,evidence_payload jsonb,scope_summary jsonb,metadata jsonb);
    GRANT SELECT, INSERT, UPDATE ON public.powers_of_attorney TO service_role;
    ${functionSql('gridex_power_of_attorney_revocation_stamp_v1')}
    ${stamp[0]}
    ${functionSql('gridex_poa_validity_end_v1')}
    ${readFileSync('supabase/migrations/20270120679101_poa_ended_state.sql', 'utf8')}`
}
