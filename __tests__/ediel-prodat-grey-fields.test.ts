// r4456: F03, GR.01, GR.02, GR.03, GR.04, GR.05, GR.06, GR.07, GR.08, GR.09, GR.10, GR.11, GR.12, GR.13, GR.14, GR.15, GR.16, GR.17, GR.18, GR.19, GR.20, GR.21, GR.22, R5.22
import {describe,expect,it} from 'vitest'
import {characteristic,line,qty,raw,type Parts} from './fixtures/prodat-register'
import {head,source,z10} from './fixtures/prodat-identity'
import {closureFixture} from './helpers/closureWireFixtures'
import {expectGreyNote} from './helpers/greyNote'
import {mixedZ04Parts} from './helpers/mixedZ04Fixture'
import {guideOrderedFixtureRaw} from './helpers/prodatGuideOrderedFixture'
import {buildAperakDraft} from '@/lib/ediel/ack'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {resolveCanonicalRuntimeDecision} from '@/lib/ediel/core/runtimeDecision'
import {PRODAT_GREY_FIELDS} from '@/lib/ediel/prodat/prodatGreyFields'
import {projectProdatDiagnostics} from '@/lib/ediel/prodat/prodatDiagnosticProjection'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {resolveCanonicalEdielPolicy} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {validateCanonicalPolicyFields} from '@/lib/ediel/rulebook/canonicalPolicyFieldValidator'

const POINT='735123456789012345'
/** Complete valid Z04L: one object with two registers and one with a single register. */
function z04():string {
  const parts=mixedZ04Parts()
  parts.splice(parts.findIndex(part=>part[0]==='LIN'&&part[1]==='2')+1,0,qty('20'))
  return guideOrderedFixtureRaw(parts,'Z04')
}
const decide=(wire:string,code='Z04')=>resolveCanonicalRuntimeDecision(source(wire,code))
const aperak=(decision:ReturnType<typeof decide>)=>decision.responsePlan.find(item=>item.family==='APERAK')
const rejectedFields=(decision:ReturnType<typeof decide>)=>(aperak(decision)?.applicationErrors??[]).map(error=>`${error.ercCode}/${error.fieldCode}`)
const noted=(decision:ReturnType<typeof decide>,field:string)=>decision.issues.filter(issue=>
  issue.prodatDiagnostic?.kind==='field'&&issue.prodatDiagnostic.fieldNumber===field)
/** Replaces one piece of the wire and keeps the UNT segment count correct. */
function replaced(wire:string,from:string,to:string):string {
  expect(wire).toContain(from)
  const next=wire.replace(from,to),segments=tokenizeEdifact(next).segments
  const count=segments.findIndex(row=>row.tag==='UNT')-segments.findIndex(row=>row.tag==='UNH')+1
  return next.replace(/UNT\+\d+\+/,`UNT+${count}+`)
}
const IT=`NAD+IT+${POINT}::9++Installation+Street+City++12345+SE'`
const withInvoicee=(party:string)=>replaced(z04(),IT,`${IT}${party}'`)
const withLine=(segment:string,before:string)=>replaced(z04(),before,`${segment}'${before}`)

describe('the exact grey field list',()=>{
  it('holds the 22 fields and nothing else',()=>{
    expect([...PRODAT_GREY_FIELDS].sort()).toEqual(['204','212','215','219','225','229','230','237','240','249','250','251','252','253',
      '258','301','303','308','315','316','317','318'])
  })
})

