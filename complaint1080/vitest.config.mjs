export default {
  cacheDir:process.cwd()+'/../tmp/cache',
  resolve:{alias:[
    {find:'@/lib/email/firstMailGate',replacement:process.cwd()+'/lib/email/firstMailGate'},
    {find:'@/lib/email/manualEmailOutbox',replacement:process.cwd()+'/lib/email/manualEmailOutbox'},
    {find:'@',replacement:'/tmp/gridex-bild536'},
    {find:'server-only',replacement:'/tmp/gridex-bild536/node_modules/next/dist/compiled/server-only/empty.js'}
  ]},
  test:{environment:'node',maxWorkers:1,pool:'threads',cache:false,include:['__tests__/first-mail-gate.test.ts']}
}
