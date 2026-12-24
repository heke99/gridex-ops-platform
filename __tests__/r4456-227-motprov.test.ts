// r4456: R5.24, F11, NY.24
import { expect,it } from 'vitest'
import { prodatApplicationDiagnostic, prodatFieldDiagnostic } from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import { composeProdatAperakText } from '@/lib/ediel/prodat/prodatAperakText'
import { head,own } from './fixtures/prodat-identity'
import { input,raw,type Parts } from './fixtures/prodat-register'

function message(missing:string) {
 const parts:Parts[]=own('1','735123456789012345',missing==='209'||missing==='none'?'OWN':null)
   .filter(t=>missing!=='none'||t[0]!=='RFF'||(t[1] as string[])[0]!=='Z05')
   .map(row=>row[0]==='NAD'?['NAD','UD',['KUND-TEST','','89']]:row)
 if (missing==='209'||missing==='both') parts[0]=['LIN','1']
 return input(raw([...head(),...parts],'Z01'),'Z01')
}
for(const missing of ['209','226','both','none']){
 it('fältfel och eget 227, saknar '+missing,()=>{
   const row=message(missing)
   const result=composeProdatAperakText(prodatFieldDiagnostic(missing==='none'?'260':missing==='226'?'226':'209','missing',row,row.rawSegments,'R5.24',0))
   expect(result).toMatchObject({kind:'ready',fallback:missing==='none'?'not_needed':'included'})
 })
 it('F11, eget 227 vid 40/105, saknar '+missing,()=>{
   const row=message(missing)
   const diagnostic=prodatApplicationDiagnostic('105',row,row.rawSegments,'F11',0)
   expect(diagnostic).toMatchObject({kind:'application',ercCode:'40',applicationCode:'105',
     occurrence:{ownReferences:{customerId:{kind:'present',value:'KUND-TEST'}}}})
   const result=composeProdatAperakText(diagnostic)
   expect(result.kind).toBe('ready')
   expect(result.kind==='ready' && result.text.includes('KUND-TEST')).toBe(missing!=='none')
 })
}