describe('an error in a grey field is an internal note, never a negative APERAK',()=>{
  it('starts from a source that is accepted without notes',()=>{
    const decision=decide(z04())
    expect(decision).toMatchObject({applicationDecision:'accepted'})
    expect(aperak(decision)).toMatchObject({outcome:'positive',erc:'100'})
    expect(decision.issues.filter(issue=>issue.severity==='error'||issue.prodatDiagnostic?.kind==='field')).toEqual([])
  })
  it.each([
    ['253',withInvoicee('NAD+IV+199001011234::SVK++Payer+Street+City++123 45+SE')],
    ['250',withInvoicee('NAD+IV+++Payer+Street+City++12345+SE')],
    ['251',withInvoicee('NAD+IV+199001011234::SVK+++Street+City++12345+SE')],
    ['252',withInvoicee('NAD+IV+199001011234::SVK++Payer+Street:B:C:D+City++12345+SE')],
    ['317',withInvoicee('NAD+IV+199001011234::SVK++Payer+Street+++12345+SE')],
    ['318',withInvoicee('NAD+IV+199001011234::SVK++Payer+Street+City++12345')],
    ['204',replaced(z04(),"BGM+Z04+D+9+AB'","BGM+Z04+D+7+AB'")],
    ['229',replaced(z04(),'++A+Street+City++','++A+Street:B:C:D+City++')],
    ['316',replaced(z04(),"++A+Street+City++12345+SE'","++A+Street+City++12345'")],
    ['237',replaced(z04(),"++Installation+Street+City++12345+SE'","++Installation+Street+City++12345+se'")],
    ['212',withLine('DTM+51:202613450000:203',"DTM+354:15:806'")],
    ['249',withLine('DTM+329:19901340:102',"DTM+354:15:806'")],
  ])('field %s',(field,wire)=>{
    const decision=decide(wire)
    expect(rejectedFields(decision)).toEqual([])
    expect(decision).toMatchObject({syntaxDecision:'accepted',applicationDecision:'accepted'})
    expect(aperak(decision)).toMatchObject({outcome:'positive',erc:'100'})
    const notes=noted(decision,field)
    expect(notes.length).toBeGreaterThan(0)
    expect(notes.every(note=>note.severity==='warning')).toBe(true)
    // The objects are judged exactly as in the same message without the wrong grey field.
    const correct=decide(z04())
    expect(decision.prodatApplicationValidation?.headerDecision).toBe(correct.prodatApplicationValidation?.headerDecision)
    expect(decision.prodatApplicationValidation?.objects.map(object=>object.applicationDecision))
      .toEqual(correct.prodatApplicationValidation?.objects.map(object=>object.applicationDecision))
    expect(decision.prodatRegisterValidation?.objects.map(object=>object.disposition))
      .toEqual(correct.prodatRegisterValidation?.objects.map(object=>object.disposition))
    expect(buildAperakDraft({sourceMessage:source(wire,'Z04'),outcome:'positive'}).rawPayload).toContain('ERC+100::260')
  })
  it('notes several invoicee groups for the same object',()=>{
    const party='NAD+IV+199001011234::SVK++Payer+Street+City++12345+SE'
    const decision=decide(withInvoicee(`${party}'${party}`))
    expect(decision).toMatchObject({applicationDecision:'accepted'})
    expect(aperak(decision)).toMatchObject({outcome:'positive'})
    expect(decision.issues.filter(issue=>issue.code==='PRODAT_INVOICEE_CARDINALITY_INVALID').map(issue=>issue.severity)).toEqual(['warning'])
  })
  it.each([
    ['225',"RFF+Z02:OLD'",''],
    ['225',"RFF+Z02:OLD'","RFF+Z02:OLD:X'"],
  ])('Z10 field %s (%#)',(field,from,to)=>{
    const baseline=decide(guideOrderedFixtureRaw(z10(),'Z10'),'Z10')
    const decision=decide(replaced(guideOrderedFixtureRaw(z10(),'Z10'),from,to),'Z10')
    expect(rejectedFields(decision).filter(error=>error.endsWith(`/${field}`))).toEqual([])
    expect(rejectedFields(decision)).toEqual(rejectedFields(baseline))
    expect(decision.applicationDecision).toBe(baseline.applicationDecision)
  })
})

