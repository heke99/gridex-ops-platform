const root=process.cwd(), external='/tmp/gridex-bild536'
const local=['lib/validation/uuid','components/admin/go-live/FirstZ03Consent','app/admin/platform/go-live/first-z03-actions','lib/ediel/production/firstZ03Consent','lib/ediel/productionSendApproval']
export default {
  cacheDir:root+'/../tmp/cache',
  resolve:{alias:[...local.map(id=>({find:'@/'+id,replacement:root+'/'+id})),...['react-dom','react'].map(id=>({find:id,replacement:external+'/node_modules/'+id})),{find:'@',replacement:external}]},
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1},
}
