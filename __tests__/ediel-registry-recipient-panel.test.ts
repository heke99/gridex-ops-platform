import React, { Children, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import RecipientCheckPanel from '@/app/admin/ediel/certificate-trust/platform/RecipientCheckPanel'

// Synthetic server actions. Render the real panel and invoke its actual buttons.
const io=vi.hoisted(()=>({
  prepare:vi.fn(), step:vi.fn(), read:vi.fn(), cursor:0, state:[] as unknown[],
  cleanup:undefined as undefined|(()=>void),
}))
vi.mock('@/app/admin/ediel/certificate-trust/platform/recipient-actions',()=>({
  prepareRecipientStepsAction:io.prepare,runRecipientStepAction:io.step,readRecipientReceiptAction:io.read,
}))
vi.mock('react',async original=>({
  ...await original<typeof import('react')>(),
  useState(initial:unknown) {
    const index=io.cursor++
    if(!(index in io.state)) io.state[index]=initial
    return [io.state[index],(value:unknown)=>{
      io.state[index]=typeof value==='function'?value(io.state[index]):value
    }]
  },
  useRef(initial:unknown) {
    const index=io.cursor++
    if(!(index in io.state)) io.state[index]={current:initial}
    return io.state[index]
  },
  useEffect(effect:()=>()=>void) {
    io.cleanup??=effect()
  },
}))

const flags={approved:false,sendAuthorized:false}
const items=['70101','70102','70103'].map((id,i)=>({id,key:String(i+1).repeat(64)}))
const scope={companyId:'c1',adminId:'a1',planId:'p1'}
const prepared={...flags,...scope,status:'prepared',companyName:'Provbolaget <El>',items}
const result=(index:number,status='checked')=>({...flags,id:items[index].id,status})
const panel=()=>{io.cursor=0; return RecipientCheckPanel()}
const html=()=>renderToStaticMarkup(panel())
function click() {
  const button=Children.toArray(panel().props.children).flatMap(node=>
    isValidElement<{children:ReactNode}>(node)&&node.type===React.Fragment?Children.toArray(node.props.children):[node])
    .filter(node=>isValidElement(node)&&node.type==='button')
  if(button.length!==1||!isValidElement<{onClick:()=>Promise<void>}>(button[0])) throw Error('Expected exactly one button')
  return button[0].props.onClick
}
function delay(action:typeof io.step) {
  let resolve!: (value:unknown)=>void
  action.mockReturnValueOnce(new Promise(done=>{resolve=done}))
  return resolve
}
beforeEach(()=>{
  vi.resetAllMocks()
  io.state=[]
  io.cleanup=undefined
  vi.stubGlobal('React',React)
  vi.stubGlobal('window',new EventTarget())
  io.prepare.mockResolvedValue(prepared)
  io.step.mockRejectedValue(Error('unexpected step'))
  io.read.mockResolvedValue({...flags,status:'unavailable'})
})
afterEach(()=>{io.cleanup?.();vi.unstubAllGlobals()})

it('requires a separate start after explicit preparation and never exposes a selector',async()=>{
  expect(html()).toContain('Förbered certifikatkontroll')
  expect(html()).toContain('Aktivt bolag')
  expect(html()).not.toContain('Starta certifikatkontroll')
  expect(io.prepare).not.toHaveBeenCalled()
  const finish=delay(io.prepare)
  const prepare=click()
  const waiting=prepare()
  await prepare()
  expect(io.prepare).toHaveBeenCalledTimes(1)
  expect(html()).not.toContain('<button')
  finish(prepared)
  await waiting
  const screen=html()
  expect(screen).toContain('Provbolaget &lt;El&gt;')
  expect(screen).toContain('3 mottagare')
  expect(screen).toContain('Starta certifikatkontroll')
  expect(screen).toContain('skickar inga meddelanden')
  expect(screen).not.toMatch(/<form|<input|Godkänn/)
  for(const item of items) expect(screen).not.toContain(item.key)
  expect(io.step).not.toHaveBeenCalled()
})

it('consumes once, awaits each answer and continues after a confirmed hold',async()=>{
  await click()()
  const first=delay(io.step), second=delay(io.step)
  io.step.mockResolvedValueOnce(result(2))
  const start=click()
  const running=start()
  await start()
  expect(io.step.mock.calls).toEqual([[items[0]]])
  expect(html()).toContain('Kontrollerar mottagare 1 av 3')
  expect(html()).not.toContain('Starta')
  first(result(0))
  await Promise.resolve()
  expect(io.step.mock.calls).toEqual([[items[0]],[items[1]]])
  second(result(1,'held'))
  await running
  await start()
  expect(io.step.mock.calls).toEqual(items.map(item=>[item]))
  const screen=html()
  expect(screen).toContain('2 av 3 är klara och 1 behöver kontrolleras')
  expect(screen).toContain('Tidigare sparade mottagare visas inte i listan Klara')
  expect(screen).toContain('Nätägare klara för sändning')
  expect(screen).toMatch(/Behöver kontrolleras \(1\).*70102.*Klara \(2\).*70101.*70103/)
  expect(screen).not.toContain('<button')
  for(const item of items) {
    expect(screen).toContain(item.id)
    expect(screen).not.toContain(item.key)
  }
})

it.each([
  result(0,'receipt_unknown'),{...flags,status:'review_required'},
  result(1),{...result(0),approved:true},{...result(0),sendAuthorized:true},
  result(0,'unexpected'),null,new Error('private-error'),
])('continues with the rest, lists an uncertain answer and never repeats it by itself %#',async reply=>{
  await click()()
  if(reply instanceof Error) io.step.mockRejectedValueOnce(reply)
  else io.step.mockResolvedValueOnce(reply)
  io.step.mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
  const start=click()
  await start()
  await start()
  expect(io.step.mock.calls).toEqual(items.map(item=>[item]))
  // The receipt is read, but the check is not started again.
  expect(io.read.mock.calls).toEqual([['70101']])
  const screen=html()
  expect(screen).toMatch(/Behöver kontrolleras \(1\).*70101.*Vi fick inget säkert svar.*Klara \(2\)/)
  expect(screen).toContain('2 av 3 är klara och 1 behöver kontrolleras')
  expect(screen).not.toContain('private-error')
})

it('separates a certain nothing saved and a failed recheck from an unknown answer',async()=>{
  await click()()
  io.step.mockResolvedValueOnce(result(0,'not_recorded')).mockResolvedValueOnce(result(1,'recorded_unconfirmed')).mockResolvedValueOnce(result(2))
  await click()()
  const screen=html()
  expect(screen).toContain('Inget sparades. Kontrollen kunde inte genomföras.')
  expect(screen).toContain('Kopplingen sparades, men efterkontrollen misslyckades')
  expect(screen).not.toContain('inget säkert svar')
  expect(io.read).not.toHaveBeenCalled()
  // Only the one where nothing was saved can be tried again, without a receipt.
  expect(label()).toBe('Försök igen med 1 mottagare')
  io.step.mockReset().mockResolvedValueOnce(result(0))
  await click()()
  expect(io.step.mock.calls).toEqual([[items[0]]])
  expect(io.read).not.toHaveBeenCalled()
  expect(html()).toContain('2 av 3 är klara och 1 behöver kontrolleras')
})

const read=(ageMs:number|null,patch={})=>({...flags,...scope,status:'read',id:'70101',ageMs,...patch})
it('reads the receipt before an unknown answer can be tried again',async()=>{
  vi.useFakeTimers({now:1_800_000_000_000,toFake:['Date']})
  try {
    await click()()
    io.step.mockImplementationOnce(async()=>{vi.setSystemTime(Date.now()+10_000);throw Error('lost')})
      .mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
    // An older receipt belongs to an earlier check and does not answer this one.
    io.read.mockResolvedValue(read(3_600_000))
    await click()()
    expect(label()).toBe('Försök igen med 1 mottagare')
    io.step.mockReset()
    await click()()
    expect(html()).toContain('för tidigt att försöka igen')
    // 1 800 000 000 s is 09:00 in Stockholm. Seven minutes after the attempt started.
    expect(html()).toContain('igen från klockan 09:07')
    expect(io.step).not.toHaveBeenCalled()
    vi.setSystemTime(1_800_000_000_000+7*60_000-1)
    io.read.mockResolvedValue(read(null))
    await click()()
    expect(io.step).not.toHaveBeenCalled()
    vi.setSystemTime(1_800_000_000_000+7*60_000)
    for(const reply of [{...flags,status:'unavailable'},read(null,{id:'70102'})]) {
      io.read.mockResolvedValue(reply)
      await click()()
      expect(io.step).not.toHaveBeenCalled()
    }
    io.read.mockReset().mockResolvedValue(read(null))
    io.step.mockResolvedValueOnce(result(0))
    await click()()
    expect(io.read.mock.invocationCallOrder[0]).toBeLessThan(io.step.mock.invocationCallOrder[0])
    expect(io.step.mock.calls).toEqual([[items[0]]])
    expect(html()).toContain('3 av 3 är klara och 0 behöver kontrolleras')
  } finally { vi.useRealTimers() }
})
it.each([
  ['held','found'],['not_recorded','found'],['held','missing'],['held','unreadable'],
])('reads the receipt again before a %s answer to a second attempt: %s',async(status,receipt)=>{
  const start=1_800_000_000_000
  vi.useFakeTimers({now:start,toFake:['Date']})
  try {
    await click()()
    // Attempt A loses its answer. It is still running on the server.
    io.step.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
    let savedAt=0
    io.read.mockImplementation(async()=>receipt==='unreadable'&&Date.now()>start+440_000?{...flags,status:'unavailable'}
      :read(savedAt?Date.now()-savedAt:null))
    await click()()
    // After three minutes no second attempt can start, so A cannot save during it.
    vi.setSystemTime(start+180_000)
    io.step.mockReset()
    await click()()
    expect(io.step).not.toHaveBeenCalled()
    // Even if A saves while B runs, B's answer must not claim that nothing was saved.
    vi.setSystemTime(start+430_000)
    io.step.mockImplementationOnce(async()=>{
      vi.setSystemTime(start+445_000)
      if(receipt==='found') savedAt=start+440_000
      return result(0,status)
    })
    await click()()
    expect(io.step).toHaveBeenCalledTimes(1)
    const screen=html()
    if(receipt==='missing') expect(screen).toContain('Inget sparades')
    else expect(screen).not.toContain('Inget sparades')
    if(receipt==='found') expect(screen).toContain('3 av 3 är klara och 0 behöver kontrolleras')
    if(receipt==='unreadable') expect(screen).toContain('inget säkert svar')
  } finally { vi.useRealTimers() }
})
async function lost(start:number) {
  vi.useFakeTimers({now:start,toFake:['Date']})
  await click()()
  io.step.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
  io.read.mockResolvedValue(read(null))
  await click()()
  expect(io.step).toHaveBeenCalledTimes(3)
}
it('explains why a lost recipient that has left the published list is not tried again',async()=>{
  const start=1_800_000_000_000
  try {
    await lost(start)
    vi.setSystemTime(start+430_000)
    io.prepare.mockResolvedValue({...prepared,items:items.slice(1)})
    await click()()
    expect(io.step).toHaveBeenCalledTimes(3)
    const screen=html()
    expect(screen).toMatch(/70101.*finns inte längre i den publicerade listan och inget kvitto hittades/)
    expect(screen).toContain('Kontrollera mottagaren i nästa genomgång')
    expect(screen).not.toMatch(/<button|från klockan|för tidigt/)
  } finally { vi.useRealTimers() }
})
it.each(['companyId','adminId','planId'])('asks for a reload, not a wait, if %s changed when only lost answers remain',async field=>{
  const start=1_800_000_000_000
  try {
    await lost(start)
    vi.setSystemTime(start+60_000)
    io.read.mockResolvedValue(read(null,{[field]:'x2'}))
    await click()()
    const screen=html()
    expect(screen).toContain('Ladda om sidan')
    expect(screen).not.toMatch(/<button|från klockan|för tidigt/)
    expect(io.step).toHaveBeenCalledTimes(3)
  } finally { vi.useRealTimers() }
})
it('finds a receipt that attempt A saved after three minutes without starting attempt B',async()=>{
  const start=1_800_000_000_000
  vi.useFakeTimers({now:start,toFake:['Date']})
  try {
    await click()()
    io.step.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
    io.read.mockResolvedValue(read(null))
    await click()()
    vi.setSystemTime(start+200_000)
    io.read.mockResolvedValue(read(15_000))
    await click()()
    expect(io.step).toHaveBeenCalledTimes(3)
    expect(html()).toContain('3 av 3 är klara och 0 behöver kontrolleras')
  } finally { vi.useRealTimers() }
})
it('uses a found receipt instead of a new check',async()=>{
  await click()()
  io.step.mockRejectedValueOnce(Error('lost')).mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
  io.read.mockResolvedValue(read(0))
  await click()()
  expect(html()).toContain('Kvittot visar att kopplingen sparades')
  expect(html()).toContain('3 av 3 är klara och 0 behöver kontrolleras')
  expect(html()).not.toContain('<button')
  expect(io.step).toHaveBeenCalledTimes(3)
})
it('pauses after three failures in a row and notices a changed session before continuing',async()=>{
  const many=['70101','70102','70103','70104'].map((id,i)=>({id,key:String(i+1).repeat(64)}))
  io.prepare.mockResolvedValue({...prepared,items:many})
  await click()()
  io.step.mockImplementation(async item=>({...flags,status:'not_recorded',id:item.id}))
  await click()()
  expect(io.step).toHaveBeenCalledTimes(3)
  expect(html()).toContain('Tre mottagare i rad')
  expect(html()).toContain('0 av 4 är klara, 3 behöver kontrolleras och 1 är kvar.')
  io.prepare.mockResolvedValue({...prepared,companyId:'c2',items:many})
  await click()()
  expect(io.step).toHaveBeenCalledTimes(3)
  expect(html()).toContain('Kontrollen har stoppats')
})

it.each(['unmount','pagehide'])('will not continue a batch after %s',async event=>{
  await click()()
  const finish=delay(io.step)
  const running=click()()
  if(event==='pagehide') window.dispatchEvent(new Event('pagehide'))
  else io.cleanup?.()
  finish(result(0))
  await running
  expect(io.step).toHaveBeenCalledTimes(1)
})

it.each([
  {status:'unavailable'}, {items:[]}, {items:[items[0],items[0]]},
  {items:[items[0],{...items[1],key:items[0].key}]}, {items:[{...items[0],key:''}]},
  {companyName:' '}, {companyId:''}, {adminId:''}, {planId:''}, {approved:true}, {sendAuthorized:true},
])('offers no start for an unavailable, ambiguous or empty preparation %#',async patch=>{
  io.prepare.mockResolvedValue({...prepared,...patch})
  await click()()
  expect(html()).not.toContain('<button')
  expect(io.step).not.toHaveBeenCalled()
})

it('shows verified empty results separately and offers no start',async()=>{
  io.prepare.mockResolvedValue({...flags,status:'empty',companyName:'Provbolaget',companyId:'c1',adminId:'a1'})
  await click()()
  expect(html()).toContain('Inga nya mottagare kan kontrolleras')
  expect(html()).not.toMatch(/<button|kunde inte förberedas/)
  expect(io.step).not.toHaveBeenCalled()
})

const label=()=>/<button[^>]*>([^<]*)</.exec(html())?.[1]
function storage(saved?:unknown) {
  const values=new Map<string,string>()
  if(saved) values.set('gridex-certifikatkontroll',JSON.stringify(saved))
  Object.assign(window,{sessionStorage:{getItem:(k:string)=>values.get(k)??null,
    setItem:(k:string,v:string)=>{values.set(k,v)},removeItem:(k:string)=>{values.delete(k)}}})
  return values
}

it('pauses after the current recipient, shows progress and continues with what remains',async()=>{
  await click()()
  const finish=delay(io.step)
  const running=click()()
  expect(label()).toBe('Pausa')
  click()()
  expect(html()).toContain('Pausar när den här mottagaren är klar')
  finish(result(0))
  await running
  expect(io.step).toHaveBeenCalledTimes(1)
  expect(html()).toContain('1 av 3 är klara, 0 behöver kontrolleras och 2 är kvar.')
  expect(label()).toBe('Fortsätt')
  io.step.mockResolvedValueOnce(result(1)).mockResolvedValueOnce(result(2))
  const resume=click()
  await Promise.all([resume(),resume()])
  expect(io.step.mock.calls).toEqual(items.map(item=>[item]))
  expect(io.prepare).toHaveBeenCalledTimes(1)
  expect(html()).toContain('3 av 3 är klara och 0 behöver kontrolleras')
})

it('renews an old list for the same company, never adds a recipient and names those that are gone',async()=>{
  vi.useFakeTimers({now:1_800_000_000_000,toFake:['Date']})
  try {
    await click()()
    io.step.mockImplementationOnce(async()=>{vi.setSystemTime(Date.now()+8*60_000);return result(0)})
    const fresh={id:items[2].id,key:'9'.repeat(64)}
    io.prepare.mockResolvedValueOnce({...prepared,items:[fresh,{id:'70199',key:'8'.repeat(64)}]})
    io.step.mockResolvedValueOnce(result(2))
    await click()()
    expect(io.step.mock.calls).toEqual([[items[0]],[fresh]])
    expect(html()).toContain('Mottagaren finns inte kvar i listan')
    expect(html()).not.toContain('70199')
  } finally { vi.useRealTimers() }
})

it.each(['unavailable','companyId','adminId','planId'])('does not continue with an old list if the renewal gives %s',async kind=>{
  vi.useFakeTimers({now:1_800_000_000_000,toFake:['Date']})
  try {
    await click()()
    vi.setSystemTime(Date.now()+9*60_000)
    io.prepare.mockResolvedValueOnce(kind==='unavailable'?{...flags,status:'unavailable'}:{...prepared,[kind]:'x9'})
    await click()()
    expect(io.step).not.toHaveBeenCalled()
    if(kind==='unavailable') expect(label()).toBe('Fortsätt')
    else expect(html()).toMatch(/Kontrollen har stoppats(?!.*<button)/)
  } finally { vi.useRealTimers() }
})

it('continues after a reload, reads the receipt of a lost answer first and stores no selector',async()=>{
  const saved=storage()
  await click()()
  const finish=delay(io.step.mockResolvedValueOnce(result(0)))
  const running=click()()
  await Promise.resolve();await Promise.resolve();await Promise.resolve()
  window.dispatchEvent(new Event('pagehide'))
  finish(result(1))
  await running
  io.cleanup?.()
  // Same tab, new page. The answer for the second recipient arrived too late to show,
  // but was certain and is remembered.
  const kept=[...saved.values()].join()
  expect(kept).toContain('70101')
  expect(kept).not.toContain(items[0].key)
  expect(kept).not.toContain('70103')
  io.state=[]
  await click()()
  expect(html()).toContain('2 är redan sparade')
  io.step.mockReset().mockResolvedValueOnce(result(2))
  await click()()
  expect(io.step.mock.calls).toEqual([[items[2]]])
  expect(saved.size).toBe(0)
})
it('shows a lost answer after a reload without starting it, and trusts nothing from another scope',async()=>{
  const at=Date.now()-600_000
  const saved={scope,at:Date.now(),done:['70103'],unknown:{'70101':{first:at,last:at}}}
  storage(saved)
  await click()()
  expect(io.read.mock.calls).toEqual([['70101']])
  expect(html()).toMatch(/Behöver kontrolleras \(1\).*70101/)
  io.step.mockReset().mockResolvedValueOnce(result(1))
  await click()()
  expect(io.step.mock.calls).toEqual([[items[1]]])
  for(const patch of [{companyId:'c2'},{adminId:'a2'},{planId:'p0'}]) {
    storage({...saved,scope:{...scope,...patch}})
    io.state=[]
    await click()()
    expect(html()).not.toMatch(/redan sparade|Behöver kontrolleras/)
  }
})
