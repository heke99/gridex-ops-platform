import { expect, it, vi } from 'vitest'
import { updateInventoryCertificate, InventoryRun } from '../lib/ediel/certificates/inventoryStatus'

const address='synthetic@example.invalid'
const row={id:'own',status:'valid',metadata:{lookupEmail:address,routeId:'old'},updated_at:'2026-01-01'}
const payload={actor_id:'actor',ediel_id:'70101',environment:'production',purpose:'encryption',
  status:'valid' as const,fingerprint_sha256:'a'.repeat(64),metadata:{routeId:'old'}}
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
it('preserves the prior route when a later observation omits routeId entirely',async()=>{
  const {db,run,update,eq}=fixture()
  expect(await updateInventoryCertificate(db,run,row,{...payload,metadata:{source:'directory_cache_sync'}})).toBe(true)
  expect(update).toHaveBeenCalledWith({...payload,metadata:{...row.metadata,source:'directory_cache_sync'}})
  expect(eq).toHaveBeenCalledWith('metadata',JSON.stringify(row.metadata))
})
it.each(['new',null,undefined,'',' old ',' ',false,0,{},[]])(
  'refuses a changed or cleared route %j even with the same fingerprint and address',async routeId=>{
    const {db,run,update}=fixture()
    const original=structuredClone(row)
    expect(await updateInventoryCertificate(db,run,row,{...payload,metadata:{routeId,lookupEmail:address}})).toBe(false)
    expect(run.identityHold(row.id)).toBe('route_conflict')
    expect(row).toEqual(original)
    expect(update).not.toHaveBeenCalled()
  })
it.each([{},{routeId:'new'}])('does not hold a row stored before without any route %j',async metadata=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,{...row,metadata:{lookupEmail:address,routeId:null}},{...payload,metadata})).toBe(true)
  expect(update).toHaveBeenCalledWith({...payload,metadata:{lookupEmail:address,routeId:null,...metadata}})
})
it.each([{route_id:'new'},{route_id:null},{route_id:undefined},{routeId:'old',route_id:'new'}])(
  'holds conflicting route aliases %j before attempting a write',async metadata=>{
    const {db,run,update}=fixture()
    expect(await updateInventoryCertificate(db,run,row,{...payload,metadata})).toBe(false)
    expect(run.identityHold(row.id)).toBe('route_conflict')
    expect(update).not.toHaveBeenCalled()
  })
it('retains the original row after an earlier conflicting observation in the same run',async()=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,row,{...payload,metadata:{routeId:'new'}})).toBe(false)
  const status=run.observe(payload,payload.fingerprint_sha256,'valid')
  expect(status).toBe('invalid')
  expect(await updateInventoryCertificate(db,run,row,{...payload,status})).toBe(false)
  expect(update).not.toHaveBeenCalled()
  const fresh=new InventoryRun()
  expect(await updateInventoryCertificate(db,fresh,row,payload)).toBe(true)
  expect(update).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledWith({...payload,metadata:row.metadata})
})
it.each([null,undefined,[],false,'not-an-object',new Date(0)])(
  'does not replace a malformed metadata object %j',async invalid=>{
    const {db,run,update}=fixture()
    const metadata=invalid as unknown as Record<string,unknown>
    expect(await updateInventoryCertificate(db,run,{...row,metadata},payload)).toBe(false)
    expect(await updateInventoryCertificate(db,new InventoryRun(),row,{...payload,metadata})).toBe(false)
    expect(update).not.toHaveBeenCalled()
  })
it.each([{ownerEdielId:null},{certificateId:undefined},{copiedFromEdielCertificateId:'other'},
  {lookupEmail:undefined},{lookupMail:null}])('cannot overwrite stable identity fields %j',async metadata=>{
  const {db,run,update}=fixture()
  const prior={...row,metadata:{...row.metadata,ownerEdielId:payload.ediel_id,certificateId:'leaf',
    copiedFromEdielCertificateId:'origin',lookupMail:address}}
  expect(await updateInventoryCertificate(db,run,prior,{...payload,metadata})).toBe(false)
  expect(run.identityHold(row.id)).toBe('metadata_conflict')
  expect(update).not.toHaveBeenCalled()
})
it('uses the original metadata for compare-and-set even when adding a route for the first time',async()=>{
  const {db,run,update,eq}=fixture(true)
  const prior={...row,metadata:{lookupEmail:address}}
  expect(await updateInventoryCertificate(db,run,prior,payload)).toBe(false)
  expect(eq).toHaveBeenCalledWith('metadata',JSON.stringify(prior.metadata))
  expect(update).toHaveBeenCalledWith({...payload,metadata:row.metadata})
})

it('does not persist a later invalid status after receiving malformed address metadata',async()=>{
  const {db,run,update}=fixture()
  const prior={...row,metadata:{routeId:'old'}}
  expect(await updateInventoryCertificate(db,run,prior,{...payload,metadata:{lookupEmail:{}}})).toBe(false)
  expect(run.identityHold(row.id)).toBe('metadata_conflict')
  const status=run.observe(payload,payload.fingerprint_sha256,'valid')
  expect(status).toBe('invalid')
  expect(await updateInventoryCertificate(db,run,prior,{...payload,status})).toBe(false)
  expect(update).not.toHaveBeenCalled()
})

it.each([
  ['vägen har ändrats',{routeId:'new'},'invalid'],['vägen har ändrats',{routeId:'new'},'expired'],
  ['ägaren skiljer sig',{ownerEdielId:'70102'},'invalid'],
] as const)('sparar en strängare status när %s men rör inte metadata (%j, %s)',async(_why,metadata,status)=>{
  const {db,run,update,eq}=fixture()
  // Den delade posten är återkallad, men raden pekar på en äldre väg.
  const reported=run.observe(payload,payload.fingerprint_sha256,status)
  expect(await updateInventoryCertificate(db,run,row,{...payload,status:reported,metadata})).toBe(false)
  expect(update).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledWith({status,updated_at:expect.any(String)})
  expect(eq).toHaveBeenCalledWith('metadata',JSON.stringify(row.metadata))
  expect(eq).toHaveBeenCalledWith('status','valid')
  expect(eq).toHaveBeenCalledWith('actor_id',payload.actor_id)
})
it('sparar återkallelsen också när vägkonflikten redan är känd i körningen',async()=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,row,{...payload,metadata:{routeId:'new'}})).toBe(false)
  expect(update).not.toHaveBeenCalled()
  const status=run.observe(payload,payload.fingerprint_sha256,'invalid')
  expect(await updateInventoryCertificate(db,run,row,{...payload,status})).toBe(false)
  expect(update).toHaveBeenCalledExactlyOnceWith({status:'invalid',updated_at:expect.any(String)})
})
it.each(['revoked','invalid','expired'])('mildrar aldrig en sparad %s vid vägkonflikt',async stored=>{
  const {db,run,update}=fixture()
  expect(await updateInventoryCertificate(db,run,{...row,status:stored},{...payload,metadata:{routeId:'new'}})).toBe(false)
  expect(update).not.toHaveBeenCalled()
})
