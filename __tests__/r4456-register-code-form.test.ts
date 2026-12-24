// r4456: NY.31
import React from 'react'
import { registerCodeReview, requireRegisterInvestigations } from '@/lib/ediel/prodat/registerCodes'
import { source } from './fixtures/prodat-identity'
import { characteristic, common, line, raw } from './fixtures/prodat-register'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielInboundCaseRow } from '@/lib/ediel/inboundCases'
import Panel from '@/components/admin/ediel/EdielInboundCasesPanel'
import { approveEdielInboundCaseAction } from '@/app/admin/ediel/actions.part-5'

const io = vi.hoisted(() => ({
  approve: vi.fn(), safe: vi.fn(), ack: vi.fn(), scoped: vi.fn(), company: vi.fn(),
}))
vi.mock('@/app/admin/ediel/actions', () => ({approveEdielInboundCaseAction: vi.fn(), rejectEdielInboundCaseAction: vi.fn()}))
vi.mock('next/cache', () => ({revalidatePath: vi.fn()}))
vi.mock('@/lib/admin/guards', () => ({requireAdminActionAccess: vi.fn(), requireCompanyScopedActionAccess: io.company}))
vi.mock('@/lib/ediel/inboundCases', () => ({
  getEdielInboundCaseById: async () => ({ company_id: 'A' }), approveEdielInboundCase: io.approve,
}))
vi.mock('@/lib/ediel/actionAccess', () => ({ requireEdielWriteActionAccess: async () => ({userId:'actor'}) }))
vi.mock('@/lib/ediel/safeApplyReview', () => ({ approveSafeMasterdataChanges: io.safe }))
vi.mock('@/lib/ediel/flows/receivedProdatStructuralAcks', () => ({ createReceivedProdatStructuralAcks: io.ack }))
vi.mock('@/app/admin/ediel/actions.part-1', () => ({
  formString: (v: unknown) => typeof v === 'string' ? v.trim() || null : null, revalidateEdiel: vi.fn(),
  requireScopedEdielMessageForAction: io.scoped, revalidateRelatedMessage: vi.fn(),
}))
for (const name of ['flows/shared', 'orchestrator', 'portalTestCustomer', 'prodat', 'testing/selftest',
  'utiltsEngine', 'services/heldDgiE66Reprocess', 'flows/utiltsDataRequest', 'core/kernel', 'db', 'utilts',
  'inbound/businessAckMessages', 'rulebook/utiltsAckPolicy']) vi.doMock('@/lib/ediel/' + name, () => ({}))
for (const name of ['masterdata/db', 'operations/db', 'tenant/governance', 'tenant/scope']) vi.doMock('@/lib/' + name, () => ({}))

const {approveEdielSafeApplyAction} = await import('@/app/admin/ediel/actions.part-4')
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('React', React)
  io.company.mockResolvedValue({userId:'actor'})
  io.scoped.mockResolvedValue({company_id:'A', id:'message'})
})

const known = {objectId:'Point A',identityAgency:'89',lineIndex:3,registerLineIndex:3,registerIndex:'1',
  code:'901',label:'Kvartsvärde',status:'known',choices:[]}
const unknown = {...known,registerLineIndex:6,registerIndex:'2',code:'00201',status:'unknown',label:'Okänd'}
const defaults = {
  transaction_type:null,customer_id:null,site_id:null,metering_point_id:null,match_confidence:null,
  parsed_customer:{},parsed_site:{},parsed_metering_point:{},parsed_contract:{},parsed_production:{},
  review_decision:null,reviewed_by:null,reviewed_at:null,applied_at:null,failure_reason:null,
  updated_at:'2026-09-17',created_by:null,updated_by:null,
}
function render(rows: unknown[], status:EdielInboundCaseRow['status']='pending_review', applied=false) {
  const item:EdielInboundCaseRow = {...defaults,id:'case',company_id:'A',status,ediel_message_id:'message',case_type:'Z06',message_family:'PRODAT',
    message_code:'Z06',created_at:'2026-09-17',proposed_action:{registerCodeReview:rows,structuralSourceReview:{
      objects:[3,7].map(lineIndex=>({lineIndex,applied:applied&&lineIndex===3,objectId:lineIndex===3?'Point A':'Point B',identityAgency:'89',applicationDecision:'accepted'})),
    }}}
  return renderToStaticMarkup(React.createElement(Panel,{cases:[item]}))
}
it('names known registers and leaves no investigation controls when no code needs one', () => {
  expect(render([])).not.toContain('fält 259')
  const s = render([known])
  expect(s).toContain('901')
  expect(s).toContain(known.label)
  expect(s).not.toContain('registerMeaning.')
})
it('identifies register two and keeps a separate partial decision possible', () => {
  const s=render([known,unknown])
  expect(s).toContain('Räkneverk 2')
  expect(s).toContain('nätföretaget')
  expect(s).toMatch(/<input[^>]*name="registerMeaning.00201"/)
  expect(s).not.toMatch(/<(?:input|textarea)[^>]*required/)
  expect(s.match(/name="objectLineIndex"/g)).toHaveLength(2)
  expect(render([unknown],'applied')).not.toContain('registerMeaning.')
  expect(render([unknown],'pending_review',true)).not.toContain('registerMeaning.')
})
it.each(['632','633'])('shows both meanings for %s without preselection or duplicate fields', code => {
  const row = {...unknown,code,status:'ambiguous',choices:['Första valet','Andra valet']}
  const s=render([row,{...row,objectId:'Point B',lineIndex:7,registerLineIndex:7}])
  expect(s).toContain('Svenska kraftnät')
  for(const choice of row.choices) expect(s).toContain(choice)
  expect(s.match(new RegExp('name="registerMeaning[.]'+code+'"','g'))).toHaveLength(1)
  expect(s).not.toMatch(/<option[^>]*selected[^>]*>(Första|Andra)/)
})

