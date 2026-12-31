const {execFileSync}=require('node:child_process'),path=require('node:path').posix, ts=require('typescript'),assert=require('node:assert/strict')
const rev='8a50fbdc4f251caf203ea21c61eefdb85f907fdc', git=(...args)=>execFileSync('git',['--no-lazy-fetch','-C','../save1048',...args],{encoding:'utf8',maxBuffer:10e6})
const paths=new Set(git('ls-tree','-r','--name-only',rev,'--','lib','docs/ediel').split('\n'))
const seen=new Map(), hashes=new Map(), mocks=new Map([['server-only',{}]])
function load(p,base=''){
 if(p.startsWith('.'))p=path.normalize(path.join(path.dirname(base),p))
 if(p.startsWith('@/')) p=p.slice(2)
 if(mocks.has(p))return mocks.get(p)
 if(!p.startsWith('lib/')&&!p.startsWith('docs/ediel/')){
   assert(['node:async_hooks','fast-xml-parser','node:util','node:assert','node:assert/strict','node:url','node:stream','nodemailer/lib/addressparser','node:crypto','crypto','zod','node:buffer','node:path'].includes(p),'Unapproved import '+p+' in '+base)
   return require(p)
 }
 const file=[p,p+'.ts',p+'/index.ts',p+'.json'].find(x=>paths.has(x))
 if(!file)throw Error('Missing local source '+p+' from '+base)
 if(seen.has(file))return seen.get(file).exports
 const src=git('show',rev+':'+file),m={exports:{}}
 hashes.set(file,require('node:crypto').createHash('sha256').update(src).digest('hex'))
 seen.set(file,m)
 if(file.endsWith('.json')) m.exports=JSON.parse(src)
 else{
   const out=ts.transpileModule(src,{fileName:file,reportDiagnostics:true,compilerOptions:{esModuleInterop:true,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,resolveJsonModule:true}})
   assert.equal(out.diagnostics.length,0)
   new Function('require','exports','module',out.outputText+'\n//# sourceURL='+file)(name=>name.startsWith('nodemailer')?load(name,file):new Proxy({},{get:(_,key)=>load(name,file)[key],ownKeys:()=>Reflect.ownKeys(load(name,file)),getOwnPropertyDescriptor:(_,k)=>Object.hasOwn(load(name,file),k)?{enumerable:true,configurable:true}:undefined}),m.exports,m)
 }
 return m.exports
}
module.exports={hashes,mocks,load,rev}
