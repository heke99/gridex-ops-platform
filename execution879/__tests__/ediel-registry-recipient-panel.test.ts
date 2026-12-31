import React, { Children, isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import RecipientCheckPanel from '@/app/admin/ediel/certificate-trust/platform/RecipientCheckPanel'

// Synthetic server actions. Render the real panel and invoke its actual buttons.
const io=vi.hoisted(()=>({
  prepare:vi.fn(), step:vi.fn(), cursor:0, state:[] as unknown[],
  cleanup:undefined as undefined|(()=>void),
}))
vi.mock('@/app/admin/ediel/certificate-trust/platform/recipient-actions',()=>({
  prepareRecipientStepsAction:io.prepare,runRecipientStepAction:io.step,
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
const prepared={...flags,status:'prepared',companyName:'Provbolaget <El>',items}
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
})
afterEach(()=>{io.cleanup?.();vi.unstubAllGlobals()})

it('requires a separate start after explicit preparation and never exposes a selector',async()=>{
  expect(html()).toContain('Förbered certifikatkontroll')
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
  expect(io.step.mock.calls).toEqual([[items[0].key]])
  expect(html()).not.toContain('<button')
  first(result(0))
  await Promise.resolve()
  expect(io.step.mock.calls).toEqual([[items[0].key],[items[1].key]])
  second(result(1,'held'))
  await running
  await start()
  expect(io.step.mock.calls).toEqual(items.map(item=>[item.key]))
  const screen=html()
  expect(screen).toContain('2 kopplingar verifierades')
  expect(screen).toContain('1 behöver granskas')
  expect(screen).not.toContain('<button')
  for(const item of items) {
    expect(screen).toContain(item.id)
    expect(screen).not.toContain(item.key)
  }
})

it.each([
  result(0,'receipt_unknown'),result(0,'recorded_unconfirmed'),{...flags,status:'review_required'},
  result(1),{...result(0),approved:true},{...result(0),sendAuthorized:true},
  result(0,'unexpected'),null,new Error('private-error'),
])('stops without retry on uncertain, mismatched or expired session result %#',async reply=>{
  await click()()
  if(reply instanceof Error) io.step.mockRejectedValueOnce(reply)
  else io.step.mockResolvedValueOnce(reply)
  const start=click()
  await start()
  await start()
  expect(io.step.mock.calls).toEqual([[items[0].key]])
  const screen=html()
  expect(screen).toContain('Kontrollen har stoppats')
  expect(screen).toContain('historiken')
  expect(screen).not.toMatch(/private-error|70102|70103|<button|verifierades/)
  if(reply && 'status' in reply && reply.status==='recorded_unconfirmed') {
    expect(screen).toContain('Kopplingen sparades, men efterkontrollen misslyckades')
  } else expect(screen).toContain('Utfallet kunde inte bekräftas')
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
  {companyName:' '}, {approved:true}, {sendAuthorized:true},
])('offers no start for an unavailable, ambiguous or empty preparation %#',async patch=>{
  io.prepare.mockResolvedValue({...prepared,...patch})
  await click()()
  expect(html()).not.toContain('<button')
  expect(io.step).not.toHaveBeenCalled()
})

it('shows verified empty results separately and offers no start',async()=>{
  io.prepare.mockResolvedValue({...flags,status:'empty',companyName:'Provbolaget'})
  await click()()
  expect(html()).toContain('Inga nya mottagare kan kontrolleras')
  expect(html()).not.toMatch(/<button|kunde inte förberedas/)
  expect(io.step).not.toHaveBeenCalled()
})
