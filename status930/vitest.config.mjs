const root=process.cwd(), original='/tmp/gridex-legacy722'
export default {
  cacheDir:root+'/../cache',
  resolve:{alias:[{find:'@/app',replacement:root+'/app'},{find:'@',replacement:original}]},
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1,setupFiles:[original+'/__tests__/setup.ts']}
}
