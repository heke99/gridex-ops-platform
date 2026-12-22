import {createHash} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {PGlite} from '@electric-sql/pglite'

type Fixture={db:PGlite;run:(args:(string|null)[])=>Promise<Record<string,unknown>>;forward:string}
const hash=(value:string)=>createHash('sha256').update(value,'utf8').digest('hex')

// The shared fixture builds these from their first migration. Later migrations changed them,
// so the helper replaces them with the captured current schema.
const CURRENT_VALIDATORS=['public.gridex_record_prodat_object_validation_v1','gridex_received_sources.validate_prodat_responses_v1',
 'gridex_received_sources.wire_tokens_bounded_v1','gridex_utilts_binding.wire_tokens_v1','gridex_customer_life_events.wire_partition_v1']
function currentDefinition(schema:string,name:string):string{
 const start=schema.indexOf('CREATE FUNCTION '+name+'(')
 const rest=schema.slice(start),tag=/\bAS (\$[a-zA-Z0-9_]*\$)/.exec(rest)
 const end=tag?rest.indexOf(tag[1]+';',tag.index+tag[0].length):-1
 if(start<0||!tag||end<0)throw new Error('CURRENT_VALIDATOR_REQUIRED:'+name)
 return rest.slice(0,end+tag[1].length+1).replace('CREATE FUNCTION','CREATE OR REPLACE FUNCTION')
}

/** Runs the arguments of gridex_record_prodat_source_validation_v6 through the real migrated
 * SQL validators in PGlite. Every call is rolled back. Registry and legal admission stay the
 * declared inputs of the shared fixture; this proves the facet rules, not native admission. */
export async function createProdatSourceValidationSql(){
 const replay=await import(/* @vite-ignore */ pathToFileURL(resolve('scripts/ediel-prodat-equivalent-canonical-replay-sql-regression.mjs')).href) as {createReplayFixture:()=>Promise<Fixture>}
 const {db,run,forward}=await replay.createReplayFixture()
 if(existsSync(forward))await db.exec(readFileSync(forward,'utf8'))
 const schema=readFileSync('supabase/schema.sql','utf8')
 for(const name of CURRENT_VALIDATORS)await db.exec(currentDefinition(schema,name))
 return {
  close:()=>db.close(),
  /** The receipt, or the exact refusal the database raises. */
  async record(args:Record<string,unknown>,raw:string,code:string,company=String(args.p_company_id)):Promise<Record<string,unknown>|{refused:string}>{
   await db.exec('BEGIN')
   try{
    const source=String(args.p_source_message_id)
    await db.query('INSERT INTO companies VALUES($1) ON CONFLICT DO NOTHING',[company])
    await db.query("INSERT INTO ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,raw_payload) VALUES($1,$2,$3,'inbound','edifact','PRODAT',$4,$5)",[source,company,args.p_environment,code,raw])
    await db.query('INSERT INTO gridex_received_sources.sources(source_message_id,company_id,environment,payload_hash,raw_payload) VALUES($1,$2,$3,$4,$5)',[source,company,args.p_environment,hash(raw),raw])
    await db.query('INSERT INTO legal_context_fixture VALUES($1,$2)',[source,{companyId:company}])
    await db.query('INSERT INTO declared_receipt_custody VALUES($1,$2)',[source,hash(raw)])
    return await run(['p_company_id','p_environment','p_source_message_id','p_source_payload_hash','p_facts_text','p_ignored_fields_text','p_object_facts_text','p_response_facts_text','p_application_facts_text','p_source_function_facts_text'].map(key=>(args[key]??null) as string|null))
   }catch(error){return {refused:error instanceof Error?error.message:String(error)}}
   finally{await db.exec('ROLLBACK')}
  },
 }
}
