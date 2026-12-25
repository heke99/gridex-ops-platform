// Native SQL proof for F-DB3: the ack-guide edition a30473a3… (20261001034855)
// is missing in a production-shaped catalog that only holds 41a7a8b7… and
// b01e73a2…. Each case builds that shape inside one rolled-back transaction.
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {describe,expect,it} from 'vitest'

const url=process.env.GRIDEX_NATIVE_DB_URL??'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const migrations=resolve(__dirname,'../supabase/migrations')
const lines=(file:string)=>readFileSync(resolve(migrations,file),'utf8').split('\n')
const A304='a30473a34535076e12e46386563adb3fa36431a0e7a245fc1be666c5737e8708'
const V41A7='41a7a8b75d6ad607383b5a8a851651d5189528a66e8b4541f78e9d4acd32a1aa'
const B01E='b01e73a248e25439ebaa8385660eeab6cc16c20406f27be32f36b1309bb20b71'
// 20270120625001 publishes this newer edition. It did not exist in the catalog that these cases describe.
const V7D13='7d1348dafc42f72a6eec5d23f33176aec2467829f8a6a36f894f884849a1a5f4'
const literal=(value:string)=>"'"+value.replaceAll("'","''")+"'"

type Outcome={ok:true,rows:string[]}|{ok:false,sqlstate:string,message:string}
function run(body:string):Outcome {
 try {
  const out=execFileSync('psql',[url,'-XAtq','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose'],{
   input:`BEGIN;\n${body}\nROLLBACK;\n`,encoding:'utf8',timeout:60000,stdio:['pipe','pipe','pipe'],maxBuffer:4_000_000,
  })
  return {ok:true,rows:out.split('\n').filter(Boolean)}
 } catch(error) {
  const stderr=String((error as {stderr?:string}).stderr??'')
  const match=/ERROR:\s+([0-9A-Z]{5}):\s+(.*)/.exec(stderr)
  if(!match)throw Error('native_sql_unexpected_failure:'+stderr)
  return {ok:false,sqlstate:match[1],message:match[2].trim()}
 }
}
const wrapped=(statement:string)=>'$gridexfixture$'+statement.replace(/;\s*$/,'')+'$gridexfixture$'

// Production shape: only 41a7/b01e (+ their extension), no a30473.
function productionShape():string {
 const current=lines('20261021052940_ediel_swedish_utilts25a5_registry_and_source_editions.sql')
 return `SET LOCAL session_replication_role = replica;
  ${[A304,V7D13].map(version=>`DELETE FROM gridex_ediel_ack_guide.source_bindings WHERE source_version=${literal(version)};
  DELETE FROM gridex_ediel_ack_guide.err_reason_source_editions WHERE source_version=${literal(version)};
  DELETE FROM gridex_ediel_ack_guide.edition_extensions WHERE ${literal(version)} IN (original_source_version,extended_source_version);
  DELETE FROM gridex_ediel_ack_guide.editions WHERE source_version=${literal(version)};`).join('\n  ')}
  DO $shape$ BEGIN
   IF NOT EXISTS(SELECT FROM gridex_ediel_ack_guide.editions WHERE source_version=${literal(V41A7)}) THEN
    EXECUTE ${wrapped(current[32]+'\n'+current[33])}; END IF;
   IF NOT EXISTS(SELECT FROM gridex_ediel_ack_guide.editions WHERE source_version=${literal(B01E)}) THEN
    EXECUTE ${wrapped(current[36]+'\n'+current[37])}; END IF;
   IF NOT EXISTS(SELECT FROM gridex_ediel_ack_guide.edition_extensions WHERE original_source_version=${literal(V41A7)}) THEN
    EXECUTE ${wrapped(current[38]+'\n'+current[39])}; END IF;
  END $shape$;
  SET LOCAL session_replication_role = origin;`
}
// The naive backfill the coordinator observed: 20261001034855 lines 7–10, now.
function lateVerbatimInstall():string {
 const original=lines('20261001034855_ediel_prodat_aperak_unused_document_fields.sql')
 return original.slice(6,10).join('\n')
}
function forwardMigration():string {
 return lines('20261201100200_install_prodat_unused_ack_guide_edition.sql')
  .filter(line=>line!=='BEGIN;'&&line!=='COMMIT;').join('\n')
}
function bindTechnical():string {
 const company=randomUUID(),message=randomUUID()
 return `SET LOCAL session_replication_role = replica;
  INSERT INTO public.companies(id,name,status) VALUES(${literal(company)},'Synthetic ack guide','active');
  INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,raw_payload,message_code)
  VALUES(${literal(message)},${literal(company)},'test','inbound','UTILTS','UNA:+.? ''','E66');
  SET LOCAL session_replication_role = origin;
  SELECT gridex_ediel_ack_guide.bind_source_before_registered_scope_v1(m,'technical',
   jsonb_build_object('companyId',${literal(company)},'observedAt',clock_timestamp()))
  FROM public.ediel_messages m WHERE m.id=${literal(message)};
  SELECT b.source_version||'|'||(gridex_ediel_ack_guide.projection_for_original_v1(b.source_version)->'registeredGuideScopes'
    @> '[{"family":"UTILTS","guideVersion":"25-A-5","guideRevision":"5"}]')::text
  FROM gridex_ediel_ack_guide.source_bindings b WHERE b.source_message_id=${literal(message)};`
}

