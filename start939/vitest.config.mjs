const root=process.cwd(), original='/tmp/gridex-bild536'
export default {
  cacheDir:root+'/../cache',
  resolve:{alias:[...['app/sign/contract/[token]/actions','app/sign/contract/[token]/page','lib/customer-contracts/onlineSigning','lib/customer-contracts/receiptSwitchStart'].map(p=>({find:'@/'+p,replacement:root+'/'+p})),{find:'@',replacement:original}]},
  plugins:[{name:'fallback',enforce:'pre',resolveId(id,importer){if(importer?.startsWith(root+'/')&&id.startsWith('./')&&(importer.endsWith('.ts')||importer.endsWith('.tsx'))&&id!=='./actions')return this.resolve(id,importer.replace(root,original),{skipSelf:true})}}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts']}
}
