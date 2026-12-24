// r4456: NY.32
import { afterEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/cron/gdpr/ai-retention/route'

const rpc = vi.hoisted(()=>vi.fn())
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('@/lib/gdpr/retentionCronCompanies',()=>({listRetentionCronCompanyIds:async()=>['A','B','own']}))
const request=(authorized=true,query='')=>new NextRequest('https://example.test/cron'+query,
  {headers:authorized?{Authorization:'Bearer synthetic'}:{}})
afterEach(()=>{vi.unstubAllEnvs();rpc.mockReset()})
it('kräver behörighet och provar separat per bolag utan gallring som förval',async()=>{
 vi.stubEnv('AI_RETENTION_CRON_SECRET','synthetic')
 vi.stubEnv('AI_RETENTION_ENABLED','false')
 expect((await GET(request(false))).status).toBe(401)
 expect(rpc).not.toHaveBeenCalled()
 rpc.mockResolvedValue({data:{eligible:1,held:0,purged:0}})
 expect(await (await GET(request())).json()).toMatchObject({ok:true,dryRun:true,eligible:3,purged:0})
 expect(rpc.mock.calls.map(x=>x[1])).toEqual(['A','B','own'].map(p_company=>({p_company,p_preview:true})))
})
it('ett fel får inte ge grönt resultat eller hindra övriga bolag',async()=>{
 vi.stubEnv('AI_RETENTION_CRON_SECRET','synthetic')
 vi.stubEnv('AI_RETENTION_ENABLED','true')
 rpc.mockRejectedValueOnce(new Error()).mockResolvedValue({data:{eligible:1,held:0,purged:1}})
 expect(await (await GET(request())).json()).toMatchObject({ok:false,failed:1,dryRun:false,purged:2})
 expect(rpc).toHaveBeenLastCalledWith('gridex_ai_retention_v1',{p_company:'own',p_preview:false})
 await GET(request(true,'?dry_run=1'))
 expect(rpc).toHaveBeenLastCalledWith('gridex_ai_retention_v1',{p_company:'own',p_preview:true})
})