describe('F-DB3 ack-guide edition a30473 and registered-scope edition choice',()=>{
 it('reproduces the production defect: outbound PRODAT check finds no a30473 row',()=>{
  expect(run(productionShape()+`SELECT gridex_ediel_ack_guide.require_prodat_unused_document_v1('UNA:+.? ''');`))
   .toEqual({ok:false,sqlstate:'P0002',message:'query returned no rows'})
 })
 it('keeps binding to b01e when a30473 is installed after it',()=>{
  const result=run(productionShape()+lateVerbatimInstall()+`
   SELECT (a.installed_at>b.installed_at)::text FROM gridex_ediel_ack_guide.editions a,gridex_ediel_ack_guide.editions b
   WHERE a.source_version=${literal(A304)} AND b.source_version=${literal(B01E)};`+bindTechnical())
  expect(result).toEqual({ok:true,rows:['true',`${B01E}|true`]})
 })
 it('binds a new original to the current edition, also when a30473 is installed again after it',()=>{
  expect(run(bindTechnical())).toEqual({ok:true,rows:[`${V7D13}|true`]})
  const later=`SET LOCAL session_replication_role = replica;
   UPDATE gridex_ediel_ack_guide.editions SET installed_at=(SELECT max(installed_at) FROM gridex_ediel_ack_guide.editions)+interval '1 microsecond' WHERE source_version=${literal(A304)};
   SET LOCAL session_replication_role = origin;`
  expect(run(later+bindTechnical())).toEqual({ok:true,rows:[`${V7D13}|true`]})
 })
 it('forward migration installs a30473 exactly, idempotently, and unblocks the outbound check',()=>{
  const result=run(productionShape()+forwardMigration()+forwardMigration()+`
   SELECT gridex_ediel_ack_guide.require_prodat_unused_document_v1('UNA:+.? ''');
   SELECT count(*)::text FROM gridex_ediel_ack_guide.editions WHERE source_version=${literal(A304)};`+bindTechnical())
  expect(result).toEqual({ok:true,rows:['1',`${B01E}|true`]})
 })
 it('forward migration refuses a diverging existing a30473 row',()=>{
  const original=lines('20261001034855_ediel_prodat_aperak_unused_document_fields.sql')
  const tampered=original.slice(6,8).join('\n').replace(`"sourceVersion":"${A304}"`,`"sourceVersion":"${A304}","tampered":true`)
   .replace("value->'projection' FROM","value->'projection'||'{\"tampered\":true}' FROM")
  expect(run(productionShape()+tampered+forwardMigration()))
   .toEqual({ok:false,sqlstate:'P0001',message:'ediel_ack_guide_prodat_unused_edition_diverged'})
 })
})
