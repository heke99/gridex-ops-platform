// r4456: 10.2c
import {expect,it,vi} from 'vitest'
const cancel=vi.hoisted(()=>vi.fn())
vi.mock('@/app/admin/ediel/actions',()=>({cancelEdielMessageAction:cancel}))
import {cancelWithFeedback} from '@/app/admin/ediel/messages/[id]/cancelWithFeedback'

it('visar kort väntan vid låst utkorg utan att försöka igen själv',async()=>{
  const form=new FormData()
  form.set('edielMessageId','9b000000-0000-4000-8000-000000000001')
  cancel.mockRejectedValueOnce({code:'55P03',message:'private detail'})
  expect(await cancelWithFeedback('',form)).toMatch(/^Meddelandet är låst .*Vänta en stund.*GX-EDIEL-CANCEL-LOCK/)
  expect(cancel).toHaveBeenCalledExactlyOnceWith(form)
})
it('behåller den vanliga felhanteringen och rensar beskedet efter ett lyckat försök',async()=>{
  const failure={code:'42501'}
  cancel.mockRejectedValueOnce(failure).mockResolvedValueOnce(undefined)
  await expect(cancelWithFeedback('',new FormData())).rejects.toBe(failure)
  expect(await cancelWithFeedback('Försök igen om en stund.',new FormData())).toBe('')
})

// r4456: 3.13. Den riktiga åtgärden översätter felet och lägger databasens svar i cause.
it('visar väntan och beroendet även när åtgärden har översatt felet',async()=>{
  cancel.mockRejectedValueOnce(new Error('översatt',{cause:{code:'55P03',message:'private detail'}}))
    .mockRejectedValueOnce(new Error('översatt',{cause:{code:'23514',message:'production_contract_end_depends_on_start'}}))
  expect(await cancelWithFeedback('',new FormData())).toMatch(/^Meddelandet är låst .*Vänta en stund.*GX-EDIEL-CANCEL-LOCK/)
  expect(await cancelWithFeedback('',new FormData())).toMatch(/Avtalets slut har redan ett påbörjat meddelande/)
  const other=new Error('översatt',{cause:{code:'42501'}})
  cancel.mockRejectedValueOnce(other)
  await expect(cancelWithFeedback('',new FormData())).rejects.toBe(other)
})
