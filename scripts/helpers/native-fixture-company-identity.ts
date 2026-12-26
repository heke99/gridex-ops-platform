// Local native-fixture allocation only. Production identity constraints stay authoritative.
import {setTimeout as delay} from 'node:timers/promises'
import {isValidSwedishOrganizationNumber} from '../../e2e/production/helpers/swedish-organization-number.mjs'

type Sql=<T>(query:string)=>T
/** The native fixtures sign contracts with an invoice fee and stand for agreements made earlier.
 * The database refuses such an agreement when it is signed today or later (gridex_consumer_invoice_fee_refused_v1), and the signing
 * command stamps the real time. That single rule is therefore off while the agreement is signed, and only then. Everything
 * after the signing runs with the rule on, as in production, and the schema snapshot sees the original function.
 * Returns the original definition, or null while another signing has the rule off. */
export const SUSPEND_INVOICE_FEE_RULE_SQL = `BEGIN;
 DO $lock$ BEGIN PERFORM pg_catalog.pg_advisory_xact_lock(2027010101); END $lock$;
 SELECT to_jsonb((SELECT pg_catalog.pg_get_functiondef(p.oid) FROM pg_catalog.pg_proc p
  WHERE p.oid='public.gridex_consumer_invoice_fee_refused_v1(public.customer_contracts,timestamptz)'::regprocedure AND p.prosrc<>'SELECT false'));
 CREATE OR REPLACE FUNCTION public.gridex_consumer_invoice_fee_refused_v1(p_contract public.customer_contracts, p_agreed_at timestamptz) RETURNS boolean
  LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS 'SELECT false';
 COMMIT;`
/** Puts the original function back and answers whether it is exactly the same again. */
export const restoreInvoiceFeeRuleSql = (definition:string):string => `BEGIN;
 DO $lock$ BEGIN PERFORM pg_catalog.pg_advisory_xact_lock(2027010101); END $lock$;
 ${definition};
 SELECT to_jsonb(pg_catalog.pg_get_functiondef('public.gridex_consumer_invoice_fee_refused_v1(public.customer_contracts,timestamptz)'::regprocedure)='${definition.replaceAll("'","''")}');
 COMMIT;`

// A second signing in the same process shares the open window. One in another process waits until the rule is back.
let users=0,original:Promise<string>|null=null
async function suspended(sql:Sql):Promise<string>{
 for(let attempt=0;attempt<600;attempt++){
  const definition=sql<string|null>(SUSPEND_INVOICE_FEE_RULE_SQL)
  if(definition)return definition
  await delay(200)
 }
 throw Error('native_invoice_fee_rule_left_off')
}
export async function suspendInvoiceFeeRule(sql:Sql):Promise<void>{
 users++
 try{await(original??=suspended(sql))}catch(error){users--;original=null;throw error}
}
export async function restoreInvoiceFeeRule(sql:Sql):Promise<void>{
 if(users===0||--users>0||!original)return
 // Closed before the wait, so that a new signing waits for its own window.
 const window=original
 original=null
 const definition=await window
 if(sql<boolean>(restoreInvoiceFeeRuleSql(definition))!==true)throw Error('native_invoice_fee_rule_not_restored')
}
export async function withEarlierAgreement<T>(sql:Sql,sign:()=>Promise<T>):Promise<T>{
 // DB01 runs the current signing code on BASE56 plus a closed set of Ediel forwards.
 // That database predates the fee migration. Do not invent a function there to suspend.
 if(process.env.GRIDEX_DB01_NATIVE_PHASE==='current' && process.env.DB01_BASE_SHA==='56e58b95518ec4d5eef210ba16ba46228afb40ac'){
  const beforeFee=sql<boolean>(`SELECT to_jsonb(
   NOT EXISTS (SELECT FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('gridex_consumer_invoice_fee_refused_v1','gridex_guard_consumer_invoice_fee_v1'))
   AND NOT EXISTS (SELECT FROM pg_catalog.pg_trigger WHERE tgname='zzz_consumer_invoice_fee'
    AND tgrelid IN ('public.customer_contracts'::regclass,'public.customer_contract_signature_requests'::regclass)))`)
  if(beforeFee!==true)throw Error('db01_native_unexpected_invoice_fee_rule')
  return sign()
 }
 await suspendInvoiceFeeRule(sql)
 try{return await sign()}finally{await restoreInvoiceFeeRule(sql)}
}

/** Apply the original synthetic legal fields once and return the actual stored
 * organisation number. Only the exact occupied-company-org constraint permits
 * trying the next supplied valid candidate; every other SQL failure propagates. */
export function nativeFixtureCompanyIdentitySql(companyId:string,organizationNumbers:readonly string[]):string{
 if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(companyId))throw Error('native_fixture_company_uuid_required')
 if(organizationNumbers.length===0||organizationNumbers.length>32||organizationNumbers.some(value=>!isValidSwedishOrganizationNumber(value))){
  throw Error('native_fixture_company_valid_org_candidates_required')
 }
 const candidates=organizationNumbers.map(value=>`'${value.replace(/\D/g,'')}'`).join(',')
 return `BEGIN;
 DO $native_fixture_company_org$
 DECLARE candidate text;assigned boolean:=false;violated_constraint text;violated_table text;violated_schema text;
 BEGIN
  FOREACH candidate IN ARRAY ARRAY[${candidates}]::text[] LOOP
   BEGIN
    UPDATE public.companies SET legal_name='Synthetic Archive AB',org_number=candidate,
      address_line_1='Testgatan 1',postal_code='123 45',city='Teststad',country_code='SE',
      support_email='service@example.invalid',phone='0101234567',website='https://example.invalid'
     WHERE id='${companyId}'::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'native_fixture_company_required';END IF;
    assigned:=true;EXIT;
   EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS violated_constraint=CONSTRAINT_NAME,violated_table=TABLE_NAME,violated_schema=SCHEMA_NAME;
    IF violated_constraint IS DISTINCT FROM 'ux_companies_normalized_org'
      OR violated_table IS DISTINCT FROM 'companies' OR violated_schema IS DISTINCT FROM 'public' THEN RAISE;END IF;
   END;
  END LOOP;
  IF NOT assigned THEN RAISE EXCEPTION 'native_fixture_company_org_candidates_exhausted';END IF;
 END $native_fixture_company_org$;
 SELECT to_jsonb(org_number) FROM public.companies WHERE id='${companyId}'::uuid;
 COMMIT;`
}
