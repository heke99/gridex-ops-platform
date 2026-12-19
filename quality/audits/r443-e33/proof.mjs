import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const db = new PGlite()
const schema=fs.readFileSync(process.env.SCHEMA_FILE ?? 'supabase/schema.sql','utf8')
const at=schema.indexOf('CREATE FUNCTION gridex_utilts_binding.wire_tokens_v1(')
await db.exec(`create role service_role; create schema gridex_utilts_binding;
create table public.ediel_messages(id uuid primary key,company_id uuid,message_family text,message_code text,direction text,environment text,raw_payload text);
create table public.ediel_ack_transaction_results(company_id uuid,source_message_id uuid,environment text,disposition text,planned_response_type text,final_response_type text,persisted_series_id uuid);
create table public.meter_reading_series(company_id uuid,source_ediel_message_id uuid,message_code text,is_current boolean default true);
grant insert,select on public.ediel_ack_transaction_results to service_role;
grant insert,update,select on public.meter_reading_series to service_role;
create function public.synthetic_owner_upgrade() returns void language sql security definer set search_path=pg_catalog as $fn$
 update public.ediel_ack_transaction_results set disposition='accepted',planned_response_type='positive_aperak'
$fn$;
`+schema.slice(at,schema.indexOf('END $_$;',at)+8))
await db.exec(fs.readFileSync(new URL('./guard.sql', import.meta.url),'utf8'))
const c='11111111-1111-4111-8111-111111111111', id='22222222-2222-4222-8222-222222222222'
let n=0
for(const [code,env,app,nad,hold] of [
 ['S01','production','DDK-S','DDK',true],['S01','test','DDK-S','DDK',false],
 ['S01','production','DEA-T','DDK',true],['S01','production','DEA-T','DEA',false],
 ['E31','test','DDQ-S','DDK',true],['E31','production','DDK-S','DDQ',true],
 ['E31','production','DDQ-S','DDQ',false],['E31','test','DDQ-T','DDQ',true],
 ['E66','production','DDQ-S','DDK',false]]) {
 const [role,period]=app.split('-')
 const raw="UNA:+.? 'UNB+UNOC:3+1+2+261219:1430+X++23-"+role+"-"+code+"-"+period+"'UNH+1+UTILTS:D:02B:UN'BGM+"+code+"::260+DOC+9'NAD+"+nad+"'IDE+24+X'NAD+DDK+77777'UNT+5+1'UNZ+1+X'"
 await db.exec('truncate public.ediel_messages,public.ediel_ack_transaction_results,public.meter_reading_series')
 await db.query("insert into public.ediel_messages values($1,$2,'UTILTS',$3,'inbound',$4,$5)",[id,c,code,env,raw])
 await db.exec('set role service_role')
 const check=async(sql,deny)=>{if(deny)await assert.rejects(db.exec(sql),e=>e.code==='P0U01'&&e.message==='utilts_settlement_recipient_review');else await db.exec(sql);n++}
 await check(`insert into public.ediel_ack_transaction_results values('${c}','${id}','${env}','internal_review','none')`,false)
 await assert.rejects(db.exec("update public.ediel_ack_transaction_results set disposition='accepted'"),e=>e.code==='42501');n++
 await check("select public.synthetic_owner_upgrade()",hold)
 await check(`insert into public.meter_reading_series values('${c}','${id}','${code}')`,hold)
 await check(`insert into public.ediel_ack_transaction_results values('${c}','${id}','${env}','accepted','positive_aperak')`,hold)
 await check(`insert into public.meter_reading_series values('${c}','${id}','${code}',false)`,hold)
 await check(`insert into public.ediel_ack_transaction_results values('${c}','${id}','${env}','guide_rejected','negative_aperak')`,false)
 await assert.rejects(db.exec(`insert into public.meter_reading_series values('${id}','${id}','${code}')`),e=>e.code==='P0U01'&&e.message==='utilts_source_binding_conflict');n++
 if(hold) assert.deepEqual((await db.query('select disposition from public.ediel_ack_transaction_results where disposition <> $x$guide_rejected$x$')).rows,[{disposition:'internal_review'}])
 await db.exec('reset role')
}
console.log(n,'passed');await db.close()
