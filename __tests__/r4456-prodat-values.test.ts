// r4456: NY.23, NY.24, NY.14, SV.01, R5.24
import { it,expect } from 'vitest'
import { reviewProdatValues } from '@/lib/ediel/prodat/outboundValueReview'

const body=(code:string,data:string,market='23-DDQ-PRODAT')=>
 "UNB+UNOC:3+40001+54321+270101:1200+9++"+market+"'UNH+1+PRODAT:D:97A:UN'BGM+"+code+"+10'LIN+1++A:Z01'"+data+"UNT+5+1'UNZ+1+9'"
const check=(code:string,data:string)=>reviewProdatValues(body(code,data),'outbound','2027-01-03')
const method=(value:string)=>"CCI++Z04'CAV+"+value+"'"
const reason=(value:string)=>"CCI++Z13'CAV+"+value+"'"
it.each(['Z04','Z06','Z10'])('%s prövar båda mätvärdena även i senare register',code=>{
 for(const [field,q] of [['214','Z02'],['218','Z05']]){
  const pair=(v:string)=>"CCI++"+q+"'CAV+:::"+v+"'"
  expect(check(code,pair('1')+pair('0.01'))).toEqual([])
  for(const v of ['0','00,00','-1','text','1e2']) expect(check(code,pair('1')+pair(v))).toMatchObject([{field,severity:'error'}])
 }
})
it.each(['Z02','Z03','Z04','Z06','Z09','Z10','Z13','Z14'])('%s skiljer el från gas och kvitterar inte själv',code=>{
 const prefix=code==='Z09'?reason('E64'):''
 expect(check(code,prefix+method('Z04'))).toEqual([])
 expect(check(code,prefix+method('Z02'))).toMatchObject([{field:'217',severity:'error'}])
 expect(reviewProdatValues(body(code,method('Z02')),'inbound')).toMatchObject([{field:'217',severity:'warning'}])
 expect(reviewProdatValues(body(code,method('Z02'),'27-DDQ-PRODAT'),'outbound')).toEqual([])
})
it('Z09F och rättelsen Z09G följer respektive metod oavsett ordning inom objektet',()=>{
 for(const [variant,right,wrong] of [['E64','Z04','Z03'],['E32','Z03','Z04']]){
  expect(check('Z09',method(right)+reason(variant))).toEqual([])
  expect(check('Z09',reason(variant)+method(wrong))).toMatchObject([{severity:'error'}])
 }
 expect(check('Z09',method('Z03'))).toMatchObject([{severity:'warning'}])
 expect(check('Z03',method('Z01'))).toMatchObject([{severity:'error'}])
})
it.each(['Z02','Z04','Z05','Z06','Z10','Z14','Z15'])('%s jämför 233 med aktuell rad',code=>{
 const two="NAD+IT+A::9'LIN+2++B:Z01'NAD+IT+"
 expect(check(code,two+"B::9'")).toEqual([])
 expect(check(code,two+"A::9'")).toMatchObject([{field:'233',line:2,severity:'error'}])
 expect(check(code,"LIN+2'NAD+IT+A::9'")).toMatchObject([{severity:'warning'}])
})
it('VH har båda datum inom historiken och i ordning. V påverkas inte',()=>{
 const dates=(a:string,b:string)=>"DTM+90:"+a+"0000:203'DTM+91:"+b+"0000:203'"
 expect(check('Z13',reason('S18')+dates('20270101','20270103'))).toEqual([])
 expect(check('Z13',dates('20270104','20270105')+reason('S18')).map(x=>x.field)).toEqual(['302','321'])
 expect(check('Z13',reason('S18')+dates('20270102','20270101'))).toMatchObject([{field:'321',severity:'error'}])
 expect(check('Z13',reason('S17')+dates('20270104','20270105'))).toEqual([])
})
it('energidelning med S19 kräver kvart, ordinär V får fortsätta med Z03',()=>{
 expect(check('Z13',reason('S19')+method('Z03'))).toMatchObject([{field:'217',severity:'error'}])
 expect(check('Z13',reason('S19')+method('Z04'))).toEqual([])
 expect(check('Z13',reason('S17')+method('Z03'))).toEqual([])
})
it('osäker marknad ger uppgift, inga personuppgifter i text',()=>{
 const findings=reviewProdatValues(body('Z03',method('Z02'),'UNKNOWN'),'outbound')
 expect(findings).toMatchObject([{field:'217',severity:'warning'}])
 expect(JSON.stringify(findings)).not.toContain('40001')
})
