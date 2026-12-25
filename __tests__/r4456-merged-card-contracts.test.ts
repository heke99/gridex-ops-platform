// r4456: KUND-1
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { MergedCardContracts } from '@/components/admin/customers/contracts/MergedCardContracts'

const io=vi.hoisted(()=>({ids:vi.fn(),guard:vi.fn(),contracts:vi.fn(),documents:vi.fn()}))
vi.mock('@/lib/customers/mergedReadIds',()=>({mergedReadIds:io.ids}))
vi.mock('@/lib/customers/protectedIdentity',()=>({protectedCustomerAccess:io.guard}))
vi.mock('@/lib/customer-contracts/db',()=>({listCustomerContractsByCustomerId:io.contracts}))
vi.mock('@/lib/customer-contracts/documents',()=>({listCustomerContractDocuments:io.documents}))
const render=async(companyId='A')=>renderToStaticMarkup(await MergedCardContracts({customerId:'primary',companyId,actorUserId:'agent'}))
const hash='f'.repeat(64)
beforeEach(()=>{
  vi.resetAllMocks()
  io.ids.mockImplementation(async company=>company==='A'?['primary','secondary','earlier']:['primary'])
  io.guard.mockResolvedValue('none')
  io.contracts.mockImplementation(async customer_id=>[
    {id:customer_id,customer_id,company_id:'A',contract_name:'Avtal '+customer_id,status:'signed',document_sha256:hash,withdrawal_deadline_at:'2027-01-02'},
    {id:'draft',customer_id,company_id:'A',status:'draft',contract_name:'Ej klart'},
    {id:'other',customer_id,company_id:'B',status:'signed',contract_name:'Annat bolag'},
    {id:'foreign',customer_id:'another',company_id:'A',status:'signed',contract_name:'Annan kund'},
  ])
  io.documents.mockResolvedValue([
    {id:'first',customer_contract_id:'secondary',document_type:'signed_contract_pdf',document_sha256:hash},
    {id:'wrong',customer_contract_id:'earlier',document_type:'signed_contract_pdf',document_sha256:'1'.repeat(64)},
  ])
})
it('visar tidigare tecknade avtal utan formulär och länkar bara till rätt original',async()=>{
  const html=await render()
  expect(io.ids).toHaveBeenCalledWith('A',['primary'])
  expect(html).toContain('Avtal secondary')
  expect(html).toContain('Avtal earlier')
  expect(html).toContain('/api/admin/customer-contract-documents/first')
  expect(html).toContain('2027-01-04')
  expect(html).not.toMatch(/<form|wrong|Ej klart|Annat bolag|Annan kund|Avtal primary/)
  expect(io.documents).toHaveBeenCalledWith(['secondary','earlier'],{companyId:'A'})
  expect(io.contracts).toHaveBeenCalledWith('secondary',{companyId:'A'})
})
it('öppnar inte avtal från ett spärrat kort',async()=>{
  io.guard.mockImplementation(async ({customerId})=>customerId==='earlier'?'denied':'none')
  expect(await render()).not.toContain('Avtal earlier')
  expect(io.contracts).not.toHaveBeenCalledWith('earlier',expect.anything())
  expect(io.guard).toHaveBeenCalledWith({companyId:'A',actorUserId:'agent',customerId:'earlier'})
})
it('visar inga källavtal vid upphävd koppling eller i annat bolag',async()=>{
  for (const id of ['B','21660']) expect(await render(id)).toBe('')
  io.ids.mockResolvedValue(['primary'])
  expect(await render()).toBe('')
  expect(io.contracts).not.toHaveBeenCalled()
  expect(io.documents).not.toHaveBeenCalled()
})
