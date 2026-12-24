// r4456: NY.56
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import Page from '@/app/admin/billing/ai-parser/page'
import { reviewDocumentAiExtractionAction } from '@/app/admin/billing/ai-parser/actions'

const io=vi.hoisted(()=>({ company:'A', rows:[] as Record<string,unknown>[], review:vi.fn(), write:true }))
vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/lib/admin/guards',()=>({requireAdminPageKeyAccess:async()=>({}),requireAdminActionAccess:async()=>({})}))
vi.mock('@/lib/admin/actionPresentation',()=>({canPresentAdminAction:async()=>io.write}))
vi.mock('@/lib/tenant/adminScope',()=>({resolveAdminSelectedCompanyReadScope:async()=>({companyId:io.company})}))
vi.mock('@/lib/tenant/scope',()=>({requireOperationalCompanyId:async()=>io.company}))
vi.mock('@/lib/customers/documentAiExtraction',()=>({
  createDocumentAiExtraction:vi.fn(),reviewDocumentAiExtraction:io.review,
  hasPowerOfAttorney:(raw:string)=>/fullmakt/i.test(raw),
}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({
  auth:{getUser:async()=>({data:{user:{id:'actor'}}})},
  from:()=>({select:()=>({eq:(key:string,id:string)=>({order:()=>({limit:async()=>({
    data:io.rows.filter(row=>row[key]===id),
  })})})})}),
})}))
function row(company:string,recipientAssessment?:string,raw_text='Fullmakt') {
  return {id:company,company_id:company,raw_text,extracted_fields:{recipientAssessment},detected_authorizations:[{}],
    review_notes:'Tidigare notering',status:'needs_review',created_at:'2026-01-01'}
}
const page=async()=>renderToStaticMarkup(await Page())
beforeEach(()=>{io.company='A';io.write=true;io.review.mockReset()})

it.each(['ambiguous','unidentified',undefined])('visar tom bekräftelse och kräver en egen motivering för %s',async assessment=>{
  io.rows=[row('A',assessment),row('B','mismatch'),row('21660','match')]
  const html=await page()
  expect(html).toContain('name="recipient_confirmed"')
  expect(html).not.toContain('checked=""')
  expect(html).not.toContain('value="Tidigare notering"')
  expect(html).toContain('Skäl')
  expect(html).not.toContain('Godkännande är spärrat')
  io.company='B'
  const mismatch=await page()
  expect(mismatch).toContain('Godkännande är spärrat')
  expect(mismatch).not.toContain('value="approved_for_manual_create"')
  expect(mismatch).not.toContain('name="recipient_confirmed"')
  io.company='21660'
  expect(await page()).not.toContain('name="recipient_confirmed"')
})
it('kräver inget mottagarbeslut för vanliga avtal och lämnar läsaren utan formulär',async()=>{
  io.rows=[row('A','mismatch','Elavtal. Ombud: Test Person')]
  expect(await page()).toContain('value="approved_for_manual_create"')
  expect(await page()).not.toContain('Godkännande är spärrat')
  io.rows=[row('A','ambiguous')]
  io.write=false
  expect(await page()).not.toContain('<form')
})
it('tar handläggaren och bolaget från sessionen och för vidare ett aktivt val',async()=>{
  const data=new FormData()
  for (const [key,value] of Object.entries({status:'approved_for_manual_create',extraction_id:'case',company_id:'B',
    actor_user_id:'other',recipient_confirmed:'yes',review_notes:'  Läst originalet  '})) data.set(key,value)
  await reviewDocumentAiExtractionAction(data)
  expect(io.review).toHaveBeenCalledWith({companyId:'A',actorUserId:'actor',extractionId:'case',status:'approved_for_manual_create',
    recipientConfirmed:true,reviewNotes:'Läst originalet'})
  data.delete('recipient_confirmed')
  await reviewDocumentAiExtractionAction(data)
  expect(io.review.mock.lastCall?.[0].recipientConfirmed).not.toBe(true)
})

it('visar uppgift saknas när mottagarens nummer inte kan identifieras',async()=>{
  io.rows=[row('A','unidentified')]
  expect(await page()).toContain('Uppgift saknas')
})
