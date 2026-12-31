export default {
  cacheDir:process.cwd()+'/tmp/cache',
  resolve:{alias:[
    {find:/^@\/(lib\/(?:email\/.*|supabase\/service|tenant\/operationPolicy))$/,replacement:process.cwd()+'/$1'},
    {find:'@',replacement:'/tmp/ediel-prov330.VPXj46a1/repo'},
    {find:'server-only',replacement:process.cwd()+'/node_modules/next/dist/compiled/server-only/empty.js'}
  ]},
  test:{environment:'node',maxWorkers:1,include:['__tests__/*.test.ts']}
}
