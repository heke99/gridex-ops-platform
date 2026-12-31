const root='/tmp/gridex-maintenance870/node_modules/'
export default {cacheDir:process.cwd()+'/cache',
  resolve:{alias:[{find:'@',replacement:process.cwd()},...['react-dom','react','vitest','zod','next'].map(find=>({find,replacement:root+find}))]},
  esbuild:{jsx:'automatic'},test:{pool:'threads',environment:'node',cache:false,maxWorkers:1}}
