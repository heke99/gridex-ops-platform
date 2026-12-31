import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
const local=process.env.PRIVATE_LOCAL, original='/tmp/gridex-bild536', git=resolve(local,'../save1048')
const ref='75b659c47d3d8d66a7e65bc20f0a041cb54a0c98'
const read=(...args)=>execFileSync('git',['--no-lazy-fetch','-C',git,...args],{encoding:'utf8',maxBuffer:24e6})
const files=new Map(read('ls-tree','-r',ref,'--','lib','app','__tests__','components','config','scripts').trim().split('\n').map(l=>[l.split('\t')[1],l.split('\t')[0].split(' ')[2]]))
const missing=[...files.keys()].filter(k=>/\.tsx?$/.test(k) && !fs.existsSync(original+'/'+k))
const changed=new Set(['app/admin/system-health/automationAccountPanel.tsx','app/admin/system-health/page.tsx','lib/customer-operations/switchAccountCheck.ts'])
export default {
  root:original,cacheDir:local+'/tmp/cache',resolve:{alias:[...missing.map(k=>({find:'@/'+k.replace(/\.tsx?$/,''),replacement:original+'/'+k})),{find:'@/lib/customer-operations/switchAccountCheck',replacement:local+'/work/lib/customer-operations/switchAccountCheck.ts'},{find:'@',replacement:original}]},
  plugins:[{name:'pinned',enforce:'pre',resolveId(id,importer){
    if (!importer?.startsWith(original+'/')||!id.startsWith('.'))return
    const full=resolve(importer,'../'+id+'.ts')
    if(missing.includes(full.slice(original.length+1)))return full
  },load(id){
    if (!id.startsWith(original+'/')||!id.endsWith('.ts')&&!id.endsWith('.tsx'))return
    const name=id.substring(original.length+1)
    if (!name.match(/^(lib|app|__tests__|components|config|scripts)\//))return
    if (changed.has(name))return fs.readFileSync(local+'/work/'+name,'utf8')
    if(!files.has(name))throw Error('Unpinned input '+name)
    let src=fs.existsSync(id)?fs.readFileSync(id,'utf8'):''
    const sha=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0'+x).digest('hex')
    if (sha(src)!==files.get(name))src=read('cat-file','blob',ref+':'+name)
    if (sha(src)!==files.get(name))throw Error('Pinned source differs '+name)
    return src
  }}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts']}
}
