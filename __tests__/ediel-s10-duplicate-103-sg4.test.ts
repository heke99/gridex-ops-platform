// ediel-defect: E-DUBBLETT-SG4
// 40/103-svaret: ett SG3 per eget objekt, högst två SG4 RFF (P 26.A r4 s. 97).
// TS-byggaren anropas direkt; SQL-vakten require_wire_v1 körs i PGlite med den
// ursprungliga kroppen och framåtmigreringen 20261212200100. Tokeniseringen och
// guidevalideringen är stubbar (de prövas i sina egna sviter).
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest'
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:vi.fn()}}))
import {duplicate103ErcGroups,duplicate103ObjectReferences} from '@/lib/ediel/inbound/duplicateResponses'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'

const source=(objects:string[][])=>"UNA:+.? 'UNB+UNOC:3+A:14+B:14+260101:1200+REF'UNH+1+PRODAT:D:96A:UN:E2SE6A'BGM+Z04+DOC+9'"+
 objects.map(([lin,...lis],i)=>`LIN+${i+1}++${lin}:SVK:260'`+lis.map(li=>`RFF+LI:${li}'`).join('')).join('')+"UNT+9+1'UNZ+1+REF'"
const ack=(groups:string[])=>"UNA:+.? 'UNB+UNOC:3+B:14+A:14+260101:1201+ACK'UNH+1+APERAK:D:96A:UN:E2SE6A'BGM+++27'DTM+137:202601011201:203'DTM+178:202601011200:203'RFF+ACW:DOC'NAD+FR+B::SVK'NAD+DO+A::SVK'"+
 groups.map(g=>g+"'").join('')+"UNT+9+1'UNZ+1+ACK'"
const built=(src:string)=>ack(duplicate103ErcGroups(duplicate103ObjectReferences(tokenizeEdifact(src))))

describe('TS: duplicate103ErcGroups',()=>{
 it('ett objekt med Z07 och LI ger ett SG3 med två RFF',()=>{
  expect(duplicate103ErcGroups(duplicate103ObjectReferences(tokenizeEdifact(source([['P1','L1']]))))).toEqual(['ERC+40::260','FTX+AAO++103::260+Dubblett av meddelandet','RFF+Z07:P1','RFF+LI:L1'])
 })
 it('två objekt ger två SG3, aldrig fler än två RFF per SG3',()=>{
  const g=duplicate103ErcGroups(duplicate103ObjectReferences(tokenizeEdifact(source([['P1','L1'],['P2','L2','L3']]))))
  expect(g.filter(s=>s.startsWith('ERC'))).toHaveLength(3)
  expect(g.filter(s=>s.startsWith('RFF'))).toEqual(['RFF+Z07:P1','RFF+LI:L1','RFF+Z07:P2','RFF+LI:L2','RFF+LI:L3'])
 })
})

let db:PGlite
const tokens=(raw:string)=>{const w=tokenizeEdifact(raw);return w.segments.map((s,i)=>{const n=Math.max(0,s.raw.split('+').length-1);return {tag:s.tag,index:i,elements:[[s.tag],...Array.from({length:n},(_,k)=>segmentComposite(s,k+1,w.una))]}})}
const guard=async(raw:string,src:string)=>{
 for(const r of [raw,src])await db.query('insert into stub_tokens values($1,$2::jsonb) on conflict do nothing',[r,JSON.stringify(tokens(r))])
 try{await db.query("select gridex_ediel_duplicate_responses.require_wire_v1($1,$2,'{}'::jsonb)",[raw,src]);return 'ok'}catch(e){return (e as Error).message}
}
beforeAll(async()=>{
 db=new PGlite()
 await db.exec(`create role anon;create role authenticated;create role service_role;
  create schema gridex_received_sources;create schema gridex_ediel_ack_guide;create schema gridex_ediel_duplicate_responses;
  create table stub_tokens(raw text primary key,t jsonb);
  create function gridex_received_sources.closure_wire_tokens_v2(raw text) returns jsonb language sql as $$select t from public.stub_tokens where stub_tokens.raw=$1$$;
  create function gridex_ediel_ack_guide.validate_v1(a text,b text,c jsonb) returns boolean language sql as $$select true$$;
  create function gridex_ediel_ack_guide.require_fresh_ack_envelope_v1(a text,b text) returns void language sql as $$select$$;`)
 const original=readFileSync('supabase/migrations/20261001124000_ediel_genuine_reception_duplicate_103_response_owner.sql','utf8')
 const start=original.indexOf('CREATE FUNCTION gridex_ediel_duplicate_responses.require_wire_v1')
 await db.exec(original.slice(start,original.indexOf('END $$;',start)+'END $$;'.length))
})
afterAll(async()=>{await db?.close()})

describe('SQL: require_wire_v1 före och efter framåtmigreringen',()=>{
 const one=source([['P1','L1']]),two=source([['P1','L1'],['P2','L2']])
 it('den gamla kroppen håller ett korrekt svar med Z07+LI (felet)',async()=>{
  expect(await guard(built(one),one)).toContain('ediel_duplicate_strict_96a_scope_held')
 })
 it('migreringen byter kroppen, är idempotent och godtar ett SG3 per objekt',async()=>{
  const m=readFileSync('supabase/migrations/20261212200100_ediel_duplicate_103_object_groups.sql','utf8')
  await db.exec(m);await db.exec(m)
  expect(await guard(built(one),one)).toBe('ok')
  expect(await guard(built(two),two)).toBe('ok')
 })
 it('tappad referens, korsade objekt och tre RFF i ett SG3 avvisas',async()=>{
  const E='ERC+40::260',F='FTX+AAO++103::260+Dubblett av meddelandet'
  expect(await guard(ack([E,F,'RFF+Z07:P1']),one)).toContain('ediel_duplicate_known_own_reference_required')
  expect(await guard(ack([E,F,'RFF+Z07:P1','RFF+LI:L2',E,F,'RFF+Z07:P2','RFF+LI:L1']),two)).toContain('ediel_duplicate_object_reference_mismatch')
  expect(await guard(ack([E,F,'RFF+Z07:P1','RFF+LI:L1','RFF+LI:L2']),two)).toContain('ediel_duplicate_strict_96a_scope_held')
 })
 it('fel förvillkor (ändrad kropp) avbryter migreringen',async()=>{
  const fresh=new PGlite()
  await fresh.exec(`create schema gridex_ediel_duplicate_responses;create function gridex_ediel_duplicate_responses.require_wire_v1(raw text,source_raw text,projection jsonb) returns void language plpgsql as $$BEGIN END$$;`)
  await expect(fresh.exec(readFileSync('supabase/migrations/20261212200100_ediel_duplicate_103_object_groups.sql','utf8'))).rejects.toThrow('precondition_failed')
  await fresh.close()
 })
})