describe('a grey field that was sent but cannot be read is noted',()=>{
  const z10Wire=()=>guideOrderedFixtureRaw(z10(),'Z10')
  const z05Wire=()=>closureFixture({minute:'202610150000',count:1,li:'END'}).wire
  const before=(wire:string,segments:string,anchor:string)=>replaced(wire,anchor,`${segments}${anchor}`)
  const OFFSET="DTM+ZZZ:1:805'",REASON='CCI++Z13',CASE='RFF+LI:',FREQUENCY="DTM+354:15:806'"
  it.each([
    ['215','Z10',()=>before(z10Wire(),"CCI++Z03'CAV+1'",REASON)],
    ['219','Z10',()=>before(z10Wire(),"CCI++Z06'CAV+5'",REASON)],
    ['225','Z10',()=>replaced(z10Wire(),"RFF+Z02:OLD'",'')],
    ['225','Z10',()=>replaced(z10Wire(),"RFF+Z02:OLD'","RFF+Z02'")],
    ['229','Z04',()=>replaced(z04(),'++A+Street+City++','++A+Street:Line 2:C:D+City++')],
    ['301','Z04',()=>replaced(z04(),OFFSET,`${OFFSET}FTX+AAI'`)],
    ['301','Z04',()=>replaced(z04(),OFFSET,`${OFFSET}FTX+ZZZ+++TEXT'`)],
    ['301','Z10',()=>replaced(z10Wire(),OFFSET,`${OFFSET}FTX+AAI+++ONE'FTX+AAI+++TWO'`)],
    ['301','Z05',()=>replaced(z05Wire(),OFFSET,`${OFFSET}FTX+AAI'`)],
    ['303','Z04',()=>replaced(z04(),FREQUENCY,`${FREQUENCY}FTX+ACB'`)],
    ['303','Z10',()=>replaced(z10Wire(),FREQUENCY,`${FREQUENCY}FTX+ACB+++ONE'FTX+ACB+++TWO'`)],
    ['308','Z05',()=>before(z05Wire(),"RFF+VC'",CASE)],
  ] as const)('field %s in %s (case %#): one note, and the same answer as without it',(field,code,build)=>{
    const correct=decide(code==='Z04'?z04():code==='Z05'?z05Wire():z10Wire(),code),decision=decide(build(),code)
    expect(noted(correct,field)).toEqual([])
    expect(correct).toMatchObject({syntaxDecision:'accepted',applicationDecision:'accepted'})
    expect(decision).toMatchObject({syntaxDecision:'accepted',applicationDecision:'accepted'})
    expectGreyNote(decision.issues,field)
    expect(aperak(decision)).toEqual(aperak(correct))
    expect(decision.prodatApplicationValidation?.objects.map(object=>object.applicationDecision))
      .toEqual(correct.prodatApplicationValidation?.objects.map(object=>object.applicationDecision))
  })
  it('makes no note for the same fields when they are correct',()=>{
    const wires=[['Z10',before(before(z10Wire(),"CCI++Z03'CAV+:::1'",REASON),"CCI++Z06'CAV+:::5'",REASON)],
      ['Z05',before(z05Wire(),"RFF+VC:CONTRACT'",CASE)],
      ['Z04',replaced(replaced(z04(),OFFSET,`${OFFSET}FTX+AAI+++TEXT'`),FREQUENCY,`${FREQUENCY}FTX+ACB+++TEXT'`)]] as const
    for(const [code,wire] of wires)expect(decide(wire,code).issues.filter(issue=>issue.prodatDiagnostic?.kind==='field')).toEqual([])
  })
  it('notes field 315 in Z03, the only message that uses it',()=>{
    const validate=(own:string)=>{
      const wire=before(guideOrderedFixtureRaw([...head(),line('1',POINT,undefined,'9'),...characteristic('Z13','Z22'),['RFF',['LI','OWN']]],'Z03'),own,'NAD+DO+')
      const policy=resolveCanonicalEdielPolicy({family:'PRODAT',messageCode:'Z03',subtypeOrReasonCode:'L',direction:'inbound',referenceDate:'2026-09-17',mode:'parse',applicationReference:'23-DDQ-PRODAT'})
      const tokens=tokenizeEdifact(wire)
      return validateCanonicalPolicyFields({policy,rawPayload:wire,rawSegments:tokens.segments.map(row=>row.raw),una:tokens.una})
    }
    expect(validate("RFF+XA:5560360793'").filter(issue=>issue.prodatDiagnostic?.kind==='field'&&issue.prodatDiagnostic.fieldNumber==='315')).toEqual([])
    expectGreyNote(validate("RFF+XA'"),'315')
  })
  it.each(["RFF+Z06'","RFF+Z06:A'RFF+Z06:B'"])('field 240 is not used in our messages; %s changes nothing',segments=>{
    const decision=decide(before(z10Wire(),segments,CASE),'Z10'),correct=decide(z10Wire(),'Z10')
    expect(decision).toMatchObject({syntaxDecision:'accepted',applicationDecision:'accepted'})
    expect(aperak(decision)).toEqual(aperak(correct))
  })
})

describe('field 258, the register number inside one object (GR.15)',()=>{
  const registers=(first:string,second:string)=>replaced(replaced(z04(),`LIN+1++${POINT}:::9+1:1'`,`LIN+1++${POINT}:::9${first}'`),
    `LIN+2++${POINT}:::9+1:2'`,`LIN+2++${POINT}:::9${second}'`)
  it.each([
    ['skips a number','+1:1','+1:3'],
    ['is reversed','+1:2','+1:1'],
    ['is repeated','+1:1','+1:1'],
    ['starts at two','+1:2','+1:3'],
    ['is absent on the second register','+1:1',''],
    ['is absent on both registers','',''],
    ['has no value','+1:1','+1:'],
    ['is not a number','+1:1','+1:X'],
    ['has another indicator','+1:1','+2:2'],
  ])('is noted when it %s and does not turn the second register into its own object',(_name,first,second)=>{
    const wire=registers(first,second),decision=decide(wire)
    expect(rejectedFields(decision)).toEqual([])
    expect(decision).toMatchObject({syntaxDecision:'accepted',applicationDecision:'accepted'})
    expect(aperak(decision)).toMatchObject({outcome:'positive',erc:'100'})
    expect(noted(decision,'258').length).toBeGreaterThan(0)
    expect(decision.issues.every(issue=>issue.severity!=='error')).toBe(true)
    const correct=decide(z04()).prodatApplicationValidation?.objects.map(object=>object.applicationDecision)
    expect(decision.prodatApplicationValidation?.objects.map(object=>object.applicationDecision)).toEqual(correct)
    expect(decision.prodatApplicationValidation?.objects.map(object=>[object.objectId,object.registers.length])).toEqual([[POINT,2],['735123456789012352',1]])
    const reply=tokenizeEdifact(buildAperakDraft({sourceMessage:source(wire,'Z04'),outcome:'positive'}).rawPayload!)
    expect(reply.segments.filter(row=>row.tag==='RFF'&&segmentComposite(row,1,reply.una)[0]==='LI').map(row=>segmentComposite(row,1,reply.una)[1]))
      .toEqual([`CASE-${POINT}`,'CASE-735123456789012352'])
  })
  it('is noted when a single register carries it',()=>{
    const decision=decide(replaced(z04(),"LIN+3++735123456789012352:::9'","LIN+3++735123456789012352:::9+1:1'"))
    expect(rejectedFields(decision)).toEqual([])
    expect(decision.applicationDecision).toBe('accepted')
    expect(noted(decision,'258').map(note=>note.severity)).toEqual(expect.arrayContaining(['warning']))
  })
  it('still rejects the second register for its own missing annual consumption',()=>{
    const decision=decide(replaced(registers('+1:1','+1:3'),"QTY+31:20:KWH'",''))
    expect(rejectedFields(decision)).toEqual(['41/213'])
  })
  it('still needs an explicit object identity on every register',()=>{
    const decision=decide(replaced(z04(),`LIN+2++${POINT}:::9+1:2'`,"LIN+2+++1:2'"))
    expect(rejectedFields(decision).filter(error=>error.endsWith('/209')).length).toBeGreaterThan(0)
    expect(decision.applicationDecision).toBe('rejected')
  })
  it('is not used outside Z04, Z06 and Z10: a repeated object there is held for review without an invented code',()=>{
    const object=(sequence:string)=>[line(sequence,POINT,undefined,'9'),['DTM',['93','202610010000','203']] as Parts,...characteristic('Z13','Z22'),
      ['RFF',['Z05','NET']] as Parts,['RFF',['LI',`LINE-${sequence}`]] as Parts,['NAD','UD',['CUSTOMER','','89']] as Parts]
    const decision=decide(guideOrderedFixtureRaw([...head(),...object('1'),...object('2')],'Z05'),'Z05')
    expect(rejectedFields(decision).filter(error=>error.endsWith('/258'))).toEqual([])
    expect(aperak(decision)?.outcome).not.toBe('positive')
  })
})

describe('other fields keep their rejection',()=>{
  it.each([
    ['209','41/209',replaced(z04(),"LIN+3++735123456789012352:::9'","LIN+3'")],
    ['209','42/209',replaced(z04(),"LIN+3++735123456789012352:::9'","LIN+3++735123456789012352:::77'")],
    ['227','42/227',replaced(z04(),'CUSTOMER-735123456789012352::89','CUSTOMER-735123456789012352::77')],
    ['313','42/313',replaced(z04(),"BGM+Z04+D+9+AB'","BGM+Z04+D+9+XX'")],
    ['213','41/213',replaced(z04(),"QTY+31:20:KWH'",'')],
  ])('field %s still gives %s',(_field,error,wire)=>{
    const decision=decide(wire)
    expect(rejectedFields(decision)).toContain(error)
    expect(decision.applicationDecision).toBe('rejected')
    expect(aperak(decision)).toMatchObject({outcome:'negative'})
  })
  it('rejects only the real field when a grey field is wrong in the same message',()=>{
    const wire=replaced(replaced(withInvoicee('NAD+IV+199001011234::SVK++Payer+Street+City++123 45+SE'),"QTY+31:20:KWH'",''),
      "BGM+Z04+D+9+AB'","BGM+Z04+D+7+AB'")
    const decision=decide(wire)
    expect(rejectedFields(decision)).toEqual(['41/213'])
    expect(noted(decision,'253').map(note=>note.severity)).toEqual(expect.arrayContaining(['warning']))
    expect(noted(decision,'204').map(note=>note.severity)).toEqual(expect.arrayContaining(['warning']))
  })
  it.each(['AB','NA'])('accepts field 313 with %s',(value)=>{
    expect(decide(replaced(z04(),"+9+AB'",`+9+${value}'`))).toMatchObject({applicationDecision:'accepted'})
  })
})

// Every inbound code and subtype that can be selected without a held activation.
const variants=['Z01L','Z01LK','Z02L','Z02LK','Z03C','Z03L','Z03LK','Z03H','Z04C','Z04L','Z04LK','Z04A','Z04D','Z04H','Z05C','Z05L','Z05LK','Z05H',
  'Z06E','Z06F','Z06G','Z08H','Z08LK','Z09E','Z09B','Z09D','Z09F','Z09G','Z10M','Z13V','Z13VH','Z14V','Z14VH','Z14N','Z15C','Z15V','Z15VH','Z18V']
