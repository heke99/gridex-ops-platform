const root=process.cwd()
export default {
  cacheDir:root+'/../tmp/cache',
  resolve:{alias:[{find:'@',replacement:root}]},
  test:{pool:'threads',environment:'node',cache:false,maxWorkers:1},
}
