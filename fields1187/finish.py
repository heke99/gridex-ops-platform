from pathlib import Path
p=Path('fields.cjs')
s=p.read_text()
s=s.replace("const {tokenizeEdifact}=read", "const {tokenizeEdifact,segmentComposite,segmentElementCount}=read").replace("const cases=[]","""const originals=inputs.slice()
 assert.equal(originals.length,10)
 for(const own of [false,true]) for(const message of originals){
  const copy=structuredClone(message)
  copy.raw_payload=copy.raw_payload.replace('91100:ZZ+', '91100:ZZ:SCH+')
  if(own){
   copy.raw_payload=copy.raw_payload.replaceAll('21660','99888').replace('99888:ZZ+','99888:ZZ:OWN+')
   copy.receiver_ediel_id='99888'
  }
  inputs.push(copy)
 }
 const cases=[]""").replace("00000000000'+k","0000000000'+String(k).padStart(2,'0')")
s=s.replace("console.log(ref,k,msg.application_reference,tx[0]?.responseType,tx[0]?.issueCodes)","""const answer=['100','E87','100','41','E49','E49','E49','100','100','100'][k%10]
  const expected=answer.startsWith('E')?'utilts_err':answer==='41'?'negative_aperak':'positive_aperak'
  assert.equal(tx[0].responseType,expected)
  const src=tokenizeEdifact(msg.raw_payload)
  assert.equal(segmentComposite(src.segments[0],2,src.una)[2]??'',k>=10?'SCH':'')
  assert.equal(segmentComposite(src.segments[0],3,src.una)[2]??'',k>=20?'OWN':'')
  assert.equal(segmentComposite(src.segments[0],6,src.una)[0],'')
  """).replace("s.elements.map((e,j)=>read('@/lib/ediel/core/edifactTokenizer').segmentComposite(s,j+1,tokens.una))","Array.from({length:segmentElementCount(s,tokens.una)},(_,j)=>segmentComposite(s,j+1,tokens.una))")
s=s.replace("outputs.push({raw,fields})","""assert.deepEqual(fields[0][2],segmentComposite(src.segments[0],3,src.una))
   assert.deepEqual(fields[0][3],segmentComposite(src.segments[0],2,src.una))
   assert.equal(fields[0][5][0],fields.at(-1)[2][0])
   outputs.push({raw,fields})""")
s=s[:s.index('  console.log(k,outputs.map')]+"""  assert.deepEqual(outputs[0].fields.filter(r=>r[0]==='UCI').map(r=>r[4][0]),['1'])
  const codeFields=outputs[1].fields.flatMap(r=>r[0]==='ERC'?[r[1][0]]:r[0]==='STS'&&r[1][0]==='E01'?[r[3][0]]:[])
  assert.deepEqual(codeFields,[answer])
  if(answer==='41') assert.equal(plan.aperakApplicationErrors[0].fieldCode,'515')
  cases.push({msg,tx,plan,outputs})
 }
 console.log('loader',ctx.tree,ctx.cache.size,ctx.rules.size)
 return cases
}
const a=test('699dced02487443afde1e68a1ce422246035cb75'),b=test('8a50fbdc4f251caf203ea21c61eefdb85f907fdc')
assert.equal(a.length,30);assert.equal(a.length,b.length)
let parts=0,bytes=0,segments=0,elements=0
for(const [i,left] of a.entries()){
 const right=b[i]
 assert.deepEqual(left.msg,right.msg)
 assert.deepEqual(left.tx,right.tx)
 assert.deepEqual(left.plan,right.plan)
 assert.equal(left.outputs.length,2)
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
console.log('PASS',JSON.stringify({cases:a.length,answers:a.length*2,segments,elements,components:parts,bytes,sha256:hash(JSON.stringify(a))}))
"""
p.write_text(s)
