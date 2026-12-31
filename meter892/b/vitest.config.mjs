import path from 'node:path'
const root=process.cwd(), original='/tmp/signed659-Wy2cQJ5A/b'
export default {
  cacheDir:path.resolve(root,'../run/cache'),
  resolve:{alias:[
    {find:/^@\/lib\/metering\/missingValues\//,replacement:root+'/lib/metering/missingValues/'},
    {find:'@',replacement:original},
  ],preserveSymlinks:true},
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts'],testTimeout:30000}
}
