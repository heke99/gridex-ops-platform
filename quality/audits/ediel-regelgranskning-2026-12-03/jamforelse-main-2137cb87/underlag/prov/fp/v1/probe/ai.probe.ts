import {it,vi} from 'vitest'
import fs from 'node:fs'
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: vi.fn(), rpc: vi.fn() } }))
import {parseAiBiTechnicalFile} from '@/lib/ediel/aiListFormat'
it('ai',()=>{
 const out:string[]=[]
 const t=(n:string,s:string)=>{try{const r=parseAiBiTechnicalFile(s);out.push(n+' OK rows='+r.rows.length)}catch(e){out.push(n+' ERR '+(e as Error).message)}}
 const d1='TES;735999888000000086;9;;;;;Korvvägen 18;11820;Stockholm;91109;XX-10150;Z31;11820;M;Z01;L917;195211231864;Pia Bengtsson;;;'
 t('srcExampleHeaderWithSemicolon','AI;99999;Elverket;88888;Elhandlaren;201406021640;;20140601;20140602;Ver20140401;\r\n'+d1+'\r\n')
 t('headerWithoutSemicolon','AI;99999;Elverket;88888;Elhandlaren;201406021640;;20140601;20140602;Ver20140401\r\n'+d1+'\r\n')
 t('srcBIexample','BI;99999;Elverket;88888;Elhandlaren;201406121319;20140801;;;Ver20140401;\r\nTET;735999888000000086;9;TES;;;;;;;;;;;;;;;;;;\r\n')
 fs.writeFileSync('<JMF>/fp/v1/probe/ai.out.txt',out.join('\n'))
})
