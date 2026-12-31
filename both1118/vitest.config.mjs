const root=process.cwd(), original='/tmp/gridex-bild536'
export default {
  cacheDir:root+'/../tmp/cache',
  resolve:{alias:[{find:'@/lib/email/sendCompanyEmail',replacement:root+'/../../first1076/v2/work/lib/email/sendCompanyEmail'},
    {find:'@',replacement:original}]},
  plugins:[{name:'resolve-local',enforce:'pre',resolveId(id,importer){
    if(importer?.endsWith('/lib/email/sendCompanyEmail.ts')&&id.startsWith('./'))return original+'/lib/email/'+id.substring(2)+'.ts'
  }}],
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1},
}
