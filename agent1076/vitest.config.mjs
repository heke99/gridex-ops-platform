import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
const root=process.cwd(), original='/tmp/gridex-bild536', git=resolve(root,'../../save1048')
const pins=new Map(readFileSync('../base.tsv','utf8').trim().split('\n').map(l=>[l.split('\t')[1], l.split('\t')[0].split(' ')[2]]))
export default {
  cacheDir:root+'/../tmp/cache',
  resolve:{alias:[
    ...['app/admin/system-health/page','app/admin/system-health/automationAccountPanel','lib/customer-operations/switchAccountCheck'].map(n=>({find:'@/'+n,replacement:root+'/'+n})),
    ...['react-dom','react'].map(n=>({find:n,replacement:original+'/node_modules/'+n})),
    {find:'@',replacement:original},
  ]},
  plugins:[{name:'panel-relative',enforce:'pre',resolveId(id,importer){
    if(importer?.endsWith('/app/admin/system-health/page.tsx')&&['./actions','./internalJobPanel'].includes(id))return this.resolve('@/app/admin/system-health/'+id.slice(2),importer,{skipSelf:true})
  }},{name:'pin',enforce:'pre',load(id){
    if (!id.startsWith(original+'/lib/')) return
    const name=id.slice(original.length+1)
    if (!pins.has(name)) throw Error('Unpinned input '+name)
    return execFileSync('git',['--no-lazy-fetch','-C',git,'cat-file','blob',pins.get(name)],{encoding:'utf8'})
  }}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1},
}
