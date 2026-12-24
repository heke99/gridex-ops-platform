// r4456: PF.17
import { expect, it, vi } from 'vitest'
import { setupSelfBillingDocuments, id, value, agreement, vat, statement, issue } from './helpers/selfBillingDocuments'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
setupSelfBillingDocuments(['20270120400006_self_billing_corrections','20270120400007_self_billing_correction_target'])

type Card = { statements: Array<{id:string; correctionOf:string|null}> }
const card = (n:number) => value<Card>('select public.ediel_self_billing_card_v1($1,$2,$3)',[id(n),id(n+10),id(n+20)])

it('shows only a prior invoice of this seller and supply period as a correction target',async()=>{
  for (const n of [1,2,3]) {
    await agreement(n)
    await vat(n)
  }
  await issue(await statement())
  await vat(1,true)
  const updated=await statement()
  expect((await card(1)).statements).toEqual([expect.objectContaining({id:updated,correctionOf:'P-001-1'})])
  for(const n of [2,3]) {
    const fresh=await statement(n)
    expect((await card(n)).statements).toEqual([expect.objectContaining({id:fresh,correctionOf:null})])
  }
})
