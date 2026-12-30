import { readFileSync } from 'node:fs'

// Install only in a new disposable database. Use the same production functions,
// trigger and migration for the PGlite cases and the two-session PostgreSQL proof.
export function poaEndedStateFixture(withHistory = false, storage: 'date' | 'timestamptz' = 'date') {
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

  // Rebuild the four 79166 predecessors even after a later schema capture.
  // The validity migration also installs the real expiry synchronizer.
  const validity = readFileSync('supabase/migrations/20261203060000_poa_validity_boundary_single_rule.sql', 'utf8')
  const signature = readFileSync('supabase/migrations/20261028091248_allow_contract_signature_before_supply_start.sql', 'utf8')
  const archive = signature.match(/CREATE OR REPLACE FUNCTION public\.gridex_complete_online_signature_poa_archive_v1\([\s\S]*?\$function\$;\s*REVOKE ALL ON FUNCTION public\.gridex_complete_online_signature_poa_archive_v1\([^;]+;\s*GRANT EXECUTE ON FUNCTION public\.gridex_complete_online_signature_poa_archive_v1\([^;]+;/)
  const writer = signature
    .match(/CREATE OR REPLACE FUNCTION public\.gridex_finalize_customer_contract_signature_v2\([\s\S]*?\$_\$;/)
  const rename = readFileSync('supabase/migrations/20270101100000_new_business_waits_for_actor_test.sql', 'utf8')
    .match(/ALTER FUNCTION public\.gridex_finalize_customer_contract_signature_v2\([^;]+ RENAME TO gridex_finalize_signature_before_new_business_v1;\s*REVOKE ALL ON FUNCTION public\.gridex_finalize_signature_before_new_business_v1\([^;]+;/)
  if (!writer || !rename || !archive) throw new Error('Missing signature predecessor')
  const dateType = storage === 'date' ? 'date' : 'timestamptz'

  // Replay 79169 from its exact predecessor, also after schema.sql has
  // been regenerated with the new revocation function.
  const previous = readFileSync('supabase/migrations/20261211000100_data_attribution_poa_company_point.sql', 'utf8')
  const revoke = previous.match(/CREATE OR REPLACE FUNCTION public\.gridex_power_of_attorney_revoke_scopes_v1\(\)[\s\S]*?\$\$;/)
  if (!revoke) throw new Error('Missing revocation predecessor')
  return `CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.powers_of_attorney(
      id int PRIMARY KEY,company_id int,customer_id int,status text,revoked_at timestamptz,
      valid_from ${dateType},valid_to ${dateType},valid_until date,expires_at timestamptz,signed_at timestamptz,notes text,
      contract_id int,scope text,reference text,accepted_source text,accepted_at timestamptz,
      legal_bundle_version_document_id uuid,legal_text_version_id uuid,signed_scope_snapshot jsonb,
      fullmakt_snapshot jsonb,evidence_payload jsonb,scope_summary jsonb,metadata jsonb,updated_at timestamptz);
    CREATE TABLE public.customer_authorization_documents(
      id int PRIMARY KEY,company_id int NOT NULL,customer_id int NOT NULL,
      power_of_attorney_id int,document_type text NOT NULL DEFAULT 'power_of_attorney');
    CREATE TABLE public.authorization_scopes(
      id int PRIMARY KEY,company_id int NOT NULL,customer_id int NOT NULL,
      authorization_document_id int,status text NOT NULL,revoked_at timestamptz,
      updated_at timestamptz,metadata jsonb NOT NULL DEFAULT '{}',valid_from date,valid_to date,
      scope_type text NOT NULL DEFAULT 'customer_onboarding',signed_scope_snapshot jsonb NOT NULL DEFAULT '[]',
      covers_grid_owner_data boolean NOT NULL DEFAULT false,
      covers_current_supplier_contract boolean NOT NULL DEFAULT false,
      covers_metering_data boolean NOT NULL DEFAULT false);
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
      AS $$ SELECT current_setting('role') $$;
    CREATE TABLE public.power_of_attorney_events(
      company_id int,power_of_attorney_id int,event_type text,payload jsonb);
    GRANT SELECT ON public.power_of_attorney_events TO service_role;
    -- The writer is compiled and checked by 79166. Its row types are needed even though this fixture never signs.
    CREATE TABLE public.customer_contract_signature_requests(id uuid);
    CREATE TABLE public.customer_contracts(id uuid);
    CREATE TABLE public.customers(id uuid);
    CREATE TABLE public.companies(id uuid);
    CREATE TABLE public.contract_price_snapshots(id uuid);
    CREATE TABLE public.legal_bundle_version_documents(id uuid);
    CREATE TABLE public.legal_bundle_versions(id uuid);
    GRANT SELECT, INSERT, UPDATE ON public.powers_of_attorney,public.customer_authorization_documents,
      public.authorization_scopes TO service_role;
    ${functionSql('gridex_power_of_attorney_revocation_stamp_v1')}
    ${triggerSql('powers_of_attorney_revocation_stamp_tg')}
    -- Legacy expiry predates the synchronizer. Subsequent inserts always derive the expiry.
    ${withHistory ? `INSERT INTO powers_of_attorney(id,company_id,customer_id,status,expires_at)
      VALUES (66,60,6,'signed',now()-interval '1 minute');` : ''}
    ${validity}
    ${writer[0]}
    ${rename[0]}
    ${archive[0]}
    ${readFileSync('supabase/migrations/20270120679201_poa_validity_and_signature_dates.sql', 'utf8')}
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
    ${readFileSync('supabase/migrations/20270120679204_poa_ended_state.sql', 'utf8')}`
}
