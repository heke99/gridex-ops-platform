import { readFileSync } from 'node:fs'

// Install only in a new disposable database. Use the same production functions,
// trigger and migration for the PGlite cases and the two-session PostgreSQL proof.
export function poaEndedStateFixture(withHistory = false) {
  const schema = readFileSync('supabase/schema.sql', 'utf8')
  function functionSql(name: string) {
    const start = schema.indexOf('CREATE FUNCTION public.' + name + '(')
    const end = schema.indexOf('$$;', start)
    if (start < 0 || end < 0) throw new Error('Missing function ' + name)
    return schema.slice(start, end + 3)
  }
  function triggerSql(name: string) {
    const start = schema.indexOf('CREATE TRIGGER ' + name + ' ')
    const end = schema.indexOf(';', start)
    if (start < 0 || end < 0) throw new Error('Missing trigger ' + name)
    return schema.slice(start, end + 1)
  }

  // Replay 79101 from its exact predecessor, also after schema.sql has
  // been regenerated with the new revocation function.
  const previous = readFileSync('supabase/migrations/20261211000100_data_attribution_poa_company_point.sql', 'utf8')
  const revoke = previous.match(/CREATE OR REPLACE FUNCTION public\.gridex_power_of_attorney_revoke_scopes_v1\(\)[\s\S]*?\$\$;/)
  if (!revoke) throw new Error('Missing revocation predecessor')
  return `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.powers_of_attorney(
      id int PRIMARY KEY,company_id int,customer_id int,status text,revoked_at timestamptz,
      valid_to date,valid_until date,expires_at timestamptz,signed_at timestamptz,notes text,
      contract_id int,scope text,reference text,accepted_source text,accepted_at timestamptz,
      legal_bundle_version_document_id uuid,legal_text_version_id uuid,signed_scope_snapshot jsonb,
      fullmakt_snapshot jsonb,evidence_payload jsonb,scope_summary jsonb,metadata jsonb);
    CREATE TABLE public.customer_authorization_documents(
      id int PRIMARY KEY,company_id int NOT NULL,customer_id int NOT NULL,
      power_of_attorney_id int,document_type text NOT NULL DEFAULT 'power_of_attorney');
    CREATE TABLE public.authorization_scopes(
      id int PRIMARY KEY,company_id int NOT NULL,customer_id int NOT NULL,
      authorization_document_id int,status text NOT NULL,revoked_at timestamptz,
      updated_at timestamptz,metadata jsonb NOT NULL DEFAULT '{}');
    GRANT SELECT, INSERT, UPDATE ON public.powers_of_attorney,public.customer_authorization_documents,
      public.authorization_scopes TO service_role;
    ${functionSql('gridex_power_of_attorney_revocation_stamp_v1')}
    ${triggerSql('powers_of_attorney_revocation_stamp_tg')}
    ${functionSql('gridex_poa_validity_end_v1')}
    ${functionSql('gridex_authorization_scope_awaits_poa_verification_v1')}
    ${triggerSql('authorization_scopes_await_poa_verification_tg')}
    ${revoke[0]}
    REVOKE ALL ON FUNCTION public.gridex_power_of_attorney_revoke_scopes_v1() FROM PUBLIC,anon,authenticated;
    ${triggerSql('powers_of_attorney_revoke_scopes_tg')}
    ${withHistory ? `
      INSERT INTO powers_of_attorney(id,company_id,customer_id,status) VALUES
        (90,90,9,'signed'),(91,90,9,'signed'),(92,92,9,'signed');
      INSERT INTO customer_authorization_documents(id,company_id,customer_id,power_of_attorney_id)
        VALUES(90,90,9,90),(91,90,9,91),(92,92,9,92),(96,90,9,NULL),(97,90,9,NULL),(98,90,9,NULL);
      INSERT INTO authorization_scopes(id,company_id,customer_id,authorization_document_id,status,metadata)
        VALUES(90,90,9,90,'active','{"power_of_attorney_id":"90"}'),
              (91,90,9,91,'active','{"powerOfAttorneyId":"90","power_of_attorney_id":"91"}'),
              (92,92,9,92,'active','{"power_of_attorney_id":"90"}'),
              (93,90,9,NULL,'active','{"power_of_attorney_id":"90"}'),
              (94,90,9,90,'active','{}'),
              (95,90,9,NULL,'active','{"powerOfAttorneyId":"90"}'),
              (96,90,9,96,'active','{"powerOfAttorneyId":"90"}'),
              (97,90,9,97,'active','{"power_of_attorney_id":"90"}'),
              (98,90,9,98,'active','{"power_of_attorney_id":"91"}');
    ` : ''}
    ${readFileSync('supabase/migrations/20270120679101_poa_ended_state.sql', 'utf8')}`
}
