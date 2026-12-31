import { expect, it, vi } from 'vitest'
import { updateInventoryCertificate, InventoryRun } from '../lib/ediel/certificates/inventoryStatus'

const address='synthetic@example.invalid'
const row={id:'own',status:'valid',metadata:{lookupEmail:address,routeId:'old'},updated_at:'2026-01-01'}
const payload={actor_id:'actor',ediel_id:'70101',environment:'production',purpose:'encryption',
  status:'valid' as const,fingerprint_sha256:'a'.repeat(64),metadata:{routeId:'new'}}
function fixture(changed=false) {
  const update=vi.fn().mockReturnThis(),eq=vi.fn().mockReturnThis(),is=vi.fn().mockReturnThis()
  const db={from:vi.fn().mockReturnThis(),update,eq,is,select:vi.fn().mockReturnThis(),
    maybeSingle:vi.fn().mockResolvedValue({data:changed?null:{id:row.id},error:null})}
  return {run:new InventoryRun(),db:db as unknown as Parameters<typeof updateInventoryCertificate>[0],eq,is,update}
}
it('preserves the original lookup and checks the exact Ediel id while refreshing inventory',async()=>{
  const {db,run,eq,update}=fixture()
  expect(await updateInventoryCertificate(db,run,row,payload)).toBe(true)
  expect(update).toHaveBeenCalledWith({...payload,metadata:{...payload.metadata,lookupEmail:address}})
  expect(eq).toHaveBeenCalledWith('ediel_id',payload.ediel_id)
  expect(eq).toHaveBeenCalledWith('metadata',JSON.stringify(row.metadata))
})
it('can record the exact lookup address in an inventory row lacking it',async()=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,{...row,metadata:{ownerEdielId:'70101'}},
    {...payload,metadata:{lookupEmail:address}})).toBe(true)
  expect(update).toHaveBeenCalledWith({...payload,metadata:{lookupEmail:address,ownerEdielId:'70101'}})
})
it.each([null,'different@example.invalid','',{}])('holds a contradictory new address %s',async lookupEmail=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,row,{...payload,metadata:{lookupEmail}})).toBe(false)
  expect(update).not.toHaveBeenCalled()
})
it.each(['revoked','invalid','suspended','validation_failed'])('keeps a local %s hold',async crlStatus=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,{...row,metadata:{crlStatus}},payload)).toBe(false)
  expect(update).not.toHaveBeenCalled()
})
it('does not reassign the certificate when its Ediel id changes concurrently',async()=>{
  const {db,run,eq}=fixture(true)
  expect(await updateInventoryCertificate(db,run,row,payload)).toBe(false)
  expect(eq).toHaveBeenCalledWith('ediel_id',payload.ediel_id)
})
it.each([{lookupMail:'other@example.invalid'},{ownerEdielId:'70102'},{owner_ediel_id:'70102'}])(
  'does not refresh an actor with contradictory aliases %j',async aliases=>{
    const {db,run,update}=fixture()
    expect(await updateInventoryCertificate(db,run,{...row,metadata:{...row.metadata,...aliases}},payload)).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })
