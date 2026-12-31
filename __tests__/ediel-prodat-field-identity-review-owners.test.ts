// r4456: GR.11, GR.12, GR.14, GR.21, GR.22, R5.22
import {expectOwnReferencePair} from './helpers/p16bHold'
import {expectGreyNote} from './helpers/greyNote'
import {it,expect,vi} from 'vitest'
import {resolveCanonicalRuntimeDecisionWithRegistry} from '@/lib/ediel/core/runtimeDecision'
import {buildAperakDraft} from '@/lib/ediel/ack'
import {renderProdatAperakDiagnosticRaw} from './helpers/prodatAperakDiagnosticRenderFixture'
import {raw,line,characteristic,type Parts} from '@/__tests__/fixtures/prodat-register'
import {head,own,source} from '@/__tests__/fixtures/prodat-identity'
// Exemplens ombud i UNB är registrerat för den juridiska avsändaren. Kravet prövas i ediel-prodat-sender-transport.test.ts.
vi.mock('@/lib/ediel/prodat/receivedSenderTransport',async original=>({...await original<typeof import('@/lib/ediel/prodat/receivedSenderTransport')>(),receivedSenderTransportIssues:async()=>[]}))
vi.mock('@/lib/ediel/rulebook/canonicalRulePackRegistry',()=>({resolveCanonicalRulePack:async()=>({profileKey:'synthetic',sourceHash:'evidence',messageProfileId:'profile',rulePackId:'pack'})}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:()=>{throw Error('UNEXPECTED_DB')}}}))
// r4456 R5.22, GR.11–GR.14: the invoicee fields are grey. They used to give 41/251 here.
it('observes source-owned missing invoicee child in qualified actual Z03',async()=>{
 for(const name of ['Invoicee','']){
 const body:Parts[]=[...head(),...own('1','735123456789012345','CASE-A')];body.splice(6,0,...characteristic('Z04','Z01'));body.push(['NAD','Z02',['54321','160','SVK'],'','','','','','','SE'],['NAD','IV',['IVID','','89'],'',name,'Street','City','','12345','SE'])
 const wire=raw(body,'Z03'),msg=source(wire,'Z03'),d=await resolveCanonicalRuntimeDecisionWithRegistry(msg),p=d.responsePlan.find(p=>p.family==='APERAK')
 const params={sourceMessage:msg,outcome:p?.outcome === 'negative' ? 'negative' as const : 'positive' as const,applicationErrors:p?.applicationErrors}
 expectOwnReferencePair([String(buildAperakDraft(params).rawPayload)])
 const diagnostic=renderProdatAperakDiagnosticRaw(params)
 expect(d.applicationDecision).toBe('accepted');expect(p?.applicationErrors).toBeUndefined();expect(diagnostic).toContain('ERC+100::260')
 if(!name)expectGreyNote(d.issues,'251')
 }
})
it('observes subtype owner metadata for error only in second physical LIN',async()=>{
 const body:Parts[]=[...head(),line('1','735123456789012345',undefined,'9'),...characteristic('Z13','E64'),...characteristic('Z04','Z04'),['RFF',['LI','A']],line('2','735123456789012352',undefined,'9'),...characteristic('Z13','E64'),['RFF',['LI','B']]]
 const wire=raw(body,'Z06'),d=await resolveCanonicalRuntimeDecisionWithRegistry(source(wire,'Z06'))
 expect(d.issues.find(i=>i.prodatDiagnostic?.kind==='field'&&i.prodatDiagnostic.fieldNumber==='217')?.prodatDiagnostic).toMatchObject({occurrence:{messageReference:'M',lineIndex:1,lineNumber:'2',objectId:'735123456789012352',lineItemReference:'B'}})
 const planError=d.responsePlan.flatMap(p=>p.applicationErrors??[]).find(e=>e.fieldCode==='217');
 expect(planError?.prodatFieldDiagnostic).toMatchObject({occurrence:{messageReference:'M',lineIndex:1,lineNumber:'2',objectId:'735123456789012352',identityAgency:'9',registerPosition:1,lineItemReference:'B'}});
 // The exact own second-object error does not authorize an unprocessed first
 // sibling. The actual full renderer refuses an incomplete BGM34 response.
 expect(()=>buildAperakDraft({sourceMessage:source(wire,'Z06'),outcome:'negative',applicationErrors:[planError!]})).toThrow('APERAK_PRODAT_OBJECT_OUTCOME_MISSING');
 expect(planError?.lineItemReference).toBe('B');expect(planError?.lineItemReference).not.toBe('A');
})

for(const [field,element,invalid] of [['250',2,['ID','','BAD']],['251',4,'N'.repeat(36)],['253',8,'1'.repeat(10)],['317',6,'C'.repeat(36)],['318',9,'se']] as const){
 it(`distinguishes supplied IV child ${field} absence from invalid content`,async()=>{
  for(const [value,kind] of [['','missing'],[invalid,'invalid']] as const){
   const party:Array<Parts[number]>=['NAD','IV',['IVID','','89'],'','Invoicee','Street','City','','12345','SE'];party[element]=value;
   const body:Parts[]=[...head(),...own('1','735123456789012345','CASE-A')];body.splice(6,0,...characteristic('Z04','Z01'));body.push(['NAD','Z02',['54321','160','SVK'],'','','','','','','SE'],party);
   const d=await resolveCanonicalRuntimeDecisionWithRegistry(source(raw(body,'Z03'),'Z03'));
   if(kind==='invalid'&&['251','253','317'].includes(field)){
    expect(d.syntaxDecision).toBe('rejected');
    expect(d.issues.some(i=>i.code==='UNSM_ELEMENT_LENGTH_INVALID')).toBe(true);
    expect(d.responsePlan).toEqual([expect.objectContaining({family:'CONTRL',outcome:'negative'})]);
    expect(d.responsePlan.some(p=>p.family==='APERAK')).toBe(false);
    continue;
   }
   expect(d.issues.some(i=>i.prodatDiagnostic?.kind==='field'&&i.prodatDiagnostic.fieldNumber===field&&i.prodatDiagnostic.errorKind===kind), JSON.stringify({field,kind,syntax:d.syntaxDecision,issues:d.issues,responsePlan:d.responsePlan})).toBe(true);
   // r4456 GR.11, GR.12, GR.14, GR.21, GR.22: noted, never 41/42.
   expectGreyNote(d.issues,field);
   expect(d.responsePlan.find(p=>p.family==='APERAK')).toMatchObject({outcome:'positive'});
  }
 });
}
