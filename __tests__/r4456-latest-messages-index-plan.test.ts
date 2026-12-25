// r4456: 19.3
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {expect,it} from 'vitest'

type Node={['Index Name']?:string;['Actual Rows']:number;['Rows Removed by Filter']?:number;['Shared Hit Blocks']:number;['Shared Read Blocks']:number;Plans?:Node[]}
const nodes=(node:Node):Node[]=>[node,...(node.Plans??[]).flatMap(nodes)]
const schema=readFileSync('supabase/schema.sql','utf8')
const latest='gridex_ediel_messages_company_latest_idx'
const indexes=[...schema.matchAll(/^CREATE (?:UNIQUE )?INDEX \S+ ON public\.ediel_messages [^]*?;\r?$/gm)].map(match=>match[0])
 // An index over one of our own functions needs the whole schema and serves neither queue.
 .filter(sql=>!/\bgridex_[a-z_]+\./.test(sql))
const own='00000000-0000-4000-8000-00000000000a',other='00000000-0000-4000-8000-00000000000b'
const columns=[...schema.match(/CREATE TABLE public\.ediel_messages \(([^]*?)\n\);/)![1]
 .matchAll(/^\s+([a-z_0-9]+) ([a-z]+(?: with(?:out)? time zone| precision)?(?:\[\])?)/gm)].map(match=>`"${match[1]}" ${match[2]}`)
const where=`company_id='${own}' AND environment='test' AND message_family='PRODAT' AND status='received'`
const queries={
 queue:`SELECT id,status,created_at FROM public.ediel_messages WHERE ${where} ORDER BY created_at DESC LIMIT 100`,
 deadline:`SELECT id,contrl_due_at FROM public.ediel_messages WHERE ${where} AND sender_ediel_id='12345' AND contrl_due_at<clock_timestamp() ORDER BY created_at DESC LIMIT 100`,
}

// The index of a company's newest messages knows neither family nor status. With mixed messages the
// two queues must still be read from an index that does, not by passing over other messages.
// n counts from the newest message. Every second message belongs to the other company.
it.each([
 ['every status and family','(ARRAY[\'received\',\'sent\',\'processed\',\'validated\',\'error\'])[1+n/2%5]','(ARRAY[\'PRODAT\',\'UTILTS\',\'APERAK\',\'CONTRL\'])[1+n/10%4]',100],
 ['one received in a hundred',"CASE WHEN n/2%100=0 THEN 'received' ELSE 'processed' END","CASE WHEN n%3=0 THEN 'UTILTS' ELSE 'PRODAT' END",67],
 ['only the oldest are received',"CASE WHEN n>19000 THEN 'received' ELSE 'processed' END","'PRODAT'",100],
 ['only a few of the oldest are received',"CASE WHEN n>19900 THEN 'received' ELSE 'processed' END","'PRODAT'",50],
])('reads the queues without passing over other messages: %s',async(_name,status,family,rows)=>{
 const db=new PGlite()
 try{
  await db.exec(`CREATE TABLE public.ediel_messages(${columns.join(',')});
   INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_family,status,raw_payload,sender_ediel_id,created_at,contrl_due_at)
   SELECT gen_random_uuid(),(CASE WHEN n%2=0 THEN '${own}' ELSE '${other}' END)::uuid,'test','inbound',${family},${status},repeat(md5(n::text),40),'12345',
    now()-make_interval(secs=>n),now()-make_interval(secs=>1+n%3600) FROM generate_series(1,20000) n`)
  expect(indexes.some(sql=>sql.includes(latest))).toBe(true)
  for(const sql of indexes)await db.exec(sql)
  await db.exec('ANALYZE public.ediel_messages')
  for(const sql of Object.values(queries)){
   const plan=(await db.query<{'QUERY PLAN':[{Plan:Node}]}>('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) '+sql)).rows[0]['QUERY PLAN'][0].Plan
   const used=nodes(plan)
   expect(plan['Actual Rows']).toBe(rows)
   expect(used.flatMap(node=>node['Index Name']??[]),JSON.stringify(plan)).not.toContain(latest)
   expect(Math.max(...used.map(node=>node['Rows Removed by Filter']??0))).toBe(0)
   expect(plan['Shared Hit Blocks']+plan['Shared Read Blocks']).toBeLessThan(200)
  }
 }finally{await db.close()}
},120_000)