const reasons:Record<string,string>={L:'Z22',LK:'Z23',C:'Z24',H:'Z25',A:'Z26',D:'Z70',B:'Z27',E:'E34',F:'E64',G:'E32',M:'E58',N:'Z96',V:'S17',VH:'S18'}
const permission=(code:string)=>['Z13','Z14','Z15','Z18'].includes(code)
const broken:Record<string,Parts[]>={
  212:[['DTM',['51','202613450000','203']]],249:[['DTM',['329','19901340','102']]],303:[['FTX','ACB','','','TEXT'],['FTX','ACB','','','TEXT']],
  215:[['CCI','','Z03'],['CAV',['x'.repeat(36),'','','x'.repeat(36)]]],219:[['CCI','','Z06'],['CAV',['','','','XYZ']]],
  225:[['RFF',['Z02','x'.repeat(36)]],['RFF',['Z02','']]],240:[['RFF',['Z06','x'.repeat(36)]]],230:[['RFF',['Z06','']]],308:[['RFF',['VC','x'.repeat(36)]]],
  229:[['NAD','UD',['CUSTOMER','','89'],'','Name',['x'.repeat(36),'y'],'City','','12345','SE']],
  316:[['NAD','UD',['CUSTOMER','','89'],'','Name','Street','City','','12345','SWED']],
  237:[['NAD','IT',[POINT,'','9'],'','Name','Street','City','','12345','SWED']],
  250:[['NAD','IV','','','Name','Street','City','','12345','SE']],
  251:[['NAD','IV',['PAYER','','89'],'','','Street','City','','12345','SE']],
  252:[['NAD','IV',['PAYER','','89'],'','Name',['x'.repeat(36),'','y'],'City','','12345','SE']],
  253:[['NAD','IV',['PAYER','','89'],'','Name','Street','City','','123 45','SE']],
  317:[['NAD','IV',['PAYER','','89'],'','Name','Street','x'.repeat(36),'','12345','SE']],
  318:[['NAD','IV',['PAYER','','89'],'','Name','Street','City','','12345','SWED']],
}
describe.each(['2026-09-17','2027-04-15'])('all messages dated %s',referenceDate=>{
  const newer=referenceDate.startsWith('2027')
  const build=(code:string,subtype:string,own:readonly Parts[],header:readonly Parts[]=[],func='9',subline?:string)=>{
    const body:Parts[]=[...header,...head(),line('1',POINT,subline,'9'),...characteristic('Z13',reasons[subtype]),['RFF',['LI','OWN']],...own]
    return raw(body,code).replace(`BGM+${code}+D+9+`,`BGM+${code}+D+${func}+`).replace('23-DDQ-PRODAT',`23-${permission(code)?'DGI':'DDQ'}-PRODAT`)
      .replace('E2SE6A',newer?'E2SE7A':'E2SE6A').replaceAll('20260917',referenceDate.replaceAll('-','')).replace('260917:',newer?'270415:':'260917:')
  }
  const findings=(code:string,subtype:string,wire:string)=>{
    const policy=resolveCanonicalEdielPolicy({family:'PRODAT',messageCode:code,subtypeOrReasonCode:subtype,direction:'inbound',referenceDate,mode:'parse',
      bilateralCapabilityVerified:true,applicationReference:`23-${permission(code)?'DGI':'DDQ'}-PRODAT`})
    const tokens=tokenizeEdifact(wire)
    const issues=validateCanonicalPolicyFields({policy,rawPayload:wire,rawSegments:tokens.segments.map(row=>row.raw),una:tokens.una})
    const projected=projectProdatDiagnostics(issues)
    return {fields:projected.applicationErrors.map(error=>`${error.ercCode}/${error.fieldCode}`),
      review:projected.disposition.reasons.map(reason=>reason.code)}
  }
  it.each(variants)('%s never names a grey field in a rejection',variant=>{
    const code=variant.slice(0,3),subtype=variant.slice(3)
    const baseline=findings(code,subtype,build(code,subtype,[]))
    const check=(field:string,wire:string)=>{
      const actual=findings(code,subtype,wire)
      expect(actual.fields.filter(error=>PRODAT_GREY_FIELDS.has(error.slice(3))),`${variant}/${field}`).toEqual([])
      // A supplied but broken grey field adds neither a rejection nor a review hold.
      expect(actual.fields.filter(error=>!baseline.fields.includes(error)),`${variant}/${field}`).toEqual([])
      expect(actual.review.filter(reason=>!baseline.review.includes(reason)),`${variant}/${field}`).toEqual([])
    }
    expect(baseline.fields.filter(error=>PRODAT_GREY_FIELDS.has(error.slice(3)))).toEqual([])
    for(const [field,own] of Object.entries(broken)){
      const party=own[0][0]==='NAD'
      // One UD/IT per object: these replace nothing in the bare baseline and only add the party itself.
      if(party&&own[0][1]!=='IV')continue
      check(field,build(code,subtype,own))
    }
    for(const field of ['229','316','237']){
      const actual=findings(code,subtype,build(code,subtype,broken[field]))
      expect(actual.fields.filter(error=>PRODAT_GREY_FIELDS.has(error.slice(3))),`${variant}/${field}`).toEqual([])
    }
    check('204',build(code,subtype,[],[],'7'))
    check('301',build(code,subtype,[],[['FTX','AAI','','','TEXT'],['FTX','AAI','','','TEXT']]))
    check('315',build(code,subtype,[],[['RFF',['XA','x'.repeat(36)]]]))
    check('258',build(code,subtype,[],[],'9','7'))
  })
})

