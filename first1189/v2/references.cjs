const assert = require('node:assert/strict')
const { readFileSync }=require('node:fs')
const { execFileSync }=require('node:child_process')
const { stripTypeScriptTypes }=require('node:module')
const rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc'
const orig = name=>execFileSync('git',['--no-lazy-fetch','-C','../../save1048','show',rev+':'+name],{encoding:'utf8'})
const proposal = name=>readFileSync('work/'+name,'utf8')
global.fetch=()=>{throw Error('offline')}
const ports={},unused=()=>{throw Error('unexpected port')}
const cd = (name,original=false) => {
 const source=(original?orig:proposal)(name+'.ts')
 // Use actual TS source and deliberately incomplete local ports. Never import project entrypoints.
 let js=stripTypeScriptTypes(source,{mode:'transform'}),list=[]
 js=js.replace(/^import\s*\{([^}]+)\}\s*from\s*'([^']+)';?/gm,
  (_,names,mod)=>'const {'+names.replace(/\s+as\s+/g,':')+'}=load('+JSON.stringify(mod)+')')
 js=js.replace(/^export (?:async )?(?:class|function|const) (\w+)/gm,(s,key)=>{list.push(key);return s.slice(7)})
 const load=mod=>mod==='node:crypto'?require('node:crypto') : ports[mod]??new Proxy({},{get:()=>unused})
 return new Function('load',js+'\nreturn {'+list.join(',')+'}')(load)
}
let checks=0
for(const name of ['prescribedResponse','core/una','core/edifactTokenizer','production/firstE73Hold']){
 ports['@/lib/ediel/'+name]=cd('lib/ediel/'+name,!name.startsWith('production/'))
}
const extract=(path,signature)=>{
 const src=orig(path),start=src.indexOf(signature),end=src.indexOf('\n}',start)
 assert(start>=0&&end>start)
 return stripTypeScriptTypes(src.slice(start,end+2),{mode:'transform'})
}
const detect=new Function('tokenizeEdifact','segmentComposite',
 extract('lib/ediel/transport/index.part-1.ts','function isEdifactMessage(')+'\n'+
 extract('lib/ediel/transport/index.part-2.ts','function needsE73Agreement(')+'\nreturn needsE73Agreement')(
 ports['@/lib/ediel/core/edifactTokenizer'].tokenizeEdifact,ports['@/lib/ediel/core/edifactTokenizer'].segmentComposite)
const {firstE73Held}=ports['@/lib/ediel/production/firstE73Hold']
const {isPrescribedEdielResponse}=ports['@/lib/ediel/prescribedResponse']
for(const [family,code] of [['APERAK','APERAK'],['CONTRL','CONTRL'],['UTILTS_ERR','ERR'],['UTILTS','ERR'],
 ['UTILTS','E66'],['UTILTS','S02'],['UTILTS','S03'],['UTILTS','E31'],['PRODAT','Z04']]){
 for(const ref of ['E73','E73-REFERENCE']) {
 const text="UNH+1+"+(family==='UTILTS_ERR'?'UTILTS':family)+":D:02B:UN:E5SE5A'BGM+"+code+"::260+DOC+9'RFF+ACW:"+ref+"'UNT+4+1'"
 const row=Object.freeze({environment:'production',direction:'outbound',message_standard:'edifact',message_family:family,message_code:code,
 original_message_code:'E73',related_message_id:'E73',raw_payload:text})
 assert.equal(firstE73Held(row),false)
 assert.equal(detect(row),false)
 assert.equal(isPrescribedEdielResponse(row),['CONTRL','APERAK','UTILTS_ERR'].includes(family)||code==='ERR')
 checks++
 }
}
console.log('PASS',checks,'ordinary reply/data cases with an E73 source reference. Only identity and existing detector tested, no rule or wire validation.')
