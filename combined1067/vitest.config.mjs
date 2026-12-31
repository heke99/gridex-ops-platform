import fs from 'node:fs'
const root=process.cwd(), original='/tmp/gridex-bild536'
const app=JSON.parse(fs.readFileSync(root+'/../manifest.json','utf8')).files.filter(f=>f.deliver).map(f=>f.path.replace(/\.tsx?$/,''))
export default {
  cacheDir:root+'/../cache',
  resolve:{alias:[...['lib/tenant/operationPolicy','lib/customer-contracts/receiptPayment','lib/email','lib/customer-contracts/documents','lib/ediel/retention/customerRecordClasses'].map(p=>({find:'@/'+p,replacement:root+'/'+p})),...app.map(p=>({find:'@/'+p,replacement:root+'/'+p})),{find:'@',replacement:original}]},
  plugins:[{name:'fallback',enforce:'pre',resolveId(id,importer){if(importer?.startsWith(root+'/')&&id.startsWith('./')&&/\.tsx?$/.test(importer)){
    const local=importer.slice(0,importer.lastIndexOf('/')+1)+id.slice(2)
    if(!['.ts','.tsx','/index.ts','/index.tsx'].some(ext=>fs.existsSync(local+ext)))return this.resolve(id,importer.replace(root,original),{skipSelf:true})
  }}}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts']}
}
