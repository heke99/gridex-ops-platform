import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
const root=process.cwd(), original='/tmp/gridex-bild536', git=resolve(root,'../../issuer973')
const ref='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
const read=(...args)=>execFileSync('git',['--no-lazy-fetch','-C',git,...args],{encoding:'utf8',maxBuffer:24e6})
const files=new Map(read('ls-tree','-r',ref,'--','lib','app','__tests__/helpers','__tests__/setup.ts').trim().split('\n').map(l=>[l.split('\t')[1],l.split('\t')[0].split(' ')[2]]))
const missing=[...files.keys()].filter(k=>k.endsWith('.ts') && !fs.existsSync(original+'/'+k))
const seen=new Set()
export default {
  cacheDir:root+'/../tmp/cache',resolve:{alias:[...missing.map(k=>({find:'@/'+k.slice(0,-3),replacement:original+'/'+k})),{find:'@',replacement:original}]},
  plugins:[{name:'pinned',enforce:'pre',resolveId(id,importer){
    if (!importer?.startsWith(original+'/')||!id.startsWith('.'))return
    const full=resolve(importer,'../'+id+'.ts')
    if(missing.includes(full.slice(original.length+1)))return full
  },load(id){
    if (!id.startsWith(original+'/')||!id.endsWith('.ts')&&!id.endsWith('.tsx'))return
    const name=id.substring(original.length+1)
    if (!name.match(/^(lib|app|__tests__)\//))return
    if(!files.has(name))throw Error('Unpinned input '+name)
    let src=fs.existsSync(id)?fs.readFileSync(id,'utf8'):''
    const sha=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0'+x).digest('hex')
    if (sha(src)!==files.get(name))src=read('cat-file','blob',ref+':'+name)
    if (sha(src)!==files.get(name))throw Error('Pinned source differs '+name)
    if (!seen.has(name)) {seen.add(name);fs.appendFileSync(root+'/../used.tsv',files.get(name)+'\t'+name+'\n')}
    return src
  }}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts']}
}
