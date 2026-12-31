import fs from 'node:fs'
import { resolve } from 'node:path'
const root=process.cwd(), original='/tmp/gridex-bild536', scope=resolve(root,'../../sign1059/work')
const app=JSON.parse(fs.readFileSync(scope+'/../manifest.json','utf8')).files.filter(f=>f.deliver).map(f=>f.path.replace(/\.tsx?$/,''))
const current=process.env.PROBE==='old'?scope:root
export default {
  cacheDir:root+'/../tmp/cache',
  resolve:{alias:[...['lib/tenant/operationPolicy','lib/email','lib/customer-contracts/documents','lib/ediel/retention/customerRecordClasses'].map(p=>({find:'@/'+p,replacement:scope+'/'+p})),...app.map(p=>({find:'@/'+p,replacement:(fs.existsSync(current+'/'+p+'.ts')||fs.existsSync(current+'/'+p+'.tsx')?current:scope)+'/'+p})),{find:'@',replacement:original}]},
  plugins:[{name:'fallback',enforce:'pre',resolveId(id,importer){if(importer&&id.startsWith('./')&&/\.tsx?$/.test(importer)){
    const home=[root,scope].find(d=>importer.startsWith(d+'/')); if(!home)return
    const local=importer.slice(0,importer.lastIndexOf('/')+1)+id.slice(2)
    if(!['.ts','.tsx','/index.ts','/index.tsx'].some(ext=>fs.existsSync(local+ext))) {
      const fallback=['.ts','.tsx','/index.ts','/index.tsx'].some(ext=>fs.existsSync(local.replace(home,scope)+ext))?scope:original
      return this.resolve(id,importer.replace(home,fallback),{skipSelf:true})
    }
  }}}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts']}
}
