const root='/tmp/gridex-maintenance870/node_modules/'
export default {cacheDir:process.cwd()+'/cache',
  resolve:{alias:[{find:'node-forge',replacement:'/tmp/gridex-forge867/1.7.0/node_modules/node-forge/lib/index.js'},{find:'@',replacement:process.cwd()},...['react-dom','react','vitest','zod','next'].map(find=>({find,replacement:root+find}))]},
  esbuild:{jsx:'automatic'},test:{pool:'threads',environment:'node',cache:false,maxWorkers:1}}