describe('sending is unchanged',()=>{
  const outbound=(wire:string)=>{
    const policy=resolveCanonicalEdielPolicy({family:'PRODAT',messageCode:'Z04',subtypeOrReasonCode:'L',direction:'outbound',referenceDate:'2026-09-17',
      mode:'catalog_evidence',applicationReference:'23-DDQ-PRODAT'})
    const tokens=tokenizeEdifact(wire)
    return validateCanonicalPolicyFields({policy,rawPayload:wire,rawSegments:tokens.segments.map(row=>row.raw),una:tokens.una})
      .filter(issue=>issue.blocking&&issue.prodatDiagnostic?.kind==='field').map(issue=>(issue.prodatDiagnostic as {fieldNumber:string}).fieldNumber)
  }
  it.each([
    ['258',replaced(z04(),`LIN+2++${POINT}:::9+1:2'`,`LIN+2++${POINT}:::9+1:3'`)],
    ['258',replaced(z04(),"LIN+3++735123456789012352:::9'","LIN+3++735123456789012352:::9+1:1'")],
    ['253',withInvoicee('NAD+IV+199001011234::SVK++Payer+Street+City++123 45+SE')],
    ['204',replaced(z04(),"BGM+Z04+D+9+AB'","BGM+Z04+D+7+AB'")],
    ['316',replaced(z04(),"++A+Street+City++12345+SE'","++A+Street+City++12345'")],
  ])('field %s still blocks an outbound message (%#)',(field,wire)=>{
    expect(outbound(z04())).not.toContain(field)
    expect(outbound(wire)).toContain(field)
  })
  it('keeps reporting the register number to the sender while the chain stays readable',()=>{
    const tokens=tokenizeEdifact(replaced(z04(),`LIN+2++${POINT}:::9+1:2'`,`LIN+2++${POINT}:::9+1:3'`))
    const grouped=prodatRegisterGroups(tokens.segments,tokens.una)
    expect(grouped.problems.map(problem=>[problem.fieldNumber,problem.lineIndex])).toEqual([['258',1]])
    expect(grouped.groups.map(group=>[group.validRegisterChain,group.firstLineIndex])).toEqual([[true,0],[true,0],[true,2]])
  })
})