it('carries the exact selected meaning from the list to a source-based decision',async()=>{
  const rows=registerCodeReview(source(raw([line('1','A'),...common('A','Prov'),...characteristic('Z16','632',3)]),'Z04'))
  const s=render(rows.map(row=>({...row,lineIndex:3})))
  const meaning=rows[0].choices[1]
  expect(s).toContain(`<option value="${meaning}">${meaning}</option>`)
  const f=form()
  f.delete('registerMeaning.00201')
  f.set('registerMeaning.632',meaning)
  await approveEdielInboundCaseAction(f)
  expect(requireRegisterInvestigations(rows,io.approve.mock.calls[0][0])).toMatchObject([
    {code:'632',meaning,actorUserId:'actor',reason:'Utrett med nätföretaget'},
  ])
})
function form() {
  const f=new FormData()
  for (const [k,v] of Object.entries({caseId:'case',edielMessageId:'message',objectSelection:'1',structuralObjectSelection:'1',
    objectLineIndex:'3',actorUserId:'forged',companyId:'B',note:'  Utrett med nätföretaget  ','registerMeaning.00201':'  Lokal mätning  '})) f.set(k,v)
  return f
}
for (const [label,action,target] of [['case',approveEdielInboundCaseAction,io.approve],['message',approveEdielSafeApplyAction,io.safe]] as const) {
  it(label+' passes the exact code and selected scope under the authorized actor',async()=>{
    await action(form())
    expect(target).toHaveBeenCalledWith(expect.objectContaining({actorUserId:'actor',note:'Utrett med nätföretaget',
      registerMeanings:{'00201':'Lokal mätning'},...(label==='case'?{companyId:'A',structuralObjectLineIndices:[3]}:{objectLineIndices:[3]})}))
  })
  it(label+' rejects duplicate meanings before applying or acknowledging',async()=>{
    const f=form()
    f.append('registerMeaning.00201','Andra valet')
    await expect(action(f)).rejects.toThrow('PRODAT_REGISTER_INVESTIGATION_REQUIRED')
    expect(target).not.toHaveBeenCalled()
    expect(io.ack).not.toHaveBeenCalled()
  })
  it.each(['B','C'])(label+' keeps another company %s out',async company=>{
    const guard=label==='case'?io.company:io.scoped
    guard.mockRejectedValueOnce(new Error('Denied '+company))
    await expect(action(form())).rejects.toThrow('Denied '+company)
    expect(target).not.toHaveBeenCalled()
    expect(io.ack).not.toHaveBeenCalled()
  })
}
it('on a locked customer batch asks only about the remaining point',()=>{
  const decisions=['Point A','Point B'].map(meteringPointId=>({meteringPointId,identityAgency:'89',mode:'create_new_customer'}))
  const item:EdielInboundCaseRow={...defaults,id:'case',company_id:'A',status:'approved',ediel_message_id:'message',case_type:'Z04',
    message_family:'PRODAT',message_code:'Z04',created_at:'2026-09-17',proposed_action:{
      objects:decisions,registerCodeReview:[unknown,{...unknown,code:'999',objectId:'Point B',registerLineIndex:7}],
    },review_decision:{objectApplication:{decisions,receipts:[{key:JSON.stringify(['Point A','89'])}]}}}
  const s=renderToStaticMarkup(React.createElement(Panel,{cases:[item]}))
  expect(s).not.toContain('registerMeaning.00201')
  expect(s).toContain('registerMeaning.999')
})
