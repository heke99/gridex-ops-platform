import {createHash} from 'node:crypto'
import {z02ReadingSql} from './z02ReadingSql'
import {existsSync,readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {PGlite} from '@electric-sql/pglite'
import {CANONICAL_ACK_GUIDE_CONSTRAINTS} from '@/lib/ediel/rulebook/ackGuidePolicy'

type Fixture={db:PGlite;run:(args:(string|null)[])=>Promise<Record<string,unknown>>;forward:string}
const hash=(value:string)=>createHash('sha256').update(value,'utf8').digest('hex')

// The shared fixture builds these from their first migration. Later migrations changed them,
// so the helper replaces them with the captured current schema.
const CURRENT_VALIDATORS=['public.gridex_record_prodat_object_validation_v1','gridex_received_sources.validate_prodat_responses_v1',
 'gridex_received_sources.wire_tokens_bounded_v1','gridex_utilts_binding.wire_tokens_v1','gridex_customer_life_events.wire_partition_v1']
// The rules that check the answer against its original when the outgoing APERAK row is written.
const CURRENT_ANSWER_RULES=['gridex_ack_authority.prodat_envelope_edition_v1','gridex_ack_authority.prodat_original_edition_v1','gridex_ack_authority.wire_v1','gridex_ack_authority.source_match_v1','gridex_ack_authority.prodat_physical_source_objects_v1',
 'gridex_ack_authority.prodat_physical_scoped_outcomes_v1','gridex_ediel_ack_guide.tail_populated_v1','gridex_ediel_ack_guide.date_time_v1',
 'gridex_ediel_ack_guide.validate_prodat_planned_v1','gridex_ediel_ack_guide.prodat_wire_responses_v1','gridex_ediel_ack_guide.prodat_outcomes_v2']
// The rules those validators call or that store the evidence around them.
const CURRENT_EVIDENCE_RULES=['gridex_received_sources.prodat_ignored_rule_v1','gridex_utilts_binding.wire_tokens_by_split_v1',
 'gridex_utilts_binding.prepare_message_v1','gridex_received_sources.append_prodat_validation_v2',
 'gridex_received_sources.append_prodat_validation_v6','gridex_received_sources.validate_prodat_application_v1']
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
 await db.exec(z02ReadingSql(schema))
 for(const name of CURRENT_VALIDATORS)await db.exec(currentDefinition(schema,name))
 // This small replay database contains no mailbox tables. Apply just the
 // forward migration's physical LIN check to the captured validator.
 const forwardSql=readFileSync('supabase/migrations/20270120602000_ediel_prodat_receive_every_subtype.sql','utf8')
 const swap=forwardSql.match(/CREATE FUNCTION pg_temp\.swap_v1[^]*?END \$swap\$;/)?.[0]
 const physical=forwardSql.match(/SELECT pg_temp\.swap_v1\('public\.gridex_record_prodat_object_validation_v1[^]*?nullif\(lin#>>[^]*?\$new\$\);/)?.[0]
 if(!swap||!physical)throw Error('missing_forward_physical_validation')
 if(!currentDefinition(schema,CURRENT_VALIDATORS[0]).includes("nullif(lin#>>'{elements,3,0}'"))await db.exec(swap+'\n'+physical)
 await db.exec('CREATE SCHEMA IF NOT EXISTS gridex_ack_authority;CREATE SCHEMA IF NOT EXISTS gridex_ediel_ack_guide;CREATE SCHEMA IF NOT EXISTS gridex_ediel_source_rules')
 await db.exec('SET check_function_bodies=off')
 const queue=[...CURRENT_ANSWER_RULES,...CURRENT_EVIDENCE_RULES]
 for(const name of queue)await db.exec(currentDefinition(schema,name))
 // Since 20270120679380 the writer locks the tables of the whole evidence graph in one fixed order. The ones that
 // this small database does not have are empty here. Only their names matter for the lock.
 const locked=/LOCK TABLE ([^;]+) IN SHARE MODE;/.exec(currentDefinition(schema,'gridex_received_sources.append_prodat_validation_v6'))?.[1]
 if(!locked)throw Error('current_prodat_evidence_lock_required')
 for(const table of locked.split(',').map(name=>name.trim()))await db.exec(`CREATE SCHEMA IF NOT EXISTS ${table.split('.')[0]};CREATE TABLE IF NOT EXISTS ${table}()`)
 // A current rule may call a function that no early migration created. Load those too.
 const known=new Set((await db.query<{name:string}>("SELECT n.nspname||'.'||p.proname name FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace")).rows.map(row=>row.name))
 const spaces=new Set((await db.query<{name:string}>('SELECT nspname name FROM pg_namespace')).rows.map(row=>row.name))
 for(const name of queue){
  for(const [called,space] of currentDefinition(schema,name).matchAll(/\b(gridex_[a-z0-9_]+)\.[a-z0-9_]+(?=\()/g)){
   if(known.has(called)||!spaces.has(space)||!schema.includes('CREATE FUNCTION '+called+'('))continue
   known.add(called);queue.push(called);await db.exec(currentDefinition(schema,called))
  }
 }
 await db.exec('SET check_function_bodies=on')
 return {
  close:()=>db.close(),
  /** The scope and outcome the database reads from an APERAK for this original. */
  async scopes(aperak:string,raw:string){
   return (await db.query<{scopes:Array<{scope:string;reference:string;physicalReference:unknown;outcome:string}>}>(
    'SELECT gridex_ack_authority.prodat_physical_scoped_outcomes_v1($1,$2) scopes',[aperak,raw])).rows[0].scopes
  },
  /** What the outgoing row checks say about one APERAK: the guide, the recorded plan and the scope. */
  async answer(aperak:string,raw:string,facet:{objects:unknown;responses:unknown}){
   const text=JSON.stringify
   const {rows}=await db.query<{planned:boolean;recorded:boolean;outcomes:unknown;physical:unknown}>(`WITH a AS(SELECT gridex_ediel_ack_guide.prodat_wire_responses_v1($1,$4::text::jsonb) responses)
    SELECT gridex_ediel_ack_guide.validate_prodat_planned_v1($1,$2,$3::text::jsonb,$4::text::jsonb) planned,
     (SELECT jsonb_agg(x ORDER BY x::text) FROM a,jsonb_array_elements(a.responses)x)=
     (SELECT jsonb_agg(x ORDER BY x::text) FROM jsonb_array_elements($5::text::jsonb)x) recorded,
     gridex_ediel_ack_guide.prodat_outcomes_v2($1,$2,$4::text::jsonb) outcomes,gridex_ack_authority.prodat_physical_scoped_outcomes_v1($1,$2) physical`,
    [aperak,raw,text({constraints:CANONICAL_ACK_GUIDE_CONSTRAINTS}),text(facet.objects),text(facet.responses)])
   return rows[0]
  },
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
