'use strict'
const {execFileSync}=require('node:child_process'),path=require('node:path').posix, crypto=require('node:crypto'), assert=require('node:assert/strict')
const ts=require('../baseline1000/node_modules/typescript')
const hash=x=>crypto.createHash('sha256').update(x).digest('hex')
const git=(...args)=>execFileSync('git',['--no-lazy-fetch','-C','../save1048',...args],{encoding:'utf8',maxBuffer:8192*1024})
const RealDate=Date; const epoch=Date.parse('2026-12-10T09:00:00Z')
global.Date=class extends RealDate{constructor(...a){if(a.length)super(...a);else super(epoch)} static now(){return epoch}}
global.fetch=()=>{throw Error('offline')}
const compiled=new Map()
function loadTree(ref){
 const tree=git('rev-parse',ref+'^{tree}').trim()
 const entries=new Map(git('ls-tree','-r',tree,'--','lib','__tests__/helpers','data','generated','docs/ediel').trim().split('\n').map(l=>{const [props,file]=l.split('\t');return [file,props.split(' ')[2]]}))
 const cache=new Map(), rules=new Set()
 const localProcess=Object.create(process)
 localProcess.getBuiltinModule=id=>id!=='node:fs'?process.getBuiltinModule(id):{
  readFileSync(file,enc){
   const f=path.relative(process.cwd(),file);assert.equal(enc,'utf8')
   assert(/^lib\/ediel\/rules\/generated\/[a-z0-9.-]+\.json$/.test(f))
   assert(entries.has(f),f);rules.add(f)
   return git('cat-file','blob',entries.get(f))
  }
 }
 let i=0
 const bytes=n=>{assert(n<=32);return crypto.createHash('sha256').update('only-synthetic-message-id-'+String(++i)).digest().subarray(0,n)}
 const rand={...crypto,randomBytes:bytes,randomUUID(){const s=bytes(16).toString('hex');return [s.slice(0,8),s.slice(8,12),'4'+s.slice(13,16),'b'+s.slice(17,20),s.slice(20)].join('-')}}
 function read(id,from=''){
  if (id==='node:crypto'||id==='crypto')return rand
  if (require('node:module').isBuiltin(id))return require(id)
  if(['nodemailer/lib/addressparser','zod','fast-xml-parser','node-forge','iconv-lite','decimal.js','date-fns','undici'].includes(id))return require(require.resolve(id,{paths:[path.resolve('../baseline1000')]}))
  if (!id.startsWith('.')&&!id.startsWith('@/')) throw Error('unapproved dependency '+id+' from '+from)
  const base=id.startsWith('@/') ? id.slice(2) : path.join(path.dirname(from),id)
  const file=['','.ts','.tsx','.js','.json','/index.ts'].map(s=>base+s).find(f=>entries.has(f))
  if (!file)throw Error('missing '+base+' from '+from)
  if(file==='lib/supabase/service.ts')return {supabaseService:new Proxy({},{get(){throw Error('no database access')}})}
  if(cache.has(file)) return cache.get(file).exports
  const sha=entries.get(file)
  const mod={exports:{}}
  cache.set(file,mod)
  if (!compiled.has(sha)){
   const raw=git('cat-file','blob',sha)
   if (file.endsWith('.json')) compiled.set(sha,(require,module)=>{module.exports=JSON.parse(raw)})
   else {
    const source=ts.transpileModule(raw,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
    compiled.set(sha,new Function('require','module','exports','process',source+'\n//# sourceURL='+file))
   }
  }
  compiled.get(sha)(target=>read(target,file),mod,mod.exports,localProcess)
  return mod.exports
 }
 return {read,cache,tree,entries,rules}
}
function test(ref){
 const ctx=loadTree(ref), read=ctx.read
 const ack=read('@/lib/ediel/ack')
 const energy=read('@/__tests__/helpers/utiltsObservationHandoff')
 const area=read('@/__tests__/helpers/omradesserieMeddelande')
 const planning=read('@/__tests__/helpers/utiltsS02PlanningFixture')
 const {runUtiltsRuntimeForMessage}=read('@/lib/ediel/utiltsEngine')
 const {tokenizeEdifact,segmentComposite,segmentElementCount}=read('@/lib/ediel/core/edifactTokenizer')
 const company='10000000-0000-4000-8000-000000000001', point='735999260731000007'
 const e66=read('@/__tests__/helpers/utiltsErrGatewayFixture').utiltsErrGatewayFixture
 const inputs=[]
 for(const outcome of ['accepted','processability_rejected'])inputs.push(e66({company,transactions:[{reference:'GRIDEX2607E66001',outcome}]}))
 for(const defect of ['clean','missing-quantity']){
  const src=planning.s02PlanningFixture({company,transactions:[{reference:'S02-OWN',point,quantity:55,defect}]})
  src.raw_payload=src.raw_payload.replace('23-DDQ-S02-S++1','23-DDQ-S02-S++1++1')
  inputs.push(src)
 }
 for(const [code,product,suffix]of [['S03','L915','S'],['E31','L917','S'],['E31','L633Q','T']]){
  const app='23-DDQ-'+code+'-'+suffix, index=inputs.length,ref='UT428'+index
  const raw=area.areaMessage(code,'TE428'+index,[area.listedArea(code,ref,product,{latest:'REDACTED_NUMBER',quantity:suffix==='T'?'3':'-3'})],{app})
   .replace(app+'++++1',app+'++1++1')
  const t='2026-11-07T15:09:00Z'
  inputs.push({company_id:company,environment:'test',direction:'inbound',message_standard:'edifact',message_family:'UTILTS',message_code:code,message_version:'E5SE5A',sender_ediel_id:'91100',receiver_ediel_id:'21660',application_reference:app,raw_payload:raw,created_at:t,message_received_at:t})
 }
 for(const msg of inputs.slice(4))inputs.push({...msg,grid_owner_id:'30000000-0000-4000-8000-000000000003'})
 const originals=inputs.slice()
 assert.equal(originals.length,10)
 for(const [own,sch] of [[false,true],[true,false],[true,true]]) for(const message of originals){
  const copy=structuredClone(message)
  if(sch)copy.raw_payload=copy.raw_payload.replace('91100:ZZ+', '91100:ZZ:SCH+')
  if(own){
   copy.raw_payload=copy.raw_payload.replaceAll('21660','99888').replace('99888:ZZ+','99888:ZZ:OWN+')
   copy.receiver_ediel_id='99888'
  }
  inputs.push(copy)
 }
 const cases=[]
 for(const [k,msg]of inputs.entries()){
  msg.id='20000000-0000-4000-8000-0000000000'+String(k).padStart(2,'0')
  const runtime=runUtiltsRuntimeForMessage(msg)
  const {ackPlan:plan,transactionDispositions:tx}=runtime
  const answer=['100','E87','100','41','E49','E49','E49','100','100','100'][k%10]
  const expected=answer.startsWith('E')?'utilts_err':answer==='41'?'negative_aperak':'positive_aperak'
  assert.equal(tx[0].responseType,expected)
  const src=tokenizeEdifact(msg.raw_payload)
  assert.equal(segmentComposite(src.segments[0],2,src.una)[2]??'',(k>=10&&k<20)||k>=30?'SCH':'')
  assert.equal(segmentComposite(src.segments[0],3,src.una)[2]??'',k>=20?'OWN':'')
  assert.equal(segmentComposite(src.segments[0],6,src.una)[0],'')
  
  const outputs=[]
  function save(draft){
   const raw=draft.rawPayload;assert.ok(raw)
   const tokens=tokenizeEdifact(raw)
   const fields=tokens.segments.map(s=>[s.tag,...Array.from({length:segmentElementCount(s,tokens.una)},(_,j)=>segmentComposite(s,j+1,tokens.una))])
   assert.equal(fields[0][0],'UNB');assert.equal(fields.at(-1)[0],'UNZ')
   assert.deepEqual(fields[0][2],segmentComposite(src.segments[0],3,src.una))
   assert.deepEqual(fields[0][3],segmentComposite(src.segments[0],2,src.una))
   assert.equal(fields[0][5][0],fields.at(-1)[2][0])
   outputs.push({raw,fields})
  }
  assert.equal(tx.length,1);assert.equal(plan.shouldSendContrl,true);assert.equal(plan.contrlOutcome,'positive')
  save(ack.buildContrlDraft({sourceMessage:msg,outcome:plan.contrlOutcome,messageText:plan.reason}))
  const base={sourceMessage:msg,relatedTransactionReference:tx[0].transactionId,ackScope:'transaction'}
  const secondary=()=>{
  if(tx[0].responseType==='positive_aperak')save(ack.buildAperakDraft({...base,outcome:'positive',messageText:'OK'}))
  else if(tx[0].responseType==='negative_aperak')save(ack.buildAperakDraft({...base,outcome:'negative',applicationErrors:plan.aperakApplicationErrors,messageText:plan.reason}))
  else if(tx[0].responseType==='utilts_err')save(ack.buildUtiltsErrDraft({...base,messageText:plan.utiltsErrCodes.join('|')}))
  else throw Error('unexpected response')
  }
  assert.deepEqual(outputs[0].fields.filter(r=>r[0]==='UCI').map(r=>r[4][0]),['1'])
  if(k>=10){
    const reason='Kontrollera originalets returväg. UTILTS-svar får inte skickas med subadress.'
    assert.throws(secondary,{message:reason})
    assert.equal(outputs.length,1)
    cases.push({msg,tx,plan,outputs,reason})
    continue
  }
  secondary()
  const codeFields=outputs[1].fields.flatMap(r=>r[0]==='ERC'?[r[1][0]]:r[0]==='STS'&&r[1][0]==='E01'?[r[3][0]]:[])
  assert.deepEqual(codeFields,[answer])
  if(answer==='41') assert.equal(plan.aperakApplicationErrors[0].fieldCode,'515')
  cases.push({msg,tx,plan,outputs})
 }
 console.log('loader',ctx.tree,ctx.cache.size,ctx.rules.size)
 return cases
}
const a=test('699dced02487443afde1e68a1ce422246035cb75'),b=test('8a50fbdc4f251caf203ea21c61eefdb85f907fdc')
assert.equal(a.length,40);assert.equal(a.length,b.length)
let parts=0,bytes=0,segments=0,elements=0
for(const [i,left] of a.entries()){
 const right=b[i]
 assert.deepEqual(left.msg,right.msg)
 assert.deepEqual(left.tx,right.tx)
 assert.deepEqual(left.plan,right.plan)
 assert.equal(left.outputs.length,i>=10?1:2)
 for(const [j,l]of left.outputs.entries()){
  const r=right.outputs[j]
  assert.deepEqual(l.fields,r.fields)
  assert.ok(Buffer.from(l.raw).equals(Buffer.from(r.raw)))
  segments+=l.fields.length
  elements+=l.fields.reduce((n,f)=>n+f.length-1,0)
  parts+=l.fields.reduce((n,f)=>n+f.slice(1).flat().length,0)
  bytes+=Buffer.byteLength(l.raw)
 }
 console.log(i,left.msg.application_reference,left.tx[0].responseType,hash(left.msg.raw_payload),...left.outputs.map(o=>hash(o.raw)))
}
assert.deepEqual(a,b)
console.log('PASS',JSON.stringify({cases:a.length,built:a.flatMap(c=>c.outputs).length,blocked:a.filter(c=>c.reason).length,segments,elements,components:parts,bytes,sha256:hash(JSON.stringify(a))}))
