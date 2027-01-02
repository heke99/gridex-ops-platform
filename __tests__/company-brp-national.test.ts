import { createHash } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {rpc} }))
vi.mock('@/app/admin/ediel/signed-brp-declarations/actions', () => ({
  registerCompanyBrpAction:vi.fn(),reviewCompanyBrpAction:vi.fn(),revokeCompanyBrpAction:vi.fn(),
}))
import CompanyBrpRegister from '@/app/admin/ediel/signed-brp-declarations/company-register'
import {listCompanyBrp, registerCompanyBrp} from '@/lib/ediel/production/brpRegister'

const actor={companyId:'A',actorUserId:'admin'}
const hash=createHash('sha256').update('prov').digest('hex')
const data={environment:'test',brpEdielId:'10002',gridAreaCode:null,dsoEdielId:null,direction:'both',
  validFrom:'2026-01-01',validThrough:'2026-11-01',sourceReference:'Underlag',sourceVersion:'v1',
  sourceMimeType:'text/plain',sourceBase64:'cHJvdg=='} as const
const id='00000000-0000-4000-8000-000000000001'
const row={...data,status:'registered',registrationId:id,sourceSha256:hash,brpName:'Syntetisk',dsoName:null,
  registeredBy:id,registeredByName:'Person A',registeredAt:'2026-01-01',reviewedByName:null,reviewedAt:null,reviewReason:null,revokedReason:null}
it('visar en rikstäckande uppgift och ett separat undantag med oförändrade rättigheter',async()=>{
  rpc.mockResolvedValueOnce({data:[row]})
  const rows=await listCompanyBrp(actor)
  const html=(canWrite:boolean)=>renderToStaticMarkup(createElement(CompanyBrpRegister,{
    rows,companyId:'A',canWrite,canReview:true,feedback:null,
  }))
  const edit=html(true)
  expect(edit).toContain('Hela Sverige')
  expect(edit).toContain('Undantag')
  expect(edit).toContain('Förbrukning och produktion')
  expect(edit).toContain('2026-11-01')
  // Samma behöriga person som registrerade får godkänna. Ingen andra person krävs.
  expect(edit).toContain('value="approve"')
  expect(edit).not.toContain('48800')
  // Hela Sverige väljs i bolagets inställning, utan underlag.
  expect(edit).not.toContain('value="national"')
  expect(edit).toContain('href="/admin/companies/A#brp"')
})
it('visar bolagets val som ett val, aldrig som ett dokument',async()=>{
  rpc.mockResolvedValueOnce({data:[{...row,basis:'company_choice',status:'approved',sourceReference:'Valt av bolaget',sourceVersion:'1'}]})
  const html=renderToStaticMarkup(createElement(CompanyBrpRegister,{rows:await listCompanyBrp(actor),companyId:'A',canWrite:true,canReview:true,feedback:null}))
  expect(html).toContain('Valt av bolaget')
  expect(html).toContain('Valt av Person A 2026-01-01')
  expect(html).not.toMatch(/Ladda ned underlaget|Återkalla balansansvarig|value="approve"/)
})
it('kräver rätt original och nekar fel datum och halv nationell avgränsning före lagring',async()=>{
  rpc.mockReset().mockResolvedValueOnce({data:{status:'registered',registrationId:id,sourceSha256:hash}})
  expect((await registerCompanyBrp(actor,data)).registrationId).toBe(id)
  for(const bad of [{validThrough:'2025-12-31'},{validFrom:'2026-02-29'},{gridAreaCode:'AAA'},{dsoEdielId:'12345'},{direction:'consumption'}]){
    await expect(registerCompanyBrp(actor,{...data,...bad} as typeof data)).rejects.toThrow('company_brp_registration_invalid')
  }
  expect(rpc).toHaveBeenCalledTimes(1)
  rpc.mockResolvedValueOnce({data:{status:'registered',registrationId:id,sourceSha256:'0'.repeat(64)}})
  await expect(registerCompanyBrp(actor,data)).rejects.toThrow('company_brp_archive_hash_mismatch')
})

it('isolerar ett sexsiffrigt Ediel-id utan att kalla en helt trasig lista tom', async () => {
  const bad = {...row, brpEdielId:'123456'}
  rpc.mockResolvedValueOnce({data:[bad,row]}).mockResolvedValueOnce({data:[bad]})
  expect(await listCompanyBrp(actor)).toMatchObject([{registrationId:id,brpEdielId:'10002'}])
  await expect(listCompanyBrp(actor)).rejects.toThrow('company_brp_list_invalid')
})
